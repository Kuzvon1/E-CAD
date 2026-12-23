/**
 * Einstellungsgruppen aus M10 (`ruleCheck`, `revisions`, `languages`): strenge Prüfung beim Schreiben,
 * ladetolerante Normalisierung je Feld beim Laden (ADR 0064).
 */
import { DefaultRevisionSettings, RevisionLabelSchemes } from '../contracts/revision';
import type { RevisionSettings } from '../contracts/revision';
import { RuleCodes, RuleSeverities } from '../contracts/ruleCheck';
import {
  DefaultRuleCheckSettings,
  QualityRuleCodes,
  RuleConfigLimits,
  type RuleCheckSettings,
  type RuleSetting,
} from '../contracts/ruleConfig';
import {
  DefaultLanguageSettings,
  TranslationLimits,
  type LanguageSettings,
} from '../contracts/translation';
import { asRec, bool, checkKeys, fail, int, isRec, oneOf } from './primitives';

export interface NormalizedGroup<T> {
  readonly value: T;
  readonly warnings: readonly string[];
}

const KnownRuleCodes: ReadonlySet<string> = new Set<string>([...RuleCodes, ...QualityRuleCodes]);
const LanguagePattern = new RegExp(TranslationLimits.languagePattern);

export function isLanguageCode(v: unknown): v is string {
  return typeof v === 'string' && LanguagePattern.test(v);
}

const isMinTextHeight = (v: unknown): v is number =>
  typeof v === 'number' &&
  Number.isSafeInteger(v) &&
  v >= RuleConfigLimits.minTextHeightMin &&
  v <= RuleConfigLimits.minTextHeightMax;

// --- Strenge Prüfung -----------------------------------------------------------------------------

export function checkRuleCheckSettings(value: unknown, field = 'ruleCheck'): void {
  const r = asRec(value, field);
  checkKeys(r, ['rules', 'minTextHeight'], field);
  const rules = asRec(r['rules'], `${field}.rules`);
  for (const [code, raw] of Object.entries(rules)) {
    const at = `${field}.rules.${code.slice(0, 100)}`;
    if (!KnownRuleCodes.has(code)) fail('unknownRuleCode', at);
    const entry = asRec(raw, at);
    const present = ['enabled', 'severity'].filter((k) => entry[k] !== undefined);
    checkKeys(entry, present, at);
    if (present.length === 0) fail('emptyRuleSetting', at);
    if (entry['enabled'] !== undefined) bool(entry['enabled'], `${at}.enabled`);
    if (entry['severity'] !== undefined) oneOf(entry['severity'], RuleSeverities, `${at}.severity`);
  }
  int(
    r['minTextHeight'],
    `${field}.minTextHeight`,
    RuleConfigLimits.minTextHeightMin,
    RuleConfigLimits.minTextHeightMax,
  );
}

export function checkRevisionSettings(value: unknown, field = 'revisions'): void {
  const r = asRec(value, field);
  checkKeys(r, ['labelScheme', 'requireCheck'], field);
  oneOf(r['labelScheme'], RevisionLabelSchemes, `${field}.labelScheme`);
  bool(r['requireCheck'], `${field}.requireCheck`);
}

export function checkLanguageSettings(value: unknown, field = 'languages'): void {
  const r = asRec(value, field);
  checkKeys(r, ['source', 'targets'], field);
  if (!isLanguageCode(r['source'])) fail('invalidLanguage', `${field}.source`);
  const targets = r['targets'];
  if (!Array.isArray(targets)) fail('notArray', `${field}.targets`);
  if (targets.length > TranslationLimits.maxTargets) fail('tooMany', `${field}.targets`);
  const seen = new Set<string>([r['source']]);
  targets.forEach((t, i) => {
    const at = `${field}.targets[${String(i)}]`;
    if (!isLanguageCode(t)) fail('invalidLanguage', at);
    if (seen.has(t)) fail('duplicateLanguage', at);
    seen.add(t);
  });
}

// --- Laden (ladetolerant) ------------------------------------------------------------------------

