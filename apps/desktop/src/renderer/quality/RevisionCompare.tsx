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
import { revisionDesignationText, revisionFieldLabel, revisionValueText } from '@ecad/reports';
import {
  ComparisonFormats,
  exportComparison,
  type ComparisonApi,
  type ComparisonExport,
  type ComparisonFormat,
} from './comparisonExport';
import {
  jumpTarget,
  loadArchivedState,
  projectPair,
  safeCompare,
  type LoadedState,
} from './revisionLogic';
import { hasTargetLanguages, outputDocument } from '../translations/outputDocument';
import { OutputLanguageSelect } from '../translations/OutputLanguageSelect';

export interface RevisionCompareProps {
  readonly state: DocumentState;
  readonly api: Pick<EcadQualityApi, 'loadState' | 'listStates'>;
  readonly describe: (error: EcadError) => string;
  readonly onJump: (change: RevisionChange) => void;
  readonly exporter: ComparisonApi;
  readonly exportContext: Pick<
    ComparisonExport,
    'connectivity' | 'projectInfo' | 'translate'
  > | null;
}

const Current = 'current';
const MaxRows = 500;

interface Result {
  readonly comparison: RevisionComparison;
  readonly before: DocumentState;
  readonly after: DocumentState;
  readonly beforeLabel: string;
  readonly afterLabel: string;
  /** Mit „aktueller Stand“: der verglichene Zustand. */
  readonly against: DocumentState | null;
}

/** Zwei Stände vergleichen: je Änderung alt und neu, Filter nach Aspekt, Sprung zur Stelle. */
export function RevisionCompare(props: RevisionCompareProps) {
  const { state, api } = props;
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'de';
  const separator = language === 'de' ? ',' : '.';
  const [notice, setNotice] = useState<string | null>(null);
  /** Prüfsummen der Stände in der Projektdatei; `null` = noch nicht gelesen. */
  const [stored, setStored] = useState<ReadonlySet<string> | null>(null);
  const [from, setFrom] = useState<EntityId | null>(null);
  const [to, setTo] = useState<string>(Current);
  const [result, setResult] = useState<Result | null>(null);
  /** M10: Ausgabesprache des Exports; `null` = Quellsprache. */
  const [choice, setChoice] = useState<string | null>(null);
  const projectInfo = props.exportContext?.projectInfo ?? null;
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

  const stateOf = async (revision: Revision): Promise<(LoadedState & { ok: true }) | null> => {
    const loaded = await loadArchivedState(api, revision.stateChecksum ?? '');
    if (loaded.ok) return loaded;
    setError(props.describe(loaded.error));
    return null;
  };

  const compare = async (): Promise<void> => {
    if (fromRevision === undefined) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setNotice(null);
    const older = await stateOf(fromRevision);
    const target = available.find((r) => r.id === to);
    const newer = older === null || target === undefined ? null : await stateOf(target);
    const before = older?.state ?? null;
    const after = older === null ? null : target === undefined ? state : (newer?.state ?? null);
    if (before !== null && after !== null) {
      // Die Anzeige „Berechne …“ soll vor der Rechnung erscheinen.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const comparison = safeCompare(
        before,
        after,
        older === null
          ? undefined
          : projectPair(
              older.project,
              target === undefined ? projectInfo : (newer?.project ?? null),
            ),
      );
      if (comparison === null) setError(t('revision.compare.tooLarge'));
      else {
        setResult({
          comparison,
          before,
          after,
          beforeLabel: fromRevision.label,
          afterLabel: target?.label ?? t('revision.compare.current'),
          against: target === undefined ? state : null,
        });
      }
    }
    setBusy(false);
  };

  const save = async (format: ComparisonFormat): Promise<void> => {
    if (result === null || props.exportContext === null) return;
    setError(null);
    setNotice(null);
    const output =
      projectInfo === null || !hasTargetLanguages(state)
        ? undefined
        : outputDocument(state, projectInfo, choice, language);
    const fixed = output === undefined ? null : i18n.getFixedT(output.language);
    const saved = await exportComparison(
      props.exporter,
      {
        ...props.exportContext,
        ...result,
        language,
        output,
        ...(fixed === null ? {} : { translate: (key: string) => fixed(key) }),
      },
      format,
    );
    if (saved.ok) setNotice(t('revision.compare.exported'));
    else if (saved.error.code !== 'CANCELLED') setError(props.describe(saved.error));
  };

  /** Projektsymbole zählt core zu den Vorlagen; der Anwender nennt sie Symbol. */
  const subjectKind = (change: RevisionChange): string =>
    result !== null &&
    change.subject === 'template' &&
    (result.after.projectSymbols.has(change.subjectId) ||
      result.before.projectSymbols.has(change.subjectId))
      ? 'symbol'
      : change.subject;
  const nameOf = (change: RevisionChange): string =>
    revisionDesignationText(language, change.subject, change.designation, change.subjectId) ||
    t(`revision.subject.${subjectKind(change)}`);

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
          {projectInfo === null || !hasTargetLanguages(state) ? null : (
            <OutputLanguageSelect
              state={state}
              projectInfo={projectInfo}
              value={choice ?? state.settings.languages.source}
              onChange={setChoice}
            />
          )}
          <div className="quality-inline">
            {t('revision.compare.export')}
            {ComparisonFormats.map((format) => (
              <button
                key={format}
                type="button"
                data-testid={`compare-export-${format}`}
                disabled={props.exportContext === null}
                onClick={() => void save(format)}
              >
                {format.toUpperCase()}
              </button>
            ))}
            {notice === null ? null : <span role="status">{notice}</span>}
          </div>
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
                    <td>{t(`revision.subject.${subjectKind(change)}`)}</td>
                    <td>
                      {jumpTarget(state, change) === null ? (
                        // Ohne Stelle im Projekt (Projektangaben, Gelöschtes) gibt es keinen Sprung.
                        <span data-testid="compare-name">{nameOf(change)}</span>
                      ) : (
                        <button
                          type="button"
                          data-testid="compare-jump"
                          title={t('revision.compare.jump')}
                          onClick={() => {
                            props.onJump(change);
                          }}
                        >
                          {nameOf(change)}
                        </button>
                      )}
                    </td>
                    <td>{t(`revision.action.${change.action}`)}</td>
                    <td>
                      {change.fields.map((field, index) => (
                        <div key={index}>
                          {revisionFieldLabel(language, field.field)}:{' '}
                          {revisionValueText(language, field.field, field.before, separator)} →{' '}
                          {revisionValueText(language, field.field, field.after, separator)}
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
