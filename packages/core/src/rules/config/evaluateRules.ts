import type { RuleCheckOptions } from '../../contracts/ruleCheck';
import type { EvaluateRules, RuleException } from '../../contracts/ruleConfig';
import { createCheckContext } from '../check/context';
import { buildRuleReport, collectRuleMessages, countSeverities } from '../check/runRuleCheck';
import { evaluateCustomRules } from '../custom/evaluate';
import { RuleDefinitions } from '../ruleDefinitions';
import { applyRuleExceptions } from './exceptions';
import { mergeRuleCheckOptions, ruleCheckOptionsFromSettings } from './settings';

/**
 * Contract `EvaluateRules` (ADR 0058): Einstellungen → Optionen → Regelprüfung → eigene Regeln → Ausnahmen,
 * alles aus dem Zustand.
 */
export const evaluateRules: EvaluateRules = (input, options: RuleCheckOptions = {}) => {
  const { state } = input;
  const merged = mergeRuleCheckOptions(
    ruleCheckOptionsFromSettings(state.settings.ruleCheck),
    options,
  );
  const ctx = createCheckContext(input, merged.pageIds);
  const messages = collectRuleMessages(ctx, merged);
  const customEnabled = merged.enabled?.['custom.rule'] ?? true;
  const custom = evaluateCustomRules(
    ctx,
    customEnabled ? [...state.customRules.values()] : [],
    merged.pageIds,
  );
  for (const m of custom.messages) messages.push(m);

  const incomplete = new Set(custom.incompleteRuleIds);
  const report = buildRuleReport(ctx, messages);
  /** Sagt ein fehlender Befund etwas über die Ausnahme? */
  const checkable = (e: RuleException): boolean => {
    if (e.code === 'custom.rule') {
      const rule = state.customRules.get(e.key.split('|')[1] ?? '');
      return rule === undefined || (customEnabled && rule.enabled && !incomplete.has(rule.id));
    }
    // Ein unbekannter Code (fremde oder neuere Datei) kann nie melden.
    if (!Object.hasOwn(RuleDefinitions, e.code)) return true;
    return merged.enabled?.[e.code] ?? RuleDefinitions[e.code].enabledByDefault;
  };
  const applied = applyRuleExceptions(
    report.messages,
    [...state.ruleExceptions.values()],
    checkable,
  );
  return {
    report: { messages: applied.open, counts: countSeverities(applied.open) },
    excepted: applied.excepted,
    changedExceptionIds: applied.changedExceptionIds,
    unusedExceptionIds: applied.unusedExceptionIds,
    incompleteRuleIds: custom.incompleteRuleIds,
  };
};
