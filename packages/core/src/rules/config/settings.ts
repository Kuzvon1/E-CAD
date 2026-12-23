import type { RuleCheckOptions, RuleCode, RuleSeverity } from '../../contracts/ruleCheck';
import type { RuleCheckOptionsFromSettings } from '../../contracts/ruleConfig';

/** Contract `RuleCheckOptionsFromSettings`. `custom.rule` wird je eigener Regel geschaltet. */
export const ruleCheckOptionsFromSettings: RuleCheckOptionsFromSettings = (settings) => {
  const enabled: Partial<Record<RuleCode, boolean>> = {};
  const severity: Partial<Record<RuleCode, RuleSeverity>> = {};
  for (const [code, setting] of Object.entries(settings.rules) as [
    RuleCode,
    (typeof settings.rules)[RuleCode],
  ][]) {
    if (code === 'custom.rule' || setting === undefined) continue;
    if (setting.enabled !== undefined) enabled[code] = setting.enabled;
    if (setting.severity !== undefined) severity[code] = setting.severity;
  }
  return { enabled, severity };
};

/** Einstellungen als Grundlage, ausdrückliche Angaben des Aufrufers haben Vorrang. */
export function mergeRuleCheckOptions(
  base: RuleCheckOptions,
  override: RuleCheckOptions,
): RuleCheckOptions {
  return {
    ...override,
    enabled: { ...base.enabled, ...override.enabled },
    severity: { ...base.severity, ...override.severity },
  };
}
