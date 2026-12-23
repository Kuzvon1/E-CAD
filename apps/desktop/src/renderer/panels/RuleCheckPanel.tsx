import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  RuleSeverities,
  type DocumentState,
  type EntityId,
  type RuleCheckEvaluation,
  type RuleCode,
  type RuleMessage,
  type RuleSeverity,
} from '@ecad/core/contracts';
import { pageLabelMap } from '../flows/pageLabels';
import {
  codesOf,
  DefaultRuleFilter,
  groupRows,
  locationOf,
  messageText,
  type RuleFilter,
  type RuleRow,
} from '../ruleCheck/ruleCheckView';
import { exceptionNote } from '../quality/RuleSettingsWindow';

export interface RuleCheckPanelProps {
  readonly state: DocumentState | null;
  readonly evaluation: RuleCheckEvaluation;
  /** Das Projekt wurde seit der Prüfung geändert. */
  readonly stale: boolean;
  /** Schlüssel der gewählten Meldung. */
  readonly selectedKey: string | null;
  /** Vorgabe für den Code-Filter (z. B. aus der Statusleiste „Offene Enden“); Wechsel setzt den Filter. */
  readonly codeFilter: { readonly code: RuleCode | null; readonly signal: number };
  readonly onSelect: (message: RuleMessage) => void;
  readonly onJump: (message: RuleMessage) => void;
  readonly onRecheck: () => void;
  readonly onExcept: (message: RuleMessage) => void;
  readonly onRemoveException: (exceptionId: EntityId) => void;
  readonly onSettings: () => void;
  readonly onClose: () => void;
}

/**
 * Meldungsfenster der Regelprüfung: Zähler, Filter, Gruppen nach Schwere, Sprung per Doppelklick/Enter.
 * Ausgenommene Befunde, unbenutzte Ausnahmen und unvollständig geprüfte Regeln stehen immer sichtbar dabei.
 */
