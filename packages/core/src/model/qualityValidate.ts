/**
 * Prüfung der Entitäten aus M10 (Form und Grenzen, je Entität). Eindeutigkeit und Zustandsregeln stehen in
 * qualityReferences.ts.
 */
import { RevisionLimits, RevisionPageChanges, RevisionStatuses } from '../contracts/revision';
import { RuleSeverities } from '../contracts/ruleCheck';
import {
  CustomRuleFields,
  CustomRuleOperators,
  RuleConfigLimits,
  type CustomRuleFieldType,
  type CustomRuleObject,
} from '../contracts/ruleConfig';
import { TranslatableTextKinds, TranslationLimits } from '../contracts/translation';
import { PageLimits } from '../contracts/document';
import { asRec, bool, checkKeys, fail, id, int, oneOf, str, type Rec } from './primitives';
import { isLanguageCode } from './qualitySettings';

/** Grenzen, die die Contracts nicht nennen (Schutz vor feindlichen Dateien, großzügig bemessen). */
export const QualityModelLimits = {
  exceptionKeyMaxLength: 10_000,
  exceptionParamsMaxLength: 100_000,
  ruleCodeMaxLength: 100,
  propertyKeyMaxLength: 100,
  maxRevisionPages: 100_000,
  pageDesignationMaxLength: 1_000,
  maxTextLanguages: 100,
} as const;

const RuleCodePattern = /^[a-zA-Z]+\.[a-zA-Z]+$/;
const NumberPattern = /^-?\d+(\.\d+)?$/;
const DatePattern = new RegExp(RevisionLimits.datePattern);
const LabelPattern = new RegExp(RevisionLimits.labelPattern);
const ChecksumPattern = new RegExp(RevisionLimits.checksumPattern);
const ValuelessOperators: ReadonlySet<string> = new Set([
  'isEmpty',
  'isNotEmpty',
  'isTrue',
  'isFalse',
]);
const CustomRuleObjects = Object.keys(CustomRuleFields) as CustomRuleObject[];
const TranslationScopes = ['all', ...TranslatableTextKinds] as const;

function named(v: unknown, field: string, max: number): string {
  const s = str(v, field, max, 1);
  if (s.trim() === '') fail('tooShort', field);
  return s;
}

/** `JJJJ-MM-TT`; '' nur, wenn `optional`. */
function date(v: unknown, field: string, optional: boolean): void {
  const s = str(v, field, 10);
  if (s === '' && optional) return;
  if (!DatePattern.test(s)) fail('invalidDate', field);
}

export function isStateChecksum(v: unknown): v is string {
  return typeof v === 'string' && ChecksumPattern.test(v);
}

function checkCondition(value: unknown, object: CustomRuleObject, field: string): void {
  const r = asRec(value, field);
  checkKeys(r, ['field', 'propertyKey', 'operator', 'value'], field);
  const fields: Readonly<Record<string, CustomRuleFieldType>> = CustomRuleFields[object];
  const name = str(r['field'], `${field}.field`, 100, 1);
  const type = Object.hasOwn(fields, name) ? fields[name] : undefined;
  if (type === undefined) fail('unknownRuleField', `${field}.field`);
  const key = str(
    r['propertyKey'],
    `${field}.propertyKey`,
    QualityModelLimits.propertyKeyMaxLength,
  );
  if ((name === 'property') !== (key !== '')) fail('invalidPropertyKey', `${field}.propertyKey`);
  const operators: readonly string[] = CustomRuleOperators[type];
  const operator = oneOf(r['operator'], operators, `${field}.operator`);
  const max =
    operator === 'matches' || operator === 'notMatches'
      ? RuleConfigLimits.patternMaxLength
      : RuleConfigLimits.valueMaxLength;
  const text = str(r['value'], `${field}.value`, max);
  if (ValuelessOperators.has(operator)) {
    if (text !== '') fail('unexpectedValue', `${field}.value`);
  } else if (type === 'number' && !NumberPattern.test(text)) {
    fail('invalidNumber', `${field}.value`);
  }
}

export function checkCustomRule(value: unknown, field = 'customRule'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    ['id', 'name', 'enabled', 'severity', 'object', 'combine', 'conditions', 'message'],
    field,
  );
  id(r['id'], `${field}.id`);
  named(r['name'], `${field}.name`, RuleConfigLimits.nameMaxLength);
  bool(r['enabled'], `${field}.enabled`);
  oneOf(r['severity'], RuleSeverities, `${field}.severity`);
  const object = oneOf(r['object'], CustomRuleObjects, `${field}.object`);
  oneOf(r['combine'], ['all', 'any'] as const, `${field}.combine`);
  const conditions = r['conditions'];
  if (!Array.isArray(conditions)) fail('notArray', `${field}.conditions`);
  if (conditions.length < 1) fail('tooShort', `${field}.conditions`);
  if (conditions.length > RuleConfigLimits.maxConditions) fail('tooMany', `${field}.conditions`);
  conditions.forEach((c, i) => {
    checkCondition(c, object, `${field}.conditions[${String(i)}]`);
  });
  named(r['message'], `${field}.message`, RuleConfigLimits.messageMaxLength);
}

