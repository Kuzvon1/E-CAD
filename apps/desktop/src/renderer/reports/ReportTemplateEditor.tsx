import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { reportDefinitionCommandFactories as factories } from '@ecad/core';
import {
  ReportFilterOperators,
  ReportKinds,
  ReportTemplateFileFormat,
  ReportTemplateFileVersion,
  ReportTemplateLimits,
  type AnyReportKind,
  type Command,
  type DocumentState,
  type EcadError,
  type EcadReportTemplateApi,
  type Language,
  type ReportTable,
  type ReportTemplate,
  type ReportTemplateBody,
} from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import { builtinTemplate } from './reportBackend';
import {
  addFilter,
  addSortKey,
  groupingOf,
  capabilityOf,
  moveColumn,
  normalizeColumns,
  removeFilter,
  removeSortKey,
  setColumnHeader,
  setColumnVisible,
  setColumnWidth,
  setGroupBy,
  setOption,
  templateError,
  toggleSum,
  updateFilter,
  updateSortKey,
  widthFromMm,
  widthToMm,
  reportColumnLabel,
} from './templateEditing';

export interface ReportTemplateEditorProps {
  readonly state: DocumentState;
  readonly language: Language;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  /** Tabelle der Art mit angewendeter Vorlage (Vorschau) oder `null`, wenn nicht verfügbar. */
  readonly previewTable: (template: ReportTemplateBody) => ReportTable | null;
  /** Datei-IPC (T10); fehlt sie, sind Import/Export gesperrt. */
  readonly files: EcadReportTemplateApi | null;
  readonly onError: (error: EcadError) => void;
  readonly onClose: () => void;
}

