import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { reportDefinitionCommandFactories as factories } from '@ecad/core';
import {
  ReportKinds,
  ReportSections,
  type AnyReportKind,
  type Command,
  type DocumentState,
  type EcadError,
  type EntityId,
  type ReportDefinition,
  type ReportSection,
} from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';

export interface ReportDefinitionsWindowProps {
  readonly state: DocumentState;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onOpenTemplates: () => void;
  readonly onClose: () => void;
}

/** Definitionen eines Abschnitts nach Reihenfolge. */
export function definitionsOf(state: DocumentState, section: ReportSection): ReportDefinition[] {
  const result: ReportDefinition[] = [];
  for (const id of state.getReportDefinitionIds(section)) {
    const definition = state.reportDefinitions.get(id);
    if (definition !== undefined) result.push(definition);
  }
  return result;
}

/** Fenster „Berichte im Projekt“: Definitionen anlegen, ordnen, umbenennen, Vorlage wählen, löschen. */
export function ReportDefinitionsWindow(props: ReportDefinitionsWindowProps) {
  const { t } = useTranslation();
  const { state, execute, describe } = props;
  const [error, setError] = useState<string | null>(null);
  const [newKind, setNewKind] = useState<AnyReportKind>('billOfMaterials');
  const [newSection, setNewSection] = useState<ReportSection>('back');

  const run = (command: Command): void => {
    const failure = execute(command);
    setError(failure === null ? null : describe(failure));
  };

  const row = (definition: ReportDefinition, index: number, list: readonly ReportDefinition[]) => {
    const templates = [...state.reportTemplates.values()].filter(
      (tpl) => tpl.reportKind === definition.reportKind,
    );
    const before = list[index - 1];
    const after = list[index + 1];
    return (
      <tr key={definition.id} data-testid="definition-row" data-definition-id={definition.id}>
        <td>{t(`reports.kinds.${definition.reportKind}`)}</td>
        <td>
          <input
            data-testid="definition-title"
            aria-label={t('reportDefinitions.title')}
            defaultValue={definition.title}
            placeholder={t(`reports.kinds.${definition.reportKind}`)}
            maxLength={100}
            onBlur={(event) => {
              if (event.target.value !== definition.title) {
                run(factories.updateDefinition(definition.id, { title: event.target.value }));
              }
            }}
          />
        </td>
        <td>
          <input
            data-testid="definition-prefix"
            aria-label={t('reportDefinitions.prefix')}
            size={6}
            defaultValue={definition.designationPrefix}
            maxLength={8}
            onBlur={(event) => {
              if (event.target.value !== definition.designationPrefix) {
                run(
                  factories.updateDefinition(definition.id, {
                    designationPrefix: event.target.value,
                  }),
                );
              }
            }}
          />
        </td>
        <td>
          <select
            data-testid="definition-template"
            aria-label={t('reportDefinitions.template')}
            value={definition.templateId ?? ''}
            onChange={(event) => {
              run(
                factories.updateDefinition(definition.id, {
                  templateId: event.target.value === '' ? null : event.target.value,
                }),
              );
            }}
          >
            <option value="">{t('reportDefinitions.builtinTemplate')}</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}
              </option>
            ))}
          </select>
        </td>
        <td className="row-actions">
          <button
            type="button"
            data-testid="definition-up"
            aria-label={t('reportDefinitions.moveUp')}
            disabled={before === undefined}
            onClick={() => {
              run(
                factories.moveDefinitions([definition.id], definition.section, before?.id ?? null),
              );
            }}
          >
            ▲
          </button>
          <button
            type="button"
            data-testid="definition-down"
            aria-label={t('reportDefinitions.moveDown')}
            disabled={after === undefined}
            onClick={() => {
              const next = list[index + 2];
              run(factories.moveDefinitions([definition.id], definition.section, next?.id ?? null));
            }}
          >
            ▼
          </button>
          <button
            type="button"
            data-testid="definition-section"
            title={t('reportDefinitions.switchSection')}
            onClick={() => {
              run(
                factories.moveDefinitions(
                  [definition.id],
                  definition.section === 'front' ? 'back' : 'front',
                  null,
                ),
              );
            }}
          >
            {definition.section === 'front' ? '⇩' : '⇧'}
          </button>
          <button
            type="button"
            data-testid="definition-delete"
            onClick={() => {
              run(factories.deleteDefinitions([definition.id]));
            }}
          >
            {t('reportDefinitions.delete')}
          </button>
        </td>
      </tr>
    );
  };

  return (
    <Modal
      title={t('reportDefinitions.windowTitle')}
      testId="report-definitions"
      onClose={props.onClose}
      error={error}
      wide
    >
      <div className="row">
        <button
          type="button"
          data-testid="definitions-create-defaults"
          onClick={() => {
            run(factories.createDefaultDefinitions());
          }}
        >
          {t('reportDefinitions.createDefaults')}
        </button>
        <button type="button" data-testid="definitions-templates" onClick={props.onOpenTemplates}>
          {t('reportDefinitions.templates')}
        </button>
      </div>
      {ReportSections.map((section) => {
        const list = definitionsOf(state, section);
        return (
          <fieldset key={section} data-testid={`definitions-${section}`}>
            <legend>{t(`reportDefinitions.section.${section}`)}</legend>
            {list.length === 0 ? (
              <p className="hint">{t('reportDefinitions.empty')}</p>
            ) : (
              <table className="definitions-table">
                <thead>
                  <tr>
                    <th>{t('reportDefinitions.kind')}</th>
                    <th>{t('reportDefinitions.title')}</th>
                    <th>{t('reportDefinitions.prefix')}</th>
                    <th>{t('reportDefinitions.template')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>{list.map((d, i) => row(d, i, list))}</tbody>
              </table>
            )}
          </fieldset>
        );
      })}
      <fieldset>
        <legend>{t('reportDefinitions.add')}</legend>
        <div className="row">
          <select
            data-testid="definition-new-kind"
            aria-label={t('reportDefinitions.kind')}
            value={newKind}
            onChange={(event) => {
              setNewKind(event.target.value as AnyReportKind);
            }}
          >
            {/* Der Vergleich braucht zwei Stände: nur im Fenster „Revisionen“. */}
            {ReportKinds.filter((kind) => kind !== 'revisionComparison').map((kind) => (
              <option key={kind} value={kind}>
                {t(`reports.kinds.${kind}`)}
              </option>
            ))}
          </select>
          <select
            data-testid="definition-new-section"
            aria-label={t('reportDefinitions.sectionLabel')}
            value={newSection}
            onChange={(event) => {
              setNewSection(event.target.value as ReportSection);
            }}
          >
            {ReportSections.map((section) => (
              <option key={section} value={section}>
                {t(`reportDefinitions.section.${section}`)}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="definition-add"
            onClick={() => {
              run(
                factories.createDefinition({
                  reportKind: newKind,
                  section: newSection,
                  title: '',
                  templateId: null,
                  filter: {},
                  pageFormat: null,
                  orientation: null,
                  frameTemplateId: null,
                  designationPrefix: '',
                }),
              );
            }}
          >
            {t('reportDefinitions.addButton')}
          </button>
        </div>
      </fieldset>
    </Modal>
  );
}

export type { EntityId };
