import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArticleImportFields,
  ArticleImportModes,
  ArticleUnits,
  type ArticleImportMapping,
  type ArticleImportOpenResponse,
  type ArticleImportPreviewResponse,
  type ArticleImportRowError,
  type ArticleUpsertReport,
  type EcadError,
  type EcadRendererApiM6,
  type Language,
} from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';
import {
  columnChoices,
  mappingReady,
  proposeForSheet,
  setColumn,
  setHeaderRow,
} from './importWizardLogic';
import { notationText } from './notationText';
import { useDescribe } from './useDescribe';

export interface ArticleImportWizardProps {
  readonly api: EcadRendererApiM6;
  readonly onError: (error: EcadError) => void;
  /** `imported`: Artikel wurden in den Stamm geschrieben. */
  readonly onClose: (imported: boolean) => void;
}

const PreviewDebounceMs = 250;
const RawPreviewRows = 6;

/**
 * Import-Assistent (CSV/XLSX): Datei wählen (Dialog in Main), Blatt, Kopfzeile, Spaltenzuordnung mit Vorschau
 * und Fehlerliste, Modus, Import in den Stamm. Die Datei verlässt Main nicht; der Renderer arbeitet mit
 * Token, Blattvorschau und Zuordnung (ADR 0037).
 */
