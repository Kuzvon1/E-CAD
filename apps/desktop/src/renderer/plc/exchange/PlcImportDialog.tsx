import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { validatePlcExchange } from '@ecad/core';
import {
  PlcImportModes,
  type Command,
  type ConnectivityModel,
  type DocumentState,
  type EcadError,
  type EcadPlcApi,
  type PlcImportItem,
  type PlcImportMode,
  type PlcImportProblem,
  type PlcImportResponse,
} from '@ecad/core/contracts';
import { Modal } from '../../ui/Modal';
import { plcExchangeBackend, type PlcExchangeBackend } from './plcExchangeBackend';
import {
  importRows,
  importSections,
  newDesignationLabels,
  problemText,
  readPlcResponse,
  type PlcImportRow,
  type Translate,
} from './plcExchangeView';
import { PlcApcNoticeList } from './PlcApcNoticeList';
import './exchange.css';

export interface PlcImportDialogProps {
  readonly api: { readonly plc: EcadPlcApi };
  /** Aktueller Zustand; die Vorschau folgt ihm. */
  readonly state: DocumentState;
  /** Für die wirksamen Kommentare beim Import nach AR APC. */
  readonly connectivity: ConnectivityModel;
  readonly execute: (command: Command) => EcadError | null;
  /** Standard: core. */
  readonly backend?: PlcExchangeBackend;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

/** Mehr Zeilen zeigt eine Liste nicht; die Zahl in der Überschrift bleibt vollständig. */
export const PlcImportListLimit = 500;

/** Vermerke ohne alten Wert (neu Angelegtes, Überschneidung), nicht „alt → neu“. */
const NoteFields: ReadonlySet<string> = new Set(['newDevice', 'newStructure', 'duplicateAddress']);

/**
 * Import der SPS-Belegung: Datei wählen, Vorschau (neu, geändert, übersprungen, nicht in der Datei) oder
 * Fehlerliste; übernommen wird in einem Undo-Schritt, gelöscht wird nie. Eine Datei nach AR APC wird zuerst für
 * dieses Projekt übersetzt (`resolvePlcApc`), dann läuft dieselbe Vorschau.
 */
export function PlcImportDialog(props: PlcImportDialogProps) {
  const { t } = useTranslation();
  const { api, state, backend = plcExchangeBackend } = props;
  const [file, setFile] = useState<PlcImportResponse | null>(null);
  const [mode, setMode] = useState<PlcImportMode>('updateOnly');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const translate: Translate = (key, params) => t(key, params ?? {});

  const choose = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await api.plc.importFile();
    setBusy(false);
    if (!result.ok) {
      if (result.error.code !== 'CANCELLED') setError(props.describe(result.error));
      return;
    }
    setFile(result.value);
    // In ein Projekt ohne Baugruppen lässt sich nur etwas übernehmen, wenn angelegt werden darf.
    setMode(state.plcModules.size === 0 ? 'addAndUpdate' : 'updateOnly');
  };

  const read = useMemo(() => (file === null ? null : readPlcResponse(file)), [file]);
  // Die Übersetzung nach AR APC hängt vom Projekt ab.
  const translated = useMemo(
    () =>
      read?.ok === true && read.profile === 'arApc'
        ? backend.resolveImport(state, read.model, props.connectivity)
        : null,
    [backend, read, state, props.connectivity],
  );
  // Ein ungültiges Modell ergäbe eine leere Vorschau; deshalb vorher prüfen und als Fehler zeigen.
  const checked = useMemo(() => {
    if (read?.ok !== true) return null;
    if (read.profile !== 'arApc') return validatePlcExchange(read.model);
    if (translated === null) return null;
    return translated.ok ? validatePlcExchange(translated.value.model) : translated;
  }, [read, translated]);
  const model = checked?.ok === true ? checked.value : null;
  const rejected: readonly PlcImportProblem[] | null =
    read?.ok === false
      ? read.problems
      : checked?.ok === false
        ? [
            {
              row: null,
              code: 'invalidModel',
              params: { field: String(checked.error.params?.['field'] ?? '') },
            },
          ]
        : null;
  const warnings = read?.ok === true ? read.warnings : [];
  const notices = translated?.ok === true ? translated.value.notices : [];
  const assigned = useMemo(
    () =>
      read?.ok === true && read.profile === 'arApc' && model !== null
        ? newDesignationLabels(read.model, model, state.settings.designationStyle)
        : null,
    [read, model, state.settings.designationStyle],
  );
  const plan = useMemo(
    () => (model === null ? null : backend.planImport(state, model, mode)),
    [backend, state, model, mode],
  );
  const sections = plan === null ? null : importSections(plan);
  const applicable = sections !== null && sections.added.length + sections.updated.length > 0;

  const apply = (): void => {
    if (model === null || !applicable) return;
    const failure = props.execute(backend.importCommand(model, mode));
    if (failure === null) props.onClose();
    else setError(props.describe(failure));
  };

  const problems = (list: readonly PlcImportProblem[], testId: string) => (
    <ul className="plc-exchange-list" data-testid={testId}>
      {list.slice(0, PlcImportListLimit).map((problem, index) => (
        <li key={index}>{problemText(translate, problem)}</li>
      ))}
    </ul>
  );