/** Meldet unbekannte Schlüssel einer Gruppe; sie werden beim Neuaufbau nicht übernommen. */
function unknownKeys(
  raw: Readonly<Record<string, unknown>>,
  known: readonly string[],
  path: string,
  warnings: string[],
): void {
  for (const k of Object.keys(raw)) {
    if (!known.includes(k)) warnings.push(`${path}.${k}: unknownField`);
  }
}

export function normalizeRuleCheckSettings(
  raw: unknown,
  path: string,
): NormalizedGroup<RuleCheckSettings> {
  if (!isRec(raw)) return { value: DefaultRuleCheckSettings, warnings: [`${path}: missing`] };
  const warnings: string[] = [];
  unknownKeys(raw, ['rules', 'minTextHeight'], path, warnings);
  const rules: Record<string, RuleSetting> = {};
  const rawRules = raw['rules'];
  if (!isRec(rawRules)) warnings.push(`${path}.rules: invalid`);
  else {
    for (const [code, entry] of Object.entries(rawRules)) {
      const at = `${path}.rules.${code.slice(0, 100)}`;
      if (!KnownRuleCodes.has(code)) {
        warnings.push(`${at}: unknownRuleCode`);
        continue;
      }
      if (!isRec(entry)) {
        warnings.push(`${at}: invalid`);
        continue;
      }
      unknownKeys(entry, ['enabled', 'severity'], at, warnings);
      const out: { enabled?: boolean; severity?: RuleSetting['severity'] } = {};
      const enabled = entry['enabled'];
      if (typeof enabled === 'boolean') out.enabled = enabled;
      else if (enabled !== undefined) warnings.push(`${at}.enabled: invalid`);
      const severity = RuleSeverities.find((s) => s === entry['severity']);
      if (severity !== undefined) out.severity = severity;
      else if (entry['severity'] !== undefined) warnings.push(`${at}.severity: invalid`);
      if (Object.keys(out).length === 0) warnings.push(`${at}: empty`);
      else rules[code] = out;
    }
  }
  let minTextHeight = DefaultRuleCheckSettings.minTextHeight;
  if (isMinTextHeight(raw['minTextHeight'])) minTextHeight = raw['minTextHeight'];
  else warnings.push(`${path}.minTextHeight: invalid`);
  return { value: { rules, minTextHeight }, warnings };
}

export function normalizeRevisionSettings(
  raw: unknown,
  path: string,
): NormalizedGroup<RevisionSettings> {
  if (!isRec(raw)) return { value: DefaultRevisionSettings, warnings: [`${path}: missing`] };
  const warnings: string[] = [];
  unknownKeys(raw, ['labelScheme', 'requireCheck'], path, warnings);
  let { labelScheme, requireCheck } = DefaultRevisionSettings;
  const scheme = RevisionLabelSchemes.find((s) => s === raw['labelScheme']);
  if (scheme !== undefined) labelScheme = scheme;
  else warnings.push(`${path}.labelScheme: invalid`);
  if (typeof raw['requireCheck'] === 'boolean') requireCheck = raw['requireCheck'];
  else warnings.push(`${path}.requireCheck: invalid`);
  return { value: { labelScheme, requireCheck }, warnings };
}

export function normalizeLanguageSettings(
  raw: unknown,
  path: string,
): NormalizedGroup<LanguageSettings> {
  if (!isRec(raw)) return { value: DefaultLanguageSettings, warnings: [`${path}: missing`] };
  const warnings: string[] = [];
  unknownKeys(raw, ['source', 'targets'], path, warnings);
  let source = DefaultLanguageSettings.source;
  if (isLanguageCode(raw['source'])) source = raw['source'];
  else warnings.push(`${path}.source: invalid`);
  const targets: string[] = [];
  if (!Array.isArray(raw['targets'])) warnings.push(`${path}.targets: invalid`);
  else {
    raw['targets'].forEach((t: unknown, i) => {
      if (
        isLanguageCode(t) &&
        t !== source &&
        !targets.includes(t) &&
        targets.length < TranslationLimits.maxTargets
      ) {
        targets.push(t);
      } else warnings.push(`${path}.targets[${String(i)}]: invalid`);
    });
  }
  return { value: { source, targets }, warnings };
}
