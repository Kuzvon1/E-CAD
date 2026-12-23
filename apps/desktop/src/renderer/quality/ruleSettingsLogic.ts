import { RuleDefinitions, validateCustomRule } from '@ecad/core';
import {
  CustomRuleFields,
  CustomRuleOperators,
  FunctionKinds,
  PageFormats,
  PageKinds,
  PlcSignalTypes,
  PotentialTypes,
  RuleCodes,
  RuleConfigLimits,
  RuleFileFormat,
  type CustomRule,
  type CustomRuleCondition,
  type CustomRuleFieldType,
  type CustomRuleObject,
  type CustomRuleOperator,
  type RuleCheckSettings,
  type RuleCode,
  type RuleFile,
  type RuleSetting,
  type RuleSeverity,
} from '@ecad/core/contracts';

/** Fenster „Regelprüfung einrichten“: reine Hilfsfunktionen ohne React. */

/** Alle einstellbaren Regeln; eigene Regeln werden einzeln geschaltet. */
export const ConfigurableRuleCodes: readonly RuleCode[] = RuleCodes.filter(
  (c) => c !== 'custom.rule',
);

export interface EffectiveRuleSetting {
  readonly enabled: boolean;
  readonly severity: RuleSeverity;
  /** Weicht vom Standard ab. */
  readonly changed: boolean;
}

export function effectiveSetting(
  settings: RuleCheckSettings,
  code: RuleCode,
): EffectiveRuleSetting {
  const own = settings.rules[code];
  const definition = RuleDefinitions[code];
  return {
    enabled: own?.enabled ?? definition.enabledByDefault,
    severity: own?.severity ?? definition.defaultSeverity,
    changed: own !== undefined,
  };
}

/** Neue Einstellungen einer Regel; gespeichert wird nur die Abweichung vom Standard. */
export function withRuleSetting(
  settings: RuleCheckSettings,
  code: RuleCode,
  patch: RuleSetting | null,
): RuleCheckSettings {
  const { [code]: previous, ...others } = settings.rules;
  const rules: Partial<Record<RuleCode, RuleSetting>> = others;
  const definition = RuleDefinitions[code];
  const next: RuleSetting = patch === null ? {} : { ...previous, ...patch };
  const entry: RuleSetting = {
    ...(next.enabled === undefined || next.enabled === definition.enabledByDefault
      ? {}
      : { enabled: next.enabled }),
    ...(next.severity === undefined || next.severity === definition.defaultSeverity
      ? {}
      : { severity: next.severity }),
  };
  if (Object.keys(entry).length > 0) rules[code] = entry;
  return { ...settings, rules };
}

/** „2,5“ oder „2.5“ in mm → 1/100 mm; `null` außerhalb der Grenzen. */
export function parseTextHeight(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const value = Math.round(Number(normalized) * 100);
  return value >= RuleConfigLimits.minTextHeightMin && value <= RuleConfigLimits.minTextHeightMax
    ? value
    : null;
}

export const formatDecimal = (value: number | string, separator: string): string =>
  String(value).replace('.', separator);