  const more = (count: number) =>
    count <= PlcImportListLimit ? null : (
      <p className="hint">{t('plc.import.more', { count: count - PlcImportListLimit })}</p>
    );

  const element = ({ item, channels }: PlcImportRow) =>
    channels === null ? (
      <>
        <span className="plc-exchange-entity">{t(`plc.import.entities.${item.entity}`)}</span>{' '}
        {item.label}
      </>
    ) : (
      <>
        <span className="plc-exchange-entity">
          {channels.length === 1
            ? t('plc.import.channelOf')
            : t('plc.import.channelsOf', { total: channels.length })}
        </span>{' '}
        {item.label}: {channels.join(', ')}
      </>
    );

  const changes = (item: PlcImportItem) =>
    item.changes.map((change) => (
      <div key={change.field} data-testid="plc-import-change">
        {t(`plc.import.fields.${change.field}`, change.field)}:{' '}
        {NoteFields.has(change.field) ? (
          change.after
        ) : (
          <>
            <del>{change.before === '' ? t('plc.import.empty') : change.before}</del> →{' '}
            <ins>{change.after === '' ? t('plc.import.empty') : change.after}</ins>
          </>
        )}
      </div>
    ));

  const section = (
    name: 'added' | 'updated' | 'skipped' | 'missing',
    items: readonly PlcImportItem[],
  ) => {
    if (items.length === 0) return null;
    const rows = importRows(items);
    return (
      <section data-testid={`plc-import-${name}`} data-count={items.length}>
        <h3>{t(`plc.import.sections.${name}`, { total: items.length })}</h3>
        {name === 'missing' ? <p className="hint">{t('plc.import.missingHint')}</p> : null}
        <ul className="plc-exchange-list">
          {rows.slice(0, PlcImportListLimit).map((row) => (
            <li key={`${row.item.entity}:${row.item.label}:${row.channels?.[0] ?? ''}`}>
              {element(row)}
              {row.item.entity === 'module' && assigned?.has(row.item.label) === true ? (
                <span className="plc-exchange-new" data-testid="plc-import-new-designation">
                  {' '}
                  ({t('plc.import.newDesignation')})
                </span>
              ) : null}
              {row.item.reason === null ? null : (
                <div className="plc-exchange-reason">
                  {t(`plc.import.reasons.${row.item.reason}`, row.item.reason)}
                </div>
              )}
              {changes(row.item)}
            </li>
          ))}
        </ul>
        {more(rows.length)}
      </section>
    );
  };

  return (
    <Modal
      title={t('plc.import.title')}
      testId="plc-import"
      onClose={props.onClose}
      // Ohne etwas zu übernehmen gibt es nur „Schließen“.
      onSubmit={applicable ? apply : undefined}
      submitLabel={t('plc.import.apply')}
      error={error}
      wide
    >
      <div className="row">
        <button
          type="button"
          data-testid="plc-import-choose"
          disabled={busy}
          onClick={() => void choose()}
        >
          {t('plc.import.choose')}
        </button>
        <span data-testid="plc-import-file">{file?.fileName ?? t('plc.import.noFile')}</span>
      </div>
      {read?.ok === true ? (
        <p data-testid="plc-import-profile">
          {t('plc.import.profile', { profile: t(`plc.import.profiles.${read.profile}`) })}
        </p>
      ) : null}
      {rejected !== null ? (
        <section data-testid="plc-import-errors">
          <p role="alert">{t('plc.import.rejected')}</p>
          {problems(rejected, 'plc-import-problems')}
          {more(rejected.length)}
        </section>
      ) : null}
      {warnings.length > 0 || notices.length > 0 ? (
        <section>
          <h3>{t('plc.import.warnings')}</h3>
          <div className="plc-exchange-losses">
            {warnings.length > 0 ? problems(warnings, 'plc-import-warnings') : null}
            {notices.length > 0 ? (
              <PlcApcNoticeList notices={notices} testId="plc-import-notices" />
            ) : null}
          </div>
        </section>
      ) : null}
      {sections === null || plan === null ? null : (
        <>
          <fieldset className="plc-exchange-choice">
            <legend>{t('plc.import.mode')}</legend>
            {PlcImportModes.map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="plc-import-mode"
                  data-testid={`plc-import-mode-${value}`}
                  checked={mode === value}
                  onChange={() => {
                    setMode(value);
                  }}
                />
                <span>{t(`plc.import.modes.${value}`)}</span>
              </label>
            ))}
          </fieldset>
          <p data-testid="plc-import-summary">
            {t('plc.import.summary', {
              added: sections.added.length,
              updated: sections.updated.length,
              skipped: sections.skipped.length,
              missing: sections.missing.length,
              unchanged: plan.unchangedCount,
            })}
          </p>
          {applicable ? null : (
            <p className="hint" data-testid="plc-import-nothing">
              {t('plc.import.nothing')}
            </p>
          )}
          <div className="plc-exchange-preview">
            {section('added', sections.added)}
            {section('updated', sections.updated)}
            {section('skipped', sections.skipped)}
            {section('missing', sections.missing)}
          </div>
        </>
      )}
    </Modal>
  );
}