/** Eindeutiger Vorlagenname im Projekt (`Name`, `Name (2)` …). */
export function uniqueTemplateName(state: DocumentState, wanted: string): string {
  const base = wanted.trim().slice(0, 56);
  const taken = new Set([...state.reportTemplates.values()].map((t) => t.name));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base} (${String(i)})`;
    if (!taken.has(candidate)) return candidate;
  }
  return base;
}

/** Fenster „Berichtsvorlagen“: Spalten, Sortierung, Gruppierung, Filter, Summen; Projektvorlage, Datei. */
export function ReportTemplateEditor(props: ReportTemplateEditorProps) {
  const { t } = useTranslation();
  const { state, language, describe } = props;
  const [kind, setKind] = useState<AnyReportKind>('billOfMaterials');
  const [selected, setSelected] = useState<string>('');
  const [draft, setDraft] = useState<ReportTemplateBody>(() =>
    normalizeColumns(builtinTemplate('billOfMaterials', language)),
  );
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Name einer eben angelegten Vorlage: sobald sie im Zustand steht, wird sie ausgewählt. */
  const [pendingName, setPendingName] = useState<string | null>(null);
  const pending =
    pendingName === null
      ? undefined
      : [...state.reportTemplates.values()].find((tpl) => tpl.name === pendingName);

  const projectTemplates = useMemo(
    () => [...state.reportTemplates.values()].filter((tpl) => tpl.reportKind === kind),
    [state, kind],
  );
  const selectedId = selected !== '' ? selected : (pending?.id ?? '');
  const capability = capabilityOf(kind);
  const table = useMemo(() => props.previewTable(draft), [props, draft]);

  const load = (nextKind: AnyReportKind, id: string): void => {
    setPendingName(null);
    const tpl = id === '' ? undefined : state.reportTemplates.get(id);
    setKind(nextKind);
    setSelected(tpl === undefined ? '' : tpl.id);
    setDraft(normalizeColumns(tpl ?? builtinTemplate(nextKind, language)));
    setName(tpl?.name ?? '');
    setDescription(tpl?.description ?? '');
    setError(null);
    setNotice(null);
  };

  const fail = (failure: EcadError | null): boolean => {
    setError(failure === null ? null : describe(failure));
    return failure !== null;
  };

  const body = (): ReportTemplateBody => ({
    ...draft,
    // Nur sichtbare und unbekannte-freie Spalten; ausgeblendete bleiben als `visible: false` erhalten.
    columns: draft.columns,
  });

  const save = (asNew: boolean): void => {
    const nameError = templateError(draft, name);
    if (nameError !== null) {
      setError(t(`reportTemplates.errors.${nameError}`));
      return;
    }
    const existing = selectedId === '' ? undefined : state.reportTemplates.get(selectedId);
    if (existing !== undefined && !asNew) {
      if (
        fail(props.execute(factories.updateTemplate(existing.id, { ...body(), name, description })))
      ) {
        return;
      }
      setNotice(t('reportTemplates.saved'));
      return;
    }
    const finalName = asNew ? uniqueTemplateName(state, name) : name;
    if (
      fail(props.execute(factories.createTemplate({ ...body(), name: finalName, description })))
    ) {
      return;
    }
    setName(finalName);
    setPendingName(finalName);
    setNotice(t('reportTemplates.saved'));
  };

  const remove = (): void => {
    if (selectedId === '') return;
    if (fail(props.execute(factories.deleteTemplate(selectedId)))) return;
    load(kind, '');
  };

  const exportFile = async (): Promise<void> => {
    if (props.files === null) return;
    const result = await props.files.exportFile(
      {
        format: ReportTemplateFileFormat,
        version: ReportTemplateFileVersion,
        name: name === '' ? t(`reports.kinds.${kind}`) : name,
        description,
        template: body(),
      },
      name === '' ? t(`reports.kinds.${kind}`) : name,
    );
    if (!result.ok && result.error.code !== 'CANCELLED') props.onError(result.error);
    if (result.ok) setNotice(t('reportTemplates.exported'));
  };

  const importFile = async (): Promise<void> => {
    if (props.files === null) return;
    const result = await props.files.importFile();
    if (!result.ok) {
      if (result.error.code !== 'CANCELLED') props.onError(result.error);
      return;
    }
    const file = result.value.file;
    const finalName = uniqueTemplateName(state, file.name);
    const template = normalizeColumns(file.template);
    if (
      fail(
        props.execute(
          factories.createTemplate({
            ...template,
            name: finalName,
            description: file.description.slice(0, ReportTemplateLimits.descriptionMaxLength),
          }),
        ),
      )
    ) {
      return;
    }
    setKind(template.reportKind);
    setDraft(template);
    setName(finalName);
    setDescription(file.description);
    setSelected('');
    setPendingName(finalName);
    setNotice(
      result.value.warnings.length > 0
        ? t('reportTemplates.importedWithWarnings', { count: result.value.warnings.length })
        : t('reportTemplates.imported'),
    );
  };

  const columnLabel = (key: string): string => reportColumnLabel(language, kind, key);
  const set = (next: ReportTemplateBody): void => {
    setDraft(next);
    setNotice(null);
  };
  const visibleKeys = draft.columns.filter((c) => c.visible).map((c) => c.key);
  const sortChoices = capability.sortable.filter((k) => !draft.sort.some((s) => s.column === k));

  return (
    <Modal
      title={t('reportTemplates.windowTitle')}
      testId="report-template-editor"
      onClose={props.onClose}
      error={error}
      wide
    >
      <div className="row">
        <label>
          {t('reportTemplates.kind')}
          <select
            data-testid="template-kind"
            value={kind}
            onChange={(event) => {
              load(event.target.value as AnyReportKind, '');
            }}
          >
            {ReportKinds.filter((k) => k !== 'coverSheet' && k !== 'revisionComparison').map(
              (k) => (
                <option key={k} value={k}>
                  {t(`reports.kinds.${k}`)}
                </option>
              ),
            )}
          </select>
        </label>
        <label>
          {t('reportTemplates.source')}
          <select
            data-testid="template-source"
            value={selectedId}
            onChange={(event) => {
              load(kind, event.target.value);
            }}
          >
            <option value="">{t('reportTemplates.builtin')}</option>
            {projectTemplates.map((tpl: ReportTemplate) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          data-testid="template-import"
          disabled={props.files === null}
          onClick={() => void importFile()}
        >
          {t('reportTemplates.import')}
        </button>
        <button
          type="button"
          data-testid="template-export"
          disabled={props.files === null}
          onClick={() => void exportFile()}
        >
          {t('reportTemplates.export')}
        </button>
      </div>

      <fieldset data-testid="template-columns">
        <legend>{t('reportTemplates.columnsTitle')}</legend>
        <table className="definitions-table">
          <thead>
            <tr>
              <th>{t('reportTemplates.visible')}</th>
              <th>{t('reportTemplates.column')}</th>
              <th>{t('reportTemplates.header')}</th>
              <th>{t('reportTemplates.width')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {draft.columns.map((column) => (
              <tr key={column.key} data-testid="template-column" data-column={column.key}>
                <td>
                  <input
                    type="checkbox"
                    data-testid="template-column-visible"
                    aria-label={`${t('reportTemplates.visible')}: ${columnLabel(column.key)}`}
                    checked={column.visible}
                    onChange={(event) => {
                      set(setColumnVisible(draft, column.key, event.target.checked));
                    }}
                  />
                </td>
                <td>{columnLabel(column.key)}</td>
                <td>
                  <input
                    data-testid="template-column-header"
                    aria-label={`${t('reportTemplates.header')}: ${columnLabel(column.key)}`}
                    value={column.header}
                    maxLength={ReportTemplateLimits.headerMaxLength}
                    onChange={(event) => {
                      set(setColumnHeader(draft, column.key, event.target.value));
                    }}
                  />
                </td>
                <td>
                  <input
                    data-testid="template-column-width"
                    aria-label={`${t('reportTemplates.width')}: ${columnLabel(column.key)}`}
                    size={5}
                    defaultValue={widthToMm(column.width)}
                    onBlur={(event) => {
                      const width = widthFromMm(event.target.value);
                      if (width === undefined) {
                        event.target.value = widthToMm(column.width);
                      } else {
                        set(setColumnWidth(draft, column.key, width));
                      }
                    }}
                  />
                </td>
                <td className="row-actions">
                  <button
                    type="button"
                    data-testid="template-column-up"
                    aria-label={t('reportDefinitions.moveUp')}
                    onClick={() => {
                      set(moveColumn(draft, column.key, -1));
                    }}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    data-testid="template-column-down"
                    aria-label={t('reportDefinitions.moveDown')}
                    onClick={() => {
                      set(moveColumn(draft, column.key, 1));
                    }}
                  >
                    ▼
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </fieldset>

      <fieldset data-testid="template-sorting">
        <legend>{t('reportTemplates.sortTitle')}</legend>
        {draft.sort.map((key, index) => (
          <div className="row" key={key.column} data-testid="template-sort">
            <span>{columnLabel(key.column)}</span>
            <select
              data-testid="template-sort-direction"
              value={key.direction}
              onChange={(event) => {
                set(
                  updateSortKey(draft, index, {
                    direction: event.target.value === 'desc' ? 'desc' : 'asc',
                  }),
                );
              }}
            >
              <option value="asc">{t('reportTemplates.asc')}</option>
              <option value="desc">{t('reportTemplates.desc')}</option>
            </select>
            <button
              type="button"
              onClick={() => {
                set(removeSortKey(draft, index));
              }}
            >
              {t('reportTemplates.remove')}
            </button>
          </div>
        ))}
        <select
          data-testid="template-sort-add"
          aria-label={t('reportTemplates.addSort')}
          value=""
          disabled={
            sortChoices.length === 0 || draft.sort.length >= ReportTemplateLimits.maxSortKeys
          }
          onChange={(event) => {
            if (event.target.value !== '') set(addSortKey(draft, event.target.value));
          }}
        >
          <option value="">{t('reportTemplates.addSort')}</option>
          {sortChoices.map((k) => (
            <option key={k} value={k}>
              {columnLabel(k)}
            </option>
          ))}
        </select>
      </fieldset>

      <fieldset>
        <legend>{t('reportTemplates.groupTitle')}</legend>
        <select
          data-testid="template-group"
          aria-label={t('reportTemplates.groupTitle')}
          value={groupingOf(draft) ?? ''}
          onChange={(event) => {
            set(setGroupBy(draft, event.target.value === '' ? null : event.target.value));
          }}
        >
          <option value="">{t('reportTemplates.groupDefault')}</option>
          {capability.groupable.map((k) => (
            <option key={k} value={k}>
              {t(`reportTemplates.grouping.${k}`, columnLabel(k))}
            </option>
          ))}
        </select>
        <label className="radio-row">
          <input
            type="checkbox"
            data-testid="template-new-page"
            checked={draft.newPagePerGroup}
            onChange={(event) => {
              set({ ...draft, newPagePerGroup: event.target.checked });
            }}
          />
          {t('reportTemplates.newPagePerGroup')}
        </label>
        {kind === 'billOfMaterials' ? (
          <label className="radio-row">
            <input
              type="checkbox"
              data-testid="template-accessories"
              checked={draft.options['includeAccessories'] !== false}
              onChange={(event) => {
                set(setOption(draft, 'includeAccessories', event.target.checked));
              }}
            />
            {t('reportTemplates.includeAccessories')}
          </label>
        ) : null}
      </fieldset>

      <fieldset data-testid="template-filters">
        <legend>{t('reportTemplates.filterTitle')}</legend>
        {draft.filters.map((rule, index) => (
          <div className="row" key={String(index)} data-testid="template-filter">
            <select
              data-testid="template-filter-column"
              value={rule.column}
              onChange={(event) => {
                set(updateFilter(draft, index, { column: event.target.value }));
              }}
            >
              {draft.columns.map((c) => (
                <option key={c.key} value={c.key}>
                  {columnLabel(c.key)}
                </option>
              ))}
            </select>
            <select
              data-testid="template-filter-operator"
              value={rule.operator}
              onChange={(event) => {
                const operator = ReportFilterOperators.find((o) => o === event.target.value);
                if (operator !== undefined) set(updateFilter(draft, index, { operator }));
              }}
            >
              {ReportFilterOperators.map((o) => (
                <option key={o} value={o}>
                  {t(`reportTemplates.operators.${o}`)}
                </option>
              ))}
            </select>
            <input
              data-testid="template-filter-value"
              value={rule.value}
              disabled={rule.operator === 'isEmpty' || rule.operator === 'isNotEmpty'}
              onChange={(event) => {
                set(updateFilter(draft, index, { value: event.target.value }));
              }}
            />
            <button
              type="button"
              onClick={() => {
                set(removeFilter(draft, index));
              }}
            >
              {t('reportTemplates.remove')}
            </button>
          </div>
        ))}
        <button
          type="button"
          data-testid="template-filter-add"
          disabled={draft.filters.length >= ReportTemplateLimits.maxFilters}
          onClick={() => {
            set(addFilter(draft));
          }}
        >
          {t('reportTemplates.addFilter')}
        </button>
      </fieldset>

      {capability.summable.length === 0 ? null : (
        <fieldset data-testid="template-sums">
          <legend>{t('reportTemplates.sumsTitle')}</legend>
          {capability.summable.map((k) => (
            <label key={k} className="radio-row">
              <input
                type="checkbox"
                data-testid={`template-sum-${k}`}
                checked={draft.sums.includes(k)}
                onChange={() => {
                  set(toggleSum(draft, k));
                }}
              />
              {columnLabel(k)}
            </label>
          ))}
        </fieldset>
      )}

      <fieldset data-testid="template-preview">
        <legend>{t('reportTemplates.preview')}</legend>
        {table === null ? (
          <p className="hint">{t('reportTemplates.previewUnavailable')}</p>
        ) : (
          <div className="template-preview-scroll">
            <table className="definitions-table">
              <thead>
                <tr>
                  {table.columns.map((c) => (
                    <th key={c.key}>{c.header}</th>
                  ))}
                </tr>
              </thead>
              {table.groups.map((group) => (
                <tbody key={group.key} data-testid="template-preview-group">
                  {group.title === '' ? null : (
                    <tr>
                      <th colSpan={Math.max(1, table.columns.length)}>{group.title}</th>
                    </tr>
                  )}
                  {group.rows.slice(0, 200).map((row, i) => (
                    <tr key={i} data-testid="template-preview-row" data-kind={row.kind}>
                      {row.cells.map((cell, j) => (
                        <td key={j}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>{t('reportTemplates.saveTitle')}</legend>
        <div className="row">
          <input
            data-testid="template-name"
            aria-label={t('reportTemplates.name')}
            placeholder={t('reportTemplates.name')}
            value={name}
            maxLength={64}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <input
            data-testid="template-description"
            aria-label={t('reportTemplates.description')}
            placeholder={t('reportTemplates.description')}
            value={description}
            maxLength={ReportTemplateLimits.descriptionMaxLength}
            onChange={(event) => {
              setDescription(event.target.value);
            }}
          />
          <button
            type="button"
            data-testid="template-save"
            disabled={visibleKeys.length === 0 && kind !== 'coverSheet'}
            onClick={() => {
              save(false);
            }}
          >
            {selectedId === '' ? t('reportTemplates.saveAsProject') : t('reportTemplates.save')}
          </button>
          {selectedId === '' ? null : (
            <>
              <button
                type="button"
                data-testid="template-save-as"
                onClick={() => {
                  save(true);
                }}
              >
                {t('reportTemplates.saveAsNew')}
              </button>
              <button type="button" data-testid="template-delete" onClick={remove}>
                {t('reportTemplates.delete')}
              </button>
            </>
          )}
        </div>
        {notice === null ? null : (
          <p role="status" data-testid="template-notice">
            {notice}
          </p>
        )}
      </fieldset>
    </Modal>
  );
}
