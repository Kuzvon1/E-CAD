import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  RuleSeverities,
  type DocumentState,
  type RuleCheckReport,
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

export interface RuleCheckPanelProps {
  readonly state: DocumentState | null;
  readonly report: RuleCheckReport;
  /** Das Projekt wurde seit der Prüfung geändert. */
  readonly stale: boolean;
  /** Schlüssel der gewählten Meldung. */
  readonly selectedKey: string | null;
  /** Vorgabe für den Code-Filter (z. B. aus der Statusleiste „Offene Enden“); Wechsel setzt den Filter. */
  readonly codeFilter: { readonly code: RuleCode | null; readonly signal: number };
  readonly onSelect: (message: RuleMessage) => void;
  readonly onJump: (message: RuleMessage) => void;
  readonly onRecheck: () => void;
  readonly onClose: () => void;
}

/** Meldungsfenster der Regelprüfung: Zähler, Filter, Gruppen nach Schwere, Sprung per Doppelklick/Enter. */
export function RuleCheckPanel(props: RuleCheckPanelProps) {
  const { t } = useTranslation();
  const { state, report } = props;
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

  const rows = useMemo<RuleRow[]>(() => {
    if (state === null) return [];
    const labels = pageLabelMap(state);
    return report.messages.map((message, index) => ({
      index,
      message,
      text: messageText((key, params) => (params === undefined ? t(key) : t(key, params)), message),
      location: locationOf(state, message, labels),
    }));
  }, [state, report, t]);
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
      <div className="rule-list" role="listbox" aria-label={t('ruleCheck.panel.title')}>
        {report.messages.length === 0 ? (
          <p className="hint" data-testid="rule-empty">
            {t('ruleCheck.panel.none')}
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
                  <span className="rule-location">{row.location}</span>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
