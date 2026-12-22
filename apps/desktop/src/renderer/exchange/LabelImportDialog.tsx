import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createLabelImportCommand, planLabelImport } from '@ecad/core';
import type {
  Command,
  DocumentState,
  EcadError,
  EcadExchangeApi,
  EntityId,
  LabelImportItem,
  LabelImportProblem,
  LabelImportResponse,
} from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import './exchange.css';

export interface LabelImportDialogProps {
  readonly api: Pick<EcadExchangeApi, 'importLabels'>;
  /** Aktueller Zustand; die Vorschau folgt ihm. */
  readonly state: DocumentState;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onClose: () => void;
}

/** Mehr Zeilen zeigt eine Liste nicht; die Zahl in der Überschrift bleibt vollständig. */
export const LabelImportListLimit = 500;

/** Beschriftungen zurücklesen: Vorschau alt → neu, Konflikte einzeln wählbar, ein Undo-Schritt. */
export function LabelImportDialog(props: LabelImportDialogProps) {
  const { t } = useTranslation();
  const { api, state } = props;
  const [file, setFile] = useState<LabelImportResponse | null>(null);
  const [overwrite, setOverwrite] = useState<ReadonlySet<EntityId>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const choose = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await api.importLabels();
    setBusy(false);
    if (!result.ok) {
      if (result.error.code !== 'CANCELLED') setError(props.describe(result.error));
      return;
    }
    setFile(result.value);
    setOverwrite(new Set());
  };

  const entries = file?.outcome.ok === true ? file.outcome.entries : null;
  const plan = useMemo(
    () => (entries === null ? null : planLabelImport(state, entries)),
    [state, entries],
  );
  const of = (action: LabelImportItem['action']): readonly LabelImportItem[] =>
    plan?.items.filter((item) => item.action === action) ?? [];
  const updates = of('update');
  const conflicts = of('conflict');
  const chosen = conflicts.filter((item) => overwrite.has(item.id));
  const applicable = updates.length + chosen.length > 0;

  const apply = (): void => {
    if (entries === null || !applicable) return;
    const failure = props.execute(
      createLabelImportCommand(entries, { overwriteConflictIds: chosen.map((item) => item.id) }),
    );
    if (failure === null) props.onClose();
    else setError(props.describe(failure));
  };

  const problemText = (problem: LabelImportProblem): string => {
    const text = t(`exchange.labels.problems.${problem.code}`, { ...problem.params });
    if (problem.sheet === null) return text;
    return problem.row === null
      ? t('exchange.labels.inSheet', { sheet: problem.sheet, text })
      : t('exchange.labels.inRow', { sheet: problem.sheet, row: problem.row, text });
  };

  const value = (text: string): string => (text === '' ? t('exchange.labels.empty') : text);

  const item = (entry: LabelImportItem) => (
    <>
      <span className="exchange-kind">{t(`exchange.labels.kinds.${entry.kind}`)}</span>{' '}
      {entry.designation}
      <div data-testid="labels-change">
        {entry.action === 'missing' ? (
          value(entry.after)
        ) : (
          <>
            <del>{value(entry.before)}</del> → <ins>{value(entry.after)}</ins>
          </>
        )}
      </div>
    </>
  );

  const section = (action: LabelImportItem['action'], items: readonly LabelImportItem[]) => {
    if (items.length === 0) return null;
    return (
      <section data-testid={`labels-${action}`} data-count={items.length}>
        <h3>{t(`exchange.labels.sections.${action}`, { total: items.length })}</h3>
        {action === 'conflict' ? (
          <>
            <p className="hint">{t('exchange.labels.conflictHint')}</p>
            <label>
              <input
                type="checkbox"
                data-testid="labels-conflict-all"
                checked={chosen.length === conflicts.length}
                onChange={(event) => {
                  setOverwrite(new Set(event.target.checked ? conflicts.map((c) => c.id) : []));
                }}
              />
              <span>{t('exchange.labels.overwriteAll')}</span>
            </label>
          </>
        ) : null}
        <ul className="exchange-list">
          {items.slice(0, LabelImportListLimit).map((entry) => (
            <li key={`${entry.sheet}:${String(entry.row)}`}>
              {action === 'conflict' ? (
                <label>
                  <input
                    type="checkbox"
                    data-testid="labels-conflict"
                    checked={overwrite.has(entry.id)}
                    onChange={(event) => {
                      const next = new Set(overwrite);
                      if (event.target.checked) next.add(entry.id);
                      else next.delete(entry.id);
                      setOverwrite(next);
                    }}
                  />
                  <span>{item(entry)}</span>
                </label>
              ) : (
                item(entry)
              )}
            </li>
          ))}
        </ul>
        {items.length <= LabelImportListLimit ? null : (
          <p className="hint">
            {t('exchange.labels.more', { total: items.length - LabelImportListLimit })}
          </p>
        )}
      </section>
    );
  };

  return (
    <Modal
      title={t('exchange.labels.title')}
      testId="labels-import"
      onClose={props.onClose}
      onSubmit={applicable ? apply : undefined}
      submitLabel={t('exchange.labels.apply')}
      error={error}
      wide
    >
      <div className="row">
        <button
          type="button"
          data-testid="labels-choose"
          autoFocus
          disabled={busy}
          onClick={() => void choose()}
        >
          {t('exchange.labels.choose')}
        </button>
        <span data-testid="labels-file">{file?.fileName ?? t('exchange.labels.noFile')}</span>
      </div>
      {file?.outcome.ok === false ? (
        <section data-testid="labels-errors">
          <p role="alert">{t('exchange.labels.rejected')}</p>
          <ul className="exchange-list">
            {file.outcome.problems.map((problem, index) => (
              <li key={index}>{problemText(problem)}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {plan === null ? null : (
        <>
          <p data-testid="labels-summary">
            {t('exchange.labels.summary', {
              update: updates.length,
              conflict: conflicts.length,
              missing: of('missing').length,
              invalid: of('invalid').length,
              unchanged: plan.unchangedCount,
            })}
          </p>
          {applicable ? null : (
            <p className="hint" data-testid="labels-nothing">
              {t('exchange.labels.nothing')}
            </p>
          )}
          <div className="exchange-preview">
            {section('update', updates)}
            {section('conflict', conflicts)}
            {section('missing', of('missing'))}
            {section('invalid', of('invalid'))}
          </div>
        </>
      )}
    </Modal>
  );
}