export function checkRuleException(value: unknown, field = 'ruleException'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'key', 'code', 'params', 'reason', 'author', 'createdOn'], field);
  id(r['id'], `${field}.id`);
  str(r['key'], `${field}.key`, QualityModelLimits.exceptionKeyMaxLength, 1);
  // Nur die Form: Ein unbekannter Code macht die Ausnahme unbenutzt, aber nie die Datei unlesbar.
  const code = str(r['code'], `${field}.code`, QualityModelLimits.ruleCodeMaxLength, 1);
  if (!RuleCodePattern.test(code)) fail('invalidCode', `${field}.code`);
  str(r['params'], `${field}.params`, QualityModelLimits.exceptionParamsMaxLength);
  named(r['reason'], `${field}.reason`, RuleConfigLimits.reasonMaxLength);
  str(r['author'], `${field}.author`, RuleConfigLimits.authorMaxLength);
  date(r['createdOn'], `${field}.createdOn`, false);
}

function checkRevisionPage(value: unknown, field: string): Rec {
  const r = asRec(value, field);
  checkKeys(r, ['pageId', 'designation', 'title', 'change', 'note'], field);
  id(r['pageId'], `${field}.pageId`);
  str(r['designation'], `${field}.designation`, QualityModelLimits.pageDesignationMaxLength);
  str(r['title'], `${field}.title`, PageLimits.titleMaxLength);
  oneOf(r['change'], RevisionPageChanges, `${field}.change`);
  str(r['note'], `${field}.note`, RevisionLimits.noteMaxLength);
  return r;
}

export function checkRevision(value: unknown, field = 'revision'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'id',
      'label',
      'sortIndex',
      'status',
      'description',
      'createdBy',
      'createdOn',
      'checkedBy',
      'checkedOn',
      'releasedBy',
      'releasedOn',
      'pages',
      'stateChecksum',
    ],
    field,
  );
  id(r['id'], `${field}.id`);
  const label = str(r['label'], `${field}.label`, 8, 1);
  if (!LabelPattern.test(label)) fail('invalidLabel', `${field}.label`);
  int(r['sortIndex'], `${field}.sortIndex`, 0, Number.MAX_SAFE_INTEGER);
  const status = oneOf(r['status'], RevisionStatuses, `${field}.status`);
  str(r['description'], `${field}.description`, RevisionLimits.descriptionMaxLength);
  for (const key of ['createdBy', 'checkedBy', 'releasedBy'] as const) {
    str(r[key], `${field}.${key}`, RevisionLimits.nameMaxLength);
  }
  for (const key of ['createdOn', 'checkedOn', 'releasedOn'] as const) {
    date(r[key], `${field}.${key}`, true);
  }
  const pages = r['pages'];
  if (!Array.isArray(pages)) fail('notArray', `${field}.pages`);
  if (pages.length > QualityModelLimits.maxRevisionPages) fail('tooMany', `${field}.pages`);
  const seen = new Set<unknown>();
  pages.forEach((p, i) => {
    const page = checkRevisionPage(p, `${field}.pages[${String(i)}]`);
    if (seen.has(page['pageId'])) fail('duplicatePage', `${field}.pages`);
    seen.add(page['pageId']);
  });
  const checksum = r['stateChecksum'];
  if (checksum !== null && !isStateChecksum(checksum)) {
    fail('invalidChecksum', `${field}.stateChecksum`);
  }
  // Freigegeben ⇔ Prüfsumme des Stands.
  if ((status === 'released') !== (checksum !== null)) {
    fail('checksumStatusMismatch', `${field}.stateChecksum`);
  }
}

export function checkTranslation(value: unknown, field = 'translation'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'scope', 'source', 'texts'], field);
  id(r['id'], `${field}.id`);
  oneOf(r['scope'], TranslationScopes, `${field}.scope`);
  str(r['source'], `${field}.source`, TranslationLimits.textMaxLength, 1);
  const texts = Object.entries(asRec(r['texts'], `${field}.texts`));
  if (texts.length < 1) fail('tooShort', `${field}.texts`);
  if (texts.length > QualityModelLimits.maxTextLanguages) fail('tooMany', `${field}.texts`);
  for (const [language, text] of texts) {
    if (!isLanguageCode(language)) fail('invalidLanguage', `${field}.texts`);
    str(text, `${field}.texts.${language}`, TranslationLimits.textMaxLength, 1);
  }
}
