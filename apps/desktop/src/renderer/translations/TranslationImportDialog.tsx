import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createTranslationImportCommand, planTranslationImport } from '@ecad/core';
import {
  TranslationLimits,
  type Command,
  type DocumentState,
  type EcadError,
  type EcadQualityApi,
  type ProjectInfo,
  type QualityIpcInvokeMap,
  type TranslationImportAction,
  type TranslationImportItem,
  type TranslationReadOutcome,
} from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import { languageLabel } from './languages';

export interface TranslationImportDialogProps {
  readonly api: Pick<EcadQualityApi, 'importTranslations'>;
  /** Aktueller Zustand; die Vorschau folgt ihm. */
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo | undefined;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

/** Mehr Zeilen zeigt eine Liste nicht; die Zahl in der Überschrift bleibt vollständig. */
export const TranslationImportListLimit = 300;

type Choosable = 'conflict' | 'unusedSource';
type ReadProblem = Extract<TranslationReadOutcome, { ok: false }>['problems'][number];

/** Übersetzungen zurücklesen: Vorschau je Aktion, Auswahl einzeln, ein Undo-Schritt. */
export function TranslationImportDialog(props: TranslationImportDialogProps) {
  const { t, i18n } = useTranslation();
  const { api, state, projectInfo } = props;
  const [file, setFile] = useState<QualityIpcInvokeMap['translation:import']['response'] | null>(
    null,
  );
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const choose = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await api.importTranslations(undefined);
    setBusy(false);
    if (!result.ok) {
      if (result.error.code !== 'CANCELLED') setError(props.describe(result.error));
      return;
    }
    setFile(result.value);
    setChosen(new Set());
  };

  const table = file?.outcome.ok === true ? file.outcome.table : null;
  const plan = useMemo(
    () => (table === null ? null : planTranslationImport(state, table, projectInfo)),
    [state, table, projectInfo],
  );
  const groups = useMemo(() => {
    const map: Record<TranslationImportAction, TranslationImportItem[]> = {
      add: [],
      update: [],
      conflict: [],
      unusedSource: [],
      invalid: [],
    };
    for (const item of plan?.items ?? []) map[item.action].push(item);
    return map;
  }, [plan]);
  const count =
    groups.add.length +
    groups.update.length +
    [...groups.conflict, ...groups.unusedSource].filter((i) => chosen.has(i.key)).length;
  // Die Sprachen der Datei gehören zur selben Quellsprache.
  const otherSource =
    table !== null && table.source !== state.settings.languages.source ? table.source : null;

  const apply = (): void => {
    if (table === null || count === 0) return;
    const failure = props.execute(
      createTranslationImportCommand(table, { acceptKeys: [...chosen], projectInfo }),
    );
    if (failure === null) props.onClose();
    else if (failure.params?.['reason'] === 'tooManyLanguages') {
      setError(t('translations.import.tooManyLanguages', { max: TranslationLimits.maxTargets }));
    } else setError(props.describe(failure));
  };

  const problemText = (problem: ReadProblem): string => {
    const text = t(`translations.import.problems.${problem.code}`, { ...problem.params });
    return problem.row === null ? text : t('translations.import.inRow', { row: problem.row, text });
  };

  const toggle = (keys: readonly string[], on: boolean): void => {
    const next = new Set(chosen);
    for (const key of keys) {
      if (on) next.add(key);
      else next.delete(key);
    }
    setChosen(next);
  };

  const body = (item: TranslationImportItem) => (
    <>
      <span className="translation-kind">
        {languageLabel(item.language, i18n.language)} · {t(`translations.scope.${item.scope}`)}
      </span>{' '}
      {item.source}
      <div>
        {item.before === '' ? null : (
          <>
            <del>{item.before}</del> →{' '}
          </>
        )}
        <ins>{item.after}</ins>
      </div>
    </>
  );

  const section = (action: TranslationImportAction) => {
    const items = groups[action];
    if (items.length === 0) return null;
    const choosable: Choosable | null =
      action === 'conflict' || action === 'unusedSource' ? action : null;
    return (
      <section data-testid={`translation-import-${action}`} data-count={items.length}>
        <h3>{t(`translations.import.sections.${action}`, { total: items.length })}</h3>
        {action === 'conflict' || action === 'unusedSource' || action === 'invalid' ? (
          <p className="hint">{t(`translations.import.hints.${action}`)}</p>
        ) : null}
        {choosable === null ? null : (
          <label>
            <input
              type="checkbox"
              data-testid={`translation-import-all-${choosable}`}
              checked={items.every((i) => chosen.has(i.key))}
              onChange={(event) => {
                toggle(
                  items.map((i) => i.key),
                  event.target.checked,
                );
              }}
            />
            <span>{t(`translations.import.all.${choosable}`)}</span>
          </label>
        )}
        <ul className="translation-list">
          {items.slice(0, TranslationImportListLimit).map((item, index) => (
            <li key={`${String(index)}:${item.key}`}>
              {choosable === null ? (
                body(item)
              ) : (
                <label>
                  <input
                    type="checkbox"
                    data-testid="translation-import-choice"
                    checked={chosen.has(item.key)}
                    onChange={(event) => {
                      toggle([item.key], event.target.checked);
                    }}
                  />
                  <span>{body(item)}</span>
                </label>
              )}
            </li>
          ))}
        </ul>
        {items.length <= TranslationImportListLimit ? null : (
          <p className="hint">
            {t('translations.import.more', { total: items.length - TranslationImportListLimit })}
          </p>
        )}
      </section>
    );
  };

  return (
    <Modal
      title={t('translations.import.title')}
      testId="translation-import"
      onClose={props.onClose}
      onSubmit={count > 0 ? apply : undefined}
      submitLabel={t('translations.import.apply', { total: count })}
      error={error}
      wide
    >
      <div className="row">
        <button
          type="button"
          data-testid="translation-import-choose"
          autoFocus
          disabled={busy}
          onClick={() => void choose()}
        >
          {t('translations.import.choose')}
        </button>
        <span>{file?.fileName ?? t('translations.import.noFile')}</span>
      </div>
      {file?.outcome.ok === false ? (
        <section data-testid="translation-import-errors">
          <p role="alert">{t('translations.import.rejected')}</p>
          <ul className="translation-list">
            {file.outcome.problems.map((problem, index) => (
              <li key={index}>{problemText(problem)}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {plan === null ? null : (
        <>
          <p data-testid="translation-import-summary">
            {t('translations.import.summary', {
              add: groups.add.length,
              update: groups.update.length,
              conflict: groups.conflict.length,
              unused: groups.unusedSource.length,
              invalid: groups.invalid.length,
              unchanged: plan.unchangedCount,
            })}
          </p>
          {otherSource === null ? null : (
            <p className="translation-alert" data-testid="translation-import-source">
              {t('translations.import.otherSource', {
                file: languageLabel(otherSource, i18n.language),
                project: languageLabel(state.settings.languages.source, i18n.language),
              })}
            </p>
          )}
          {plan.newLanguages.length === 0 ? null : (
            <p data-testid="translation-import-new-languages">
              {t('translations.import.newLanguages', {
                languages: plan.newLanguages.map((l) => languageLabel(l, i18n.language)).join(', '),
              })}
            </p>
          )}
          {count > 0 ? null : <p className="hint">{t('translations.import.nothing')}</p>}
          <div className="translation-preview">
            {section('add')}
            {section('update')}
            {section('conflict')}
            {section('unusedSource')}
            {section('invalid')}
          </div>
        </>
      )}
    </Modal>
  );
}