export function ArticleImportWizard({ api, onError, onClose }: ArticleImportWizardProps) {
  const { t, i18n } = useTranslation();
  const describe = useDescribe();
  const language: Language = i18n.language === 'en' ? 'en' : 'de';
  const [opened, setOpened] = useState<ArticleImportOpenResponse | null>(null);
  const [mapping, setMapping] = useState<ArticleImportMapping | null>(null);
  const [preview, setPreview] = useState<ArticleImportPreviewResponse | null>(null);
  const [report, setReport] = useState<ArticleUpsertReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tokenRef = useRef<string | null>(null);
  const requestId = useRef(0);

  // Beim Schließen (auch Escape, Unmount) den offenen Import in Main verwerfen.
  const discard = useCallback((): void => {
    const token = tokenRef.current;
    tokenRef.current = null;
    if (token !== null) void api.articles.importDiscard(token);
  }, [api]);
  useEffect(() => discard, [discard]);

  const chooseFile = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    discard();
    const r = await api.articles.importOpen();
    setBusy(false);
    if (!r.ok) {
      if (r.error.code !== 'CANCELLED') setError(describe(r.error));
      return;
    }
    tokenRef.current = r.value.token;
    setOpened(r.value);
    setMapping(r.value.proposedMapping);
    setPreview(null);
    setReport(null);
  };

  // Vorschau (entprellt), wenn sich die Zuordnung ändert.
  useEffect(() => {
    if (opened === null || mapping === null || !mappingReady(mapping)) return;
    const id = ++requestId.current;
    const timer = setTimeout(() => {
      void api.articles.importPreview({ token: opened.token, mapping }).then((r) => {
        if (id !== requestId.current) return;
        if (r.ok) {
          setPreview(r.value);
          setError(null);
        } else {
          setPreview(null);
          setError(describe(r.error));
        }
      });
    }, PreviewDebounceMs);
    return () => {
      clearTimeout(timer);
    };
  }, [api, opened, mapping, describe]);

  const apply = async (): Promise<void> => {
    if (opened === null || mapping === null) return;
    setBusy(true);
    const r = await api.articles.importApply({ token: opened.token, mapping });
    setBusy(false);
    if (!r.ok) {
      if (r.error.code === 'VALIDATION_FAILED' || r.error.code === 'INTERNAL') {
        setError(describe(r.error));
      } else {
        onError(r.error);
      }
      return;
    }
    tokenRef.current = null;
    setReport(r.value);
  };

  const close = (): void => {
    discard();
    onClose(report !== null);
  };

  if (report !== null) {
    return (
      <Modal title={t('articles.import.title')} testId="article-import-wizard" onClose={close}>
        <p data-testid="article-import-result">
          {t('articles.import.result', {
            added: report.added,
            updated: report.updated,
            unchanged: report.unchanged,
            skipped: report.skipped,
          })}
        </p>
      </Modal>
    );
  }

  if (opened === null || mapping === null) {
    return (
      <Modal
        title={t('articles.import.title')}
        testId="article-import-wizard"
        error={error}
        onClose={close}
        onSubmit={() => {
          if (!busy) void chooseFile();
        }}
        submitLabel={t('articles.import.chooseFile')}
      >
        <p>{t('articles.import.intro')}</p>
      </Modal>
    );
  }

  const sheet = opened.sheets[mapping.sheetIndex] ?? opened.sheets[0];
  if (sheet === undefined) return null;
  const choices = columnChoices(sheet, mapping.headerRow);
  /** Bei Funktionen steht die Stelle in der Zelle dabei (ADR 0088). */
  const reasonText = (e: ArticleImportRowError): string => {
    const reason = t(`articles.import.errorReason.${e.reason}`);
    const { notation, position, found } = e;
    return notation === undefined || position === undefined || found === undefined
      ? reason
      : `${reason} – ${notationText(t, { reason: notation, position, found })}`;
  };
  const update = (patch: Partial<ArticleImportMapping>): void => {
    setMapping({ ...mapping, ...patch });
  };
  const ready = mappingReady(mapping) && preview !== null && preview.validCount > 0 && !busy;

  return (
    <Modal
      title={t('articles.import.title')}
      testId="article-import-wizard"
      wide
      error={error}
      onClose={close}
      onSubmit={() => {
        if (ready) void apply();
      }}
      submitLabel={t('articles.import.run')}
    >
      <div
        className="articles-section"
        onKeyDown={(e) => {
          // Enter in einem Eingabefeld soll den Import nicht auslösen; dafür gibt es die Schaltfläche.
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
        }}
      >
        <p className="articles-info" data-testid="article-import-file">
          {t('articles.import.file', {
            name: opened.fileName,
            format: opened.format.toUpperCase(),
          })}
        </p>
        {opened.warnings.map((w, i) => (
          <p key={`${w.code}-${String(i)}`} className="articles-status warn">
            {t(`articles.import.warning.${w.code}`, w.params)}
          </p>
        ))}

        <div className="grid2">
          <Field label={t('articles.import.sheet')}>
            <select
              data-testid="article-import-sheet"
              value={mapping.sheetIndex}
              disabled={opened.sheets.length < 2}
              onChange={(e) => {
                const index = Number(e.target.value);
                const next = opened.sheets[index];
                if (next !== undefined) {
                  setMapping(proposeForSheet(next, index, language, mapping));
                }
              }}
            >
              {opened.sheets.map((s, i) => (
                <option key={`${s.name}-${String(i)}`} value={i}>
                  {t('articles.import.sheetOption', { name: s.name, rows: s.rowCount })}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('articles.import.mode')}>
            <select
              data-testid="article-import-mode"
              value={mapping.mode}
              onChange={(e) => {
                const mode = ArticleImportModes.find((m) => m === e.target.value);
                if (mode !== undefined) update({ mode });
              }}
            >
              {ArticleImportModes.map((m) => (
                <option key={m} value={m}>
                  {t(`articles.import.modes.${m}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('articles.import.headerRow')}>
            <input
              type="number"
              min={0}
              data-testid="article-import-header-row"
              value={mapping.headerRow}
              onChange={(e) => {
                setMapping(setHeaderRow(mapping, Number(e.target.value)));
              }}
            />
          </Field>
          <Field label={t('articles.import.firstDataRow')}>
            <input
              type="number"
              min={1}
              data-testid="article-import-first-row"
              value={mapping.firstDataRow}
              onChange={(e) => {
                update({ firstDataRow: Math.max(1, Math.floor(Number(e.target.value))) });
              }}
            />
          </Field>
          <Field label={t('articles.import.decimalSeparator')}>
            <select
              data-testid="article-import-decimal"
              value={mapping.decimalSeparator}
              onChange={(e) => {
                update({ decimalSeparator: e.target.value === '.' ? '.' : ',' });
              }}
            >
              <option value=",">{t('articles.import.comma')}</option>
              <option value=".">{t('articles.import.point')}</option>
            </select>
          </Field>
          <Field label={t('articles.import.dimensionUnit')}>
            <select
              value={mapping.dimensionUnit}
              onChange={(e) => {
                const unit = (['mm', 'cm', 'm'] as const).find((u) => u === e.target.value);
                if (unit !== undefined) update({ dimensionUnit: unit });
              }}
            >
              {(['mm', 'cm', 'm'] as const).map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('articles.import.defaultManufacturer')}>
            <input
              type="text"
              data-testid="article-import-default-manufacturer"
              value={mapping.defaults.manufacturer}
              onChange={(e) => {
                update({ defaults: { ...mapping.defaults, manufacturer: e.target.value } });
              }}
            />
          </Field>
          <div className="row">
            <Field label={t('articles.import.defaultCurrency')}>
              <input
                type="text"
                value={mapping.defaults.currency}
                onChange={(e) => {
                  update({ defaults: { ...mapping.defaults, currency: e.target.value } });
                }}
              />
            </Field>
            <Field label={t('articles.import.defaultUnit')}>
              <select
                value={mapping.defaults.unit}
                onChange={(e) => {
                  const unit = ArticleUnits.find((u) => u === e.target.value);
                  if (unit !== undefined) update({ defaults: { ...mapping.defaults, unit } });
                }}
              >
                {ArticleUnits.map((u) => (
                  <option key={u} value={u}>
                    {t(`articles.unit.${u}`)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </div>

        <fieldset>
          <legend>{t('articles.import.columns')}</legend>
          <div className="articles-mapping" data-testid="article-import-mapping">
            {ArticleImportFields.map((field) => (
              <label key={field} style={{ display: 'contents' }}>
                <span>
                  {t(`articles.import.field.${field}`)}
                  {field === 'orderNumber' ? ' *' : ''}
                </span>
                <select
                  data-testid={`article-import-col-${field}`}
                  value={mapping.columns[field] ?? ''}
                  onChange={(e) => {
                    setMapping(
                      setColumn(
                        mapping,
                        field,
                        e.target.value === '' ? null : Number(e.target.value),
                      ),
                    );
                  }}
                >
                  <option value="">{t('articles.import.notMapped')}</option>
                  {choices.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend>{t('articles.import.rawPreview')}</legend>
          <div className="articles-table-wrap">
            <table className="articles-table" data-testid="article-import-raw">
              <tbody>
                {sheet.rows
                  .slice(
                    Math.max(0, mapping.firstDataRow - 1),
                    Math.max(0, mapping.firstDataRow - 1) + RawPreviewRows,
                  )
                  .map((row, r) => (
                    <tr key={r}>
                      {choices.map((c) => (
                        <td key={c.value}>{row[c.value]?.value ?? ''}</td>
                      ))}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </fieldset>

        {!mappingReady(mapping) ? (
          <p className="articles-status warn" data-testid="article-import-incomplete">
            {t('articles.import.incomplete')}
          </p>
        ) : preview === null ? null : (
          <div className="articles-section" data-testid="article-import-preview">
            <p className="articles-status" data-testid="article-import-summary">
              {t('articles.import.summary', {
                valid: preview.validCount,
                errors: preview.errorCount,
                existing: preview.existingCount,
              })}
            </p>
            {mapping.mode === 'addAndUpdate' && preview.existingCount > 0 ? (
              <p className="articles-info" data-testid="article-import-functions-kept">
                {t(
                  mapping.columns.functions === undefined
                    ? 'articles.import.functionsKept'
                    : 'articles.import.functionsKeptEmpty',
                )}
              </p>
            ) : null}
            {preview.changeoverHints.count > 0 ? (
              <div data-testid="article-import-changeover">
                <p className="articles-status warn">
                  {t('articles.import.changeoverHint', { count: preview.changeoverHints.count })}
                </p>
                <ul className="articles-error-list">
                  {preview.changeoverHints.items.map((h, i) => (
                    <li key={i}>{t('articles.import.changeoverHintLine', { ...h })}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {preview.uncertainHints.count > 0 ? (
              <div data-testid="article-import-uncertain">
                <p className="articles-status warn">
                  {t('articles.import.uncertainHint', { count: preview.uncertainHints.count })}
                </p>
                <ul className="articles-error-list">
                  {preview.uncertainHints.items.map((h, i) => (
                    <li key={i}>{`${h.orderNumber}: ${h.names}`}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {preview.errorCount > 0 ? (
              <ul className="articles-error-list" data-testid="article-import-errors">
                {preview.errors.map((e, i) => (
                  <li key={`${String(e.row)}-${String(i)}`}>
                    {t('articles.import.errorLine', {
                      row: e.row,
                      field: e.field === null ? '–' : t(`articles.import.field.${e.field}`),
                      reason: reasonText(e),
                    })}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </div>
    </Modal>
  );
}
