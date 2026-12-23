import type { EcadResult } from '../../contracts/errors';
import {
  RuleCodes,
  RuleSeverities,
  type RuleCode,
  type RuleSeverity,
} from '../../contracts/ruleCheck';
import {
  DefaultRuleCheckSettings,
  RuleConfigLimits,
  RuleFileFormat,
  type CustomRule,
  type RuleCheckSettings,
  type RuleFile,
  type RuleSetting,
  type ValidateRuleFile,
} from '../../contracts/ruleConfig';
import { ecadError, err, ok } from '../../result';
import { isRecord, validateCustomRuleBody } from '../custom/validate';

/** Austauschdatei `*.ecadrules.json` (ADR 0059): Einstellungen und eigene Regeln, keine Ausnahmen. */

const invalid = (reason: string, name = ''): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason, name }, `rule file: ${reason} ${name}`.trim()));

const known: ReadonlySet<string> = new Set(RuleCodes.filter((c) => c !== 'custom.rule'));

function unknownKeys(
  record: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
  where: string,
  warnings: string[],
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) warnings.push(`unknown field ignored: ${where}${key}`);
  }
}

function parseSettings(raw: unknown, warnings: string[]): RuleCheckSettings | null {
  if (!isRecord(raw)) return null;
  unknownKeys(raw, ['rules', 'minTextHeight'], 'settings.', warnings);
  const { rules = {}, minTextHeight = DefaultRuleCheckSettings.minTextHeight } = raw;
  if (
    !isRecord(rules) ||
    typeof minTextHeight !== 'number' ||
    !Number.isInteger(minTextHeight) ||
    minTextHeight < RuleConfigLimits.minTextHeightMin ||
    minTextHeight > RuleConfigLimits.minTextHeightMax
  )
    return null;
  const out: Partial<Record<RuleCode, RuleSetting>> = {};
  for (const [code, value] of Object.entries(rules)) {
    if (!known.has(code)) {
      warnings.push(`unknown rule code ignored: ${code}`);
      continue;
    }
    if (!isRecord(value)) return null;
    unknownKeys(value, ['enabled', 'severity'], `settings.rules.${code}.`, warnings);
    const { enabled, severity } = value;
    if (enabled !== undefined && typeof enabled !== 'boolean') return null;
    if (severity !== undefined && !RuleSeverities.includes(severity as RuleSeverity)) return null;
    if (enabled === undefined && severity === undefined) continue;
    out[code as RuleCode] = {
      ...(enabled === undefined ? {} : { enabled }),
      ...(severity === undefined ? {} : { severity: severity as RuleSeverity }),
    };
  }
  return { rules: out, minTextHeight };
}

/** Contract `ValidateRuleFile`. */
export const validateRuleFile: ValidateRuleFile = (raw) => {
  if (!isRecord(raw) || raw['format'] !== RuleFileFormat.id) return invalid('ruleFileFormat');
  const formatVersion = raw['formatVersion'];
  if (formatVersion !== RuleFileFormat.version) return invalid('ruleFileVersion');
  const warnings: string[] = [];
  unknownKeys(raw, ['format', 'formatVersion', 'settings', 'customRules'], '', warnings);
  const settings = parseSettings(raw['settings'], warnings);
  if (settings === null) return invalid('ruleFileSettings');
  const list = raw['customRules'];
  if (!Array.isArray(list) || list.length > RuleConfigLimits.maxRules)
    return invalid('ruleFileRules');
  const customRules: Omit<CustomRule, 'id'>[] = [];
  const names = new Set<string>();
  for (const entry of list) {
    const rule = validateCustomRuleBody(entry);
    if (!rule.ok) return rule;
    if (names.has(rule.value.name)) return invalid('duplicateName', rule.value.name);
    names.add(rule.value.name);
    if (isRecord(entry)) {
      unknownKeys(entry, Object.keys(rule.value), `${rule.value.name}.`, warnings);
    }
    customRules.push(rule.value);
  }
  return ok({
    file: { format: RuleFileFormat.id, formatVersion, settings, customRules },
    warnings,
  });
};

/** Dateiinhalt für den Export: Regeln ohne ID, nach Name sortiert. */
export function serializeRuleFile(
  settings: RuleCheckSettings,
  customRules: readonly (CustomRule | Omit<CustomRule, 'id'>)[],
): string {
  const file: RuleFile = {
    format: RuleFileFormat.id,
    formatVersion: RuleFileFormat.version,
    settings,
    customRules: customRules
      .map((r) => ({
        name: r.name,
        enabled: r.enabled,
        severity: r.severity,
        object: r.object,
        combine: r.combine,
        conditions: r.conditions,
        message: r.message,
      }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}
