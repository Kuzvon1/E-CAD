import type { EcadResult } from '../../contracts/errors';
import { RuleSeverities, type RuleSeverity } from '../../contracts/ruleCheck';
import {
  CustomRuleFields,
  CustomRuleOperators,
  RuleConfigLimits,
  type CustomRule,
  type CustomRuleCondition,
  type CustomRuleFieldType,
  type CustomRuleObject,
  type CustomRuleOperator,
  type ValidateCustomRule,
} from '../../contracts/ruleConfig';
import { QualityModelLimits } from '../../model/qualityValidate';
import { ecadError, err, ok } from '../../result';

/** Operatoren, die keinen Wert haben. */
export const ValuelessOperators: ReadonlySet<CustomRuleOperator> = new Set<CustomRuleOperator>([
  'isEmpty',
  'isNotEmpty',
  'isTrue',
  'isFalse',
]);

const numberText = /^-?\d+(?:\.\d+)?$/;
const placeholder = /\{([A-Za-z]+)\}/g;

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Feldtyp oder `undefined`; nur eigene Schlüssel, damit `constructor` o. Ä. abgelehnt wird. */
export function customFieldType(
  object: CustomRuleObject,
  field: string,
): CustomRuleFieldType | undefined {
  const fields: Readonly<Record<string, CustomRuleFieldType>> = CustomRuleFields[object];
  return Object.hasOwn(fields, field) ? fields[field] : undefined;
}

const invalid = (reason: string, name: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason, name }, `custom rule "${name}": ${reason}`));

function condition(object: CustomRuleObject, raw: unknown): CustomRuleCondition | string {
  if (!isRecord(raw)) return 'condition';
  const { field, propertyKey = '', operator, value = '' } = raw;
  if (typeof field !== 'string') return 'field';
  const type = customFieldType(object, field);
  if (type === undefined) return 'field';
  const operators: readonly string[] = CustomRuleOperators[type];
  if (typeof operator !== 'string' || !operators.includes(operator)) return 'operator';
  const op = operator as CustomRuleOperator;
  if (typeof propertyKey !== 'string' || (field === 'property') !== (propertyKey !== ''))
    return 'propertyKey';
  if (propertyKey.length > QualityModelLimits.propertyKeyMaxLength) return 'propertyKey';
  if (typeof value !== 'string' || value.length > RuleConfigLimits.valueMaxLength) return 'value';
  if (ValuelessOperators.has(op) && value !== '') return 'value';
  if (type === 'number' && !ValuelessOperators.has(op) && !numberText.test(value)) return 'value';
  if ((op === 'matches' || op === 'notMatches') && value.length > RuleConfigLimits.patternMaxLength)
    return 'pattern';
  return { field, propertyKey, operator: op, value };
}

/** Prüft eine Regel ohne ID; unbekannte Eigenschaften der Eingabe werden nicht übernommen. */
export function validateCustomRuleBody(raw: unknown): EcadResult<Omit<CustomRule, 'id'>> {
  if (!isRecord(raw)) return invalid('rule', '');
  const { name, enabled, severity, object, combine, conditions, message } = raw;
  const label = typeof name === 'string' ? name.slice(0, RuleConfigLimits.nameMaxLength) : '';
  if (
    typeof name !== 'string' ||
    name.trim() === '' ||
    name.length > RuleConfigLimits.nameMaxLength
  )
    return invalid('name', label);
  if (typeof enabled !== 'boolean') return invalid('enabled', label);
  if (!RuleSeverities.includes(severity as RuleSeverity)) return invalid('severity', label);
  if (typeof object !== 'string' || !Object.hasOwn(CustomRuleFields, object))
    return invalid('object', label);
  const kind = object as CustomRuleObject;
  if (combine !== 'all' && combine !== 'any') return invalid('combine', label);
  if (
    !Array.isArray(conditions) ||
    conditions.length === 0 ||
    conditions.length > RuleConfigLimits.maxConditions
  )
    return invalid('conditions', label);
  const parsed: CustomRuleCondition[] = [];
  for (const raw of conditions) {
    const c = condition(kind, raw);
    if (typeof c === 'string') return invalid(c, label);
    parsed.push(c);
  }
  if (
    typeof message !== 'string' ||
    message.trim() === '' ||
    message.length > RuleConfigLimits.messageMaxLength
  )
    return invalid('message', label);
  for (const m of message.matchAll(placeholder)) {
    const key = m[1] ?? '';
    if (key !== 'designation' && customFieldType(kind, key) === undefined)
      return invalid('placeholder', label);
  }
  return ok({
    name,
    enabled,
    severity: severity as RuleSeverity,
    object: kind,
    combine,
    conditions: parsed,
    message,
  });
}

/** Contract `ValidateCustomRule`. */
export const validateCustomRule: ValidateCustomRule = (raw) => {
  if (!isRecord(raw) || typeof raw['id'] !== 'string' || raw['id'] === '') return invalid('id', '');
  const body = validateCustomRuleBody(raw);
  return body.ok ? ok({ id: raw['id'], ...body.value }) : body;
};