export function RuleCheckPanel(props: RuleCheckPanelProps) {
  const { t } = useTranslation();
  const { state, evaluation } = props;
  const { report } = evaluation;
  const [severities, setSeverities] = useState<ReadonlySet<RuleSeverity>>(
    DefaultRuleFilter.severities,
  );
  const [text, setText] = useState('');
  const [code, setCode] = useState<RuleCode | null>(props.codeFilter.code);
  const [codeSignal, setCodeSignal] = useState(props.codeFilter.signal);
  if (codeSignal !== props.codeFilter.signal) {
    setCodeSignal(props.codeFilter.signal);
    setCode(props.codeFilter.code);
  }

  const translate = (key: string, params?: Record<string, unknown>): string =>
    params === undefined ? t(key) : t(key, params);
  const labels = useMemo(() => (state === null ? new Map() : pageLabelMap(state)), [state]);
  const changed = new Set(
    evaluation.changedExceptionIds.flatMap((id) => state?.ruleExceptions.get(id)?.key ?? []),
  );
  const unused = evaluation.unusedExceptionIds.flatMap((id) => state?.ruleExceptions.get(id) ?? []);
  const selected = report.messages.find((m) => m.key === props.selectedKey);

  const rows = useMemo<RuleRow[]>(() => {
    if (state === null) return [];
    return report.messages.map((message, index) => ({
      index,
      message,
      text: messageText((key, params) => (params === undefined ? t(key) : t(key, params)), message),
      location: locationOf(state, message, labels),
    }));
  }, [state, report, labels, t]);
  const codes = useMemo(() => codesOf(report.messages), [report]);
  // Ein Code ohne Meldung (z. B. nach erneuter Prüfung) filtert nicht mehr.
  const filter: RuleFilter = {
    severities,
    code: code !== null && codes.includes(code) ? code : null,
    text,
  };
  const groups = groupRows(rows, filter);

  const toggle = (severity: RuleSeverity): void => {
    const next = new Set(severities);
    if (next.has(severity)) next.delete(severity);
    else next.add(severity);
    setSeverities(next);
  };

  return (
    <section
      className="rule-panel"
      data-testid="rule-check-panel"
      aria-label={t('ruleCheck.panel.title')}
    >
      <header className="rule-panel-header">
        <h2>{t('ruleCheck.panel.title')}</h2>
        {RuleSeverities.map((severity) => (
          <button
            key={severity}
            type="button"
            className={`rule-count ${severity}`}
            aria-pressed={severities.has(severity)}
            data-testid={`rule-count-${severity}`}
            data-count={report.counts[severity]}
            title={t('ruleCheck.panel.toggleSeverity')}
            onClick={() => {
              toggle(severity);
            }}
          >
            {t(`ruleCheck.panel.count.${severity}`, { count: report.counts[severity] })}
          </button>
        ))}
        {evaluation.excepted.length === 0 ? null : (
          <span className="hint" data-testid="rule-excepted-count">
            {t('ruleCheck.panel.exceptedCount', { total: evaluation.excepted.length })}
          </span>
        )}
        <select
          data-testid="rule-filter-code"
          aria-label={t('ruleCheck.panel.filterCode')}
          value={filter.code ?? ''}
          onChange={(e) => {
            setCode(e.target.value === '' ? null : (e.target.value as RuleCode));
          }}
        >
          <option value="">{t('ruleCheck.panel.allRules')}</option>
          {codes.map((c) => (
            <option key={c} value={c}>
              {t(`ruleCheck.description.${c}`)}
            </option>
          ))}
        </select>
        <input
          type="search"
          data-testid="rule-filter-text"
          aria-label={t('ruleCheck.panel.filterText')}
          placeholder={t('ruleCheck.panel.filterText')}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
        />
        {props.stale ? (
          <span className="warning" data-testid="rule-stale">
            {t('ruleCheck.panel.stale')}
          </span>
        ) : null}
        <span className="rule-panel-actions">
          <button
            type="button"
            data-testid="rule-except"
            disabled={selected === undefined || props.stale}
            title={t('ruleCheck.panel.exceptHint')}
            onClick={() => {
              if (selected !== undefined) props.onExcept(selected);
            }}
          >
            {t('ruleCheck.panel.except')}
          </button>
          <button type="button" data-testid="rule-settings-open" onClick={props.onSettings}>
            {t('ruleCheck.panel.settings')}
          </button>
          <button type="button" data-testid="rule-recheck" onClick={props.onRecheck}>
            {t('ruleCheck.panel.recheck')}
          </button>
          <button
            type="button"
            data-testid="rule-close"
            aria-label={t('ruleCheck.panel.close')}
            title={t('ruleCheck.panel.close')}
            onClick={props.onClose}
          >
            ×
          </button>
        </span>
      </header>
      <p className="hint rule-norm-notice" data-testid="rule-norm-notice">
        {t('quality.normNotice')}
      </p>
      {evaluation.incompleteRuleIds.length === 0 ? null : (
        <p className="hint error" data-testid="rule-incomplete">
          {t('ruleCheck.panel.incomplete', {
            names: evaluation.incompleteRuleIds
              .map((id) => state?.customRules.get(id)?.name ?? id)
              .join(', '),
            interpolation: { escapeValue: false },
          })}
        </p>
      )}
      <div className="rule-list" role="listbox" aria-label={t('ruleCheck.panel.title')}>
        {report.messages.length === 0 ? (
          <p className="hint" data-testid="rule-empty">
            {t(
              evaluation.excepted.length > 0 || evaluation.incompleteRuleIds.length > 0
                ? 'ruleCheck.panel.noneOpen'
                : 'ruleCheck.panel.none',
            )}
          </p>
        ) : groups.length === 0 ? (
          <p className="hint" data-testid="rule-filtered-empty">
            {t('ruleCheck.panel.filteredNone')}
          </p>
        ) : (
          groups.map((group) => (
            <div
              key={group.severity}
              className="rule-group"
              data-testid={`rule-group-${group.severity}`}
            >
              <div className={`rule-group-title ${group.severity}`}>
                {t(`ruleCheck.panel.severity.${group.severity}`)} ({group.rows.length})
              </div>
              {group.rows.map((row) => (
                <div
                  key={`${row.message.key}#${String(row.index)}`}
                  role="option"
                  tabIndex={0}
                  aria-selected={props.selectedKey === row.message.key}
                  className={
                    props.selectedKey === row.message.key ? 'rule-row selected' : 'rule-row'
                  }
                  data-testid="rule-message"
                  data-code={row.message.code}
                  data-severity={row.message.severity}
                  title={t(`ruleCheck.description.${row.message.code}`)}
                  onClick={() => {
                    props.onSelect(row.message);
                  }}
                  onFocus={() => {
                    props.onSelect(row.message);
                  }}
                  onDoubleClick={() => {
                    props.onJump(row.message);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      props.onJump(row.message);
                    }
                  }}
                >
                  <span className={`rule-severity ${row.message.severity}`} aria-hidden="true" />
                  <span className="rule-text">{row.text}</span>
                  {changed.has(row.message.key) ? (
                    <span className="warning" data-testid="rule-exception-changed">
                      {t('ruleCheck.panel.changedException')}
                    </span>
                  ) : null}
                  <span className="rule-location">{row.location}</span>
                </div>
              ))}
            </div>
          ))
        )}
        {evaluation.excepted.length === 0 ? null : (
          <div className="rule-group" data-testid="rule-group-excepted">
            <div className="rule-group-title">
              {t('ruleCheck.panel.excepted')} ({evaluation.excepted.length})
            </div>
            {evaluation.excepted.map(({ message, exceptionId }) => {
              const exception = state?.ruleExceptions.get(exceptionId);
              return (
                <div
                  key={exceptionId}
                  role="option"
                  tabIndex={0}
                  aria-selected={props.selectedKey === message.key}
                  className="rule-row"
                  data-testid="rule-excepted"
                  data-code={message.code}
                  onDoubleClick={() => {
                    props.onJump(message);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.target === e.currentTarget) {
                      e.preventDefault();
                      props.onJump(message);
                    }
                  }}
                >
                  <span className="rule-text">{messageText(translate, message)}</span>
                  <span className="hint">
                    {exception === undefined ? '' : exceptionNote(translate, exception)}
                  </span>
                  <span className="rule-location">
                    {state === null ? '' : locationOf(state, message, labels)}
                  </span>
                  <button
                    type="button"
                    data-testid="rule-exception-remove"
                    disabled={exception === undefined}
                    onClick={() => {
                      props.onRemoveException(exceptionId);
                    }}
                  >
                    {t('quality.exceptions.remove')}
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {unused.length === 0 ? null : (
          <div className="rule-group" data-testid="rule-group-unused">
            <div className="rule-group-title">
              {t('ruleCheck.panel.unused')} ({unused.length})
            </div>
            {unused.map((exception) => (
              <div key={exception.id} className="rule-row" data-testid="rule-unused">
                <span className="rule-text">
                  {t(`ruleCheck.description.${exception.code}`, {
                    defaultValue: exception.code,
                  })}
                </span>
                <span className="hint">{exceptionNote(translate, exception)}</span>
                <button
                  type="button"
                  onClick={() => {
                    props.onRemoveException(exception.id);
                  }}
                >
                  {t('quality.exceptions.remove')}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
