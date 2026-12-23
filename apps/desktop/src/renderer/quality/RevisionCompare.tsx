import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  RevisionAspects,
  type DocumentState,
  type EcadError,
  type EcadQualityApi,
  type EntityId,
  type Revision,
  type RevisionAspect,
  type RevisionChange,
  type RevisionComparison,
} from '@ecad/core/contracts';
import { loadArchivedState, safeCompare } from './revisionLogic';

export interface RevisionCompareProps {
  readonly state: DocumentState;
  readonly api: Pick<EcadQualityApi, 'loadState' | 'listStates'>;
  readonly describe: (error: EcadError) => string;
  readonly onJump: (change: RevisionChange) => void;
}

const Current = 'current';
const MaxRows = 500;

interface Result {
  readonly comparison: RevisionComparison;
  /** Mit „aktueller Stand“: der verglichene Zustand. */
  readonly against: DocumentState | null;
}

/** Zwei Stände vergleichen: je Änderung alt und neu, Filter nach Aspekt, Sprung zur Stelle. */
export function RevisionCompare(props: RevisionCompareProps) {
  const { state, api } = props;
  const { t } = useTranslation();
  /** Prüfsummen der Stände in der Projektdatei; `null` = noch nicht gelesen. */
  const [stored, setStored] = useState<ReadonlySet<string> | null>(null);
  const [from, setFrom] = useState<EntityId | null>(null);
  const [to, setTo] = useState<string>(Current);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aspects, setAspects] = useState<ReadonlySet<RevisionAspect>>(new Set(RevisionAspects));

  const released = state
    .getRevisionIds()
    .flatMap((id) => state.revisions.get(id) ?? [])
    .filter((r) => r.status === 'released');
  const checksums = released.map((r) => r.stateChecksum).join();

  useEffect(() => {
    let active = true;
    void api.listStates(undefined).then((response) => {
      if (active) setStored(new Set(response.ok ? response.value.map((i) => i.checksum) : []));
    });
    return () => {
      active = false;
    };
  }, [api, checksums]);

  const available = released.filter((r) => stored?.has(r.stateChecksum ?? '') === true);
  const missing = stored === null ? [] : released.filter((r) => !available.includes(r));
  const fromRevision = available.find((r) => r.id === from) ?? available.at(-1);

  const stateOf = async (revision: Revision): Promise<DocumentState | null> => {
    const loaded = await loadArchivedState(api, revision.stateChecksum ?? '');
    if (loaded.ok) return loaded.state;
    setError(props.describe(loaded.error));
    return null;
  };

  const compare = async (): Promise<void> => {
    if (fromRevision === undefined) return;
    setBusy(true);
    setError(null);
    setResult(null);
    const before = await stateOf(fromRevision);
    const target = available.find((r) => r.id === to);
    const after = before === null ? null : target === undefined ? state : await stateOf(target);
    if (before !== null && after !== null) {
      // Die Anzeige „Berechne …“ soll vor der Rechnung erscheinen.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const comparison = safeCompare(before, after);
      if (comparison === null) setError(t('revision.compare.tooLarge'));
      else setResult({ comparison, against: target === undefined ? state : null });
    }
    setBusy(false);
  };

  const shown =
    result?.comparison.changes.filter((c) => c.aspects.some((a) => aspects.has(a))) ?? [];

  return (
    <div data-testid="revision-compare">
      <h3>{t('revision.compare.title')}</h3>
      {missing.length === 0 ? null : (
        <p className="hint" data-testid="revision-states-missing">
          {t('revision.compare.missing', { list: missing.map((r) => r.label).join(', ') })}
        </p>
      )}
      {fromRevision === undefined ? (
        <p className="hint" data-testid="revision-compare-none">
          {t('revision.compare.none')}
        </p>
      ) : (
        <div className="quality-inline">
          <label className="quality-inline">
            {t('revision.compare.from')}
            <select
              data-testid="compare-from"
              value={fromRevision.id}
              onChange={(e) => {
                setFrom(e.target.value);
                setResult(null);
              }}
            >
              {available.map((r) => (
                <option key={r.id} value={r.id}>
                  {t('revision.named', { label: r.label })}
                </option>
              ))}
            </select>
          </label>
          <label className="quality-inline">
            {t('revision.compare.to')}
            <select
              data-testid="compare-to"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setResult(null);
              }}
            >
              <option value={Current}>{t('revision.compare.current')}</option>
              {available.map((r) => (
                <option key={r.id} value={r.id}>
                  {t('revision.named', { label: r.label })}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            data-testid="compare-run"
            disabled={busy}
            onClick={() => void compare()}
          >
            {t('revision.compare.run')}
          </button>
        </div>
      )}
      {busy ? <p role="status">{t('revision.computing')}</p> : null}
      {error === null ? null : (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
      {result === null ? null : (
        <>
          {result.against !== null && result.against !== state ? (
            <p className="hint error">{t('revision.compare.stale')}</p>
          ) : null}
          <div className="quality-inline">
            {RevisionAspects.map((aspect) => (
              <label key={aspect} className="quality-inline">
                <input
                  type="checkbox"
                  data-testid={`compare-aspect-${aspect}`}
                  checked={aspects.has(aspect)}
                  onChange={() => {
                    const next = new Set(aspects);
                    if (!next.delete(aspect)) next.add(aspect);
                    setAspects(next);
                  }}
                />
                {t(`revision.aspect.${aspect}`)} ({result.comparison.counts[aspect]})
              </label>
            ))}
          </div>
          <p data-testid="compare-count" data-count={shown.length}>
            {t('revision.compare.count', { total: shown.length })}
          </p>
          <div className="quality-scroll">
            <table className="quality-table">
              <thead>
                <tr>
                  <th>{t('revision.compare.subject')}</th>
                  <th>{t('revision.compare.designation')}</th>
                  <th>{t('revision.compare.action')}</th>
                  <th>{t('revision.compare.details')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, MaxRows).map((change) => (
                  <tr
                    key={`${change.subject}:${change.subjectId}`}
                    data-testid="compare-change"
                    data-subject={change.subject}
                  >
                    <td>{t(`revision.subject.${change.subject}`)}</td>
                    <td>
                      <button
                        type="button"
                        data-testid="compare-jump"
                        title={t('revision.compare.jump')}
                        onClick={() => {
                          props.onJump(change);
                        }}
                      >
                        {change.designation || t(`revision.subject.${change.subject}`)}
                      </button>
                    </td>
                    <td>{t(`revision.action.${change.action}`)}</td>
                    <td>
                      {change.fields.map((field, index) => (
                        <div key={index}>
                          {/* T8c: Feldnamen aus reports `revisionFieldLabel` (T7). */}
                          {t(`revision.fields.${field.field}`, { defaultValue: field.field })}:{' '}
                          {field.before ?? '–'} → {field.after ?? '–'}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown.length > MaxRows ? (
            <p className="hint">{t('revision.compare.truncated', { total: MaxRows })}</p>
          ) : null}
        </>
      )}
    </div>
  );
}
