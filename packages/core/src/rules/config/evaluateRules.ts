import type { RuleCheckInput, RuleCheckOptions } from '../../contracts/ruleCheck';
import type {
  CustomRule,
  RuleCheckEvaluation,
  RuleCheckSettings,
  RuleException,
} from '../../contracts/ruleConfig';
import { createCheckContext } from '../check/context';
import { buildRuleReport, collectRuleMessages, countSeverities } from '../check/runRuleCheck';
import { evaluateCustomRules } from '../custom/evaluate';
import { RuleDefinitions } from '../ruleDefinitions';
import { applyRuleExceptions } from './exceptions';
import { mergeRuleCheckOptions, ruleCheckOptionsFromSettings } from './settings';

/** Projektdaten der Regelprüfung. M10: T2b – `evaluateRules` liest sie aus dem Zustand. */
export interface RuleCheckConfig {
  readonly settings: RuleCheckSettings;
  readonly customRules: readonly CustomRule[];
  readonly exceptions: readonly RuleException[];
}

/** Einstellungen → Optionen → Regelprüfung → eigene Regeln → Ausnahmen. */
export function evaluateRulesWith(
  input: RuleCheckInput,
  config: RuleCheckConfig,
  options: RuleCheckOptions = {},
): RuleCheckEvaluation {
  const merged = mergeRuleCheckOptions(ruleCheckOptionsFromSettings(config.settings), options);
  const ctx = createCheckContext(input, merged.pageIds, config.settings.minTextHeight);
  const messages = collectRuleMessages(ctx, merged);
  const customEnabled = merged.enabled?.['custom.rule'] ?? true;
  const custom = evaluateCustomRules(ctx, customEnabled ? config.customRules : [], merged.pageIds);
  for (const m of custom.messages) messages.push(m);

  const incomplete = new Set(custom.incompleteRuleIds);
  const report = buildRuleReport(ctx, messages);
  const applied = applyRuleExceptions(report.messages, config.exceptions, (e) => {
    if (e.code !== 'custom.rule') {
      return merged.enabled?.[e.code] ?? RuleDefinitions[e.code].enabledByDefault;
    }
    const ruleId = e.key.split('|')[1];
    const rule = config.customRules.find((r) => r.id === ruleId);
    return rule === undefined || (customEnabled && rule.enabled && !incomplete.has(rule.id));
  });
  return {
    report: { messages: applied.open, counts: countSeverities(applied.open) },
    excepted: applied.excepted,
    changedExceptionIds: applied.changedExceptionIds,
    unusedExceptionIds: applied.unusedExceptionIds,
    incompleteRuleIds: custom.incompleteRuleIds,
  };
}