export function ruleFileOf(settings: RuleCheckSettings, rules: Iterable<CustomRule>): RuleFile {
  return {
    format: RuleFileFormat.id,
    formatVersion: RuleFileFormat.version,
    settings,
    customRules: [...rules]
      .map(({ name, enabled, severity, object, combine, conditions, message }) => ({
        name,
        enabled,
        severity,
        object,
        combine,
        conditions,
        message,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// --- Formular für eigene Regeln ------------------------------------------------------------

export type RuleDraft = Omit<CustomRule, 'id'>;

export function fieldType(object: CustomRuleObject, field: string): CustomRuleFieldType {
  const fields: Readonly<Record<string, CustomRuleFieldType>> = CustomRuleFields[object];
  return fields[field] ?? 'text';
}

export interface FixedValues {
  readonly values: readonly string[];
  /** i18n-Präfix der Anzeige; `null` = der Wert selbst (Blattformate). */
  readonly labelPrefix: string | null;
}

/** Felder, deren Werte das Programm vorgibt; gespeichert wird der interne Wert. */
export function fixedValues(object: CustomRuleObject, field: string): FixedValues | null {
  if (object === 'page' && field === 'kind') {
    return { values: PageKinds, labelPrefix: 'pageKinds' };
  }
  if (object === 'page' && field === 'format') {
    return { values: Object.keys(PageFormats), labelPrefix: null };
  }
  if ((object === 'potential' && field === 'type') || field === 'potentialType') {
    return { values: PotentialTypes, labelPrefix: 'potentials.type' };
  }
  if (field === 'signalType') {
    return { values: PlcSignalTypes, labelPrefix: 'inspector.option.plcSignalType' };
  }
  if (field === 'functionKind') return { values: FunctionKinds, labelPrefix: 'functions' };
  return null;
}

const FixedValueOperators: readonly CustomRuleOperator[] = [
  'equals',
  'notEquals',
  'oneOf',
  'isEmpty',
  'isNotEmpty',
];

export const operatorsOf = (
  object: CustomRuleObject,
  field: string,
): readonly CustomRuleOperator[] => CustomRuleOperators[fieldType(object, field)];

/**
 * Vergleiche, die das Formular anbietet: bei festen Werten nur die, die eine Auswahl erlauben. Der Vergleich
 * einer vorhandenen Regel (z. B. importiert) bleibt wählbar.
 */
export function offeredOperators(
  object: CustomRuleObject,
  field: string,
  current: CustomRuleOperator,
): readonly CustomRuleOperator[] {
  const all = operatorsOf(object, field);
  if (fixedValues(object, field) === null) return all;
  return all.filter((o) => FixedValueOperators.includes(o) || o === current);
}

export const needsValue = (operator: CustomRuleOperator): boolean =>
  !['isEmpty', 'isNotEmpty', 'isTrue', 'isFalse'].includes(operator);

export function newCondition(object: CustomRuleObject, field?: string): CustomRuleCondition {
  const name = field ?? Object.keys(CustomRuleFields[object])[0] ?? '';
  const operator = operatorsOf(object, name)[0] ?? 'equals';
  return {
    field: name,
    propertyKey: '',
    operator,
    // Eine Auswahl zeigt immer einen Wert; er soll auch gespeichert werden.
    value: needsValue(operator) ? (fixedValues(object, name)?.values[0] ?? '') : '',
  };
}

export function newDraft(object: CustomRuleObject = 'device'): RuleDraft {
  return {
    name: '',
    enabled: true,
    severity: 'warning',
    object,
    combine: 'all',
    conditions: [newCondition(object)],
    message: '',
  };
}

/** Passt eine Bedingung nach Feld- oder Operatorwechsel an (Eigenschaftsname und Wert nur, wo nötig). */
export function normalizeCondition(
  object: CustomRuleObject,
  condition: CustomRuleCondition,
): CustomRuleCondition {
  const operators = operatorsOf(object, condition.field);
  const operator = operators.includes(condition.operator)
    ? condition.operator
    : (operators[0] ?? 'equals');
  return {
    field: condition.field,
    propertyKey: condition.field === 'property' ? condition.propertyKey : '',
    operator,
    value: needsValue(operator) ? condition.value : '',
  };
}

/** Geprüfte Regel oder der Grund (`quality.ruleForm.errors.<reason>`). Zahlen dürfen ein Komma haben. */
export function checkDraft(
  draft: RuleDraft,
): { readonly rule: CustomRule } | { readonly reason: string } {
  const conditions = draft.conditions.map((c) =>
    fieldType(draft.object, c.field) === 'number'
      ? { ...c, value: c.value.trim().replace(',', '.') }
      : c,
  );
  const result = validateCustomRule({ id: 'draft', ...draft, conditions });
  if (result.ok) return { rule: result.value };
  const reason = result.error.params?.['reason'];
  return { reason: typeof reason === 'string' ? reason : 'rule' };
}
