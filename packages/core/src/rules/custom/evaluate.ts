import type { EntityId } from '../../contracts/document';
import type { RuleCheckInput, RuleMessage } from '../../contracts/ruleCheck';
import {
  RuleConfigLimits,
  type CustomRule,
  type CustomRuleCondition,
  type PreviewCustomRule,
} from '../../contracts/ruleConfig';
import { type CheckContext, createCheckContext } from '../check/context';
import { buildRuleReport, ruleMessageKey } from '../check/runRuleCheck';
import { compilePattern, foldRuleText, matchTokens, type StepBudget } from './matchPattern';
import { CustomRuleSubjects, type FieldValue, type Subject } from './subjects';

/**
 * Auswertung eigener Regeln (ADR 0059): reine Vergleiche über feste Felder und Operatoren, kein Programmcode,
 * kein regulärer Ausdruck aus der Projektdatei.
 */

/** `null` = Vergleichsbudget erschöpft. */
type Predicate = (subject: Subject, budget: StepBudget) => boolean | null;

function compileCondition(c: CustomRuleCondition): Predicate {
  const read = (s: Subject): FieldValue => s.value(c.field, c.propertyKey);
  const wanted = foldRuleText(c.value);
  const number = Number(c.value);
  const tokens =
    c.operator === 'matches' || c.operator === 'notMatches' ? compilePattern(c.value) : [];
  const choices = new Set(
    wanted
      .split(';')
      .map((v) => v.trim())
      .filter((v) => v !== ''),
  );
  return (subject, budget) => {
    const value = read(subject);
    switch (c.operator) {
      case 'isEmpty':
        return value === null || value === '';
      case 'isNotEmpty':
        return value !== null && value !== '';
      case 'isTrue':
        return value === true;
      case 'isFalse':
        return value === false;
      default:
        break;
    }
    if (value === null) return false;
    if (typeof value === 'number') {
      if (c.operator === 'equals') return value === number;
      if (c.operator === 'notEquals') return value !== number;
      if (c.operator === 'greaterThan') return value > number;
      return c.operator === 'lessThan' && value < number;
    }
    const text = value === '' ? '' : foldRuleText(String(value));
    switch (c.operator) {
      case 'equals':
        return text === wanted;
      case 'notEquals':
        return text !== wanted;
      case 'contains':
        return text.includes(wanted);
      case 'notContains':
        return !text.includes(wanted);
      case 'startsWith':
        return text.startsWith(wanted);
      case 'endsWith':
        return text.endsWith(wanted);
      case 'oneOf':
        return choices.has(text);
      case 'matches':
        return matchTokens(text, tokens, budget);
      case 'notMatches': {
        const hit = matchTokens(text, tokens, budget);
        return hit === null ? null : !hit;
      }
      default:
        return false;
    }
  };
}

/** Setzt `{designation}` und `{<Feld>}` ein. Ergebnis ist reiner Text. */
function fillMessage(rule: CustomRule, subject: Subject): string {
  return rule.message.replace(/\{([A-Za-z]+)\}/g, (all, key: string) => {
    if (key === 'designation') return subject.designation();
    const propertyKey = rule.conditions.find((c) => c.field === key)?.propertyKey ?? '';
    const value = subject.value(key, propertyKey);
    return value === null ? '' : String(value);
  });
}

interface RuleResult {
  readonly messages: RuleMessage[];
  readonly complete: boolean;
}

function evaluateRule(
  ctx: CheckContext,
  rule: CustomRule,
  budget: StepBudget,
  pageFilter: ReadonlySet<EntityId> | null,
  subjects: (object: CustomRule['object']) => readonly Subject[],
): RuleResult {
  const predicates = rule.conditions.map(compileCondition);
  const all = rule.combine === 'all';
  const messages: RuleMessage[] = [];
  if (predicates.length === 0) return { messages, complete: true };
  for (const subject of subjects(rule.object)) {
    let hit = all;
    for (const predicate of predicates) {
      const result = predicate(subject, budget);
      if (result === null) return { messages, complete: false };
      hit = result;
      if (result !== all) break;
    }
    if (!hit) continue;
    if (pageFilter !== null && subject.pageIds !== undefined) {
      if (!subject.pageIds().some((p) => pageFilter.has(p))) continue;
    }
    if (messages.length >= RuleConfigLimits.maxFindingsPerRule)
      return { messages, complete: false };
    const text = fillMessage(rule, subject);
    messages.push({
      code: 'custom.rule',
      severity: rule.severity,
      messageKey: ruleMessageKey('custom.rule'),
      params: { name: rule.name, description: text },
      targets: subject.targets(),
      key: ['custom.rule', rule.id, subject.id].join('|'),
      customRule: { ruleId: rule.id, name: rule.name, text },
    });
  }
  return { messages, complete: true };
}

/** Prüfobjekte je Objektart einmal je Lauf, nicht je Regel. */
function subjectCache(ctx: CheckContext) {
  const cache = new Map<CustomRule['object'], readonly Subject[]>();
  return (object: CustomRule['object']): readonly Subject[] => {
    let list = cache.get(object);
    if (list === undefined) cache.set(object, (list = [...CustomRuleSubjects[object](ctx)]));
    return list;
  };
}

export interface CustomRulesResult {
  /** Unsortiert. */
  readonly messages: readonly RuleMessage[];
  readonly incompleteRuleIds: readonly EntityId[];
}

/**
 * Wertet alle eingeschalteten Regeln aus. Regeln über `maxRules` hinaus, mit zu vielen Treffern oder nach
 * Erschöpfen des gemeinsamen Vergleichsbudgets gelten als unvollständig geprüft, nie als bestanden.
 */
export function evaluateCustomRules(
  ctx: CheckContext,
  rules: readonly CustomRule[],
  pageIds: readonly EntityId[] | undefined,
  maxPatternSteps: number = RuleConfigLimits.maxPatternSteps,
): CustomRulesResult {
  const budget: StepBudget = { steps: maxPatternSteps };
  const filter = pageIds === undefined ? null : new Set(pageIds);
  const messages: RuleMessage[] = [];
  const incompleteRuleIds: EntityId[] = [];
  const subjects = subjectCache(ctx);
  const ordered = [...rules].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  ordered.forEach((rule, index) => {
    if (!rule.enabled) return;
    if (index >= RuleConfigLimits.maxRules) {
      incompleteRuleIds.push(rule.id);
      return;
    }
    const result = evaluateRule(ctx, rule, budget, filter, subjects);
    for (const m of result.messages) messages.push(m);
    if (!result.complete) incompleteRuleIds.push(rule.id);
  });
  return { messages, incompleteRuleIds };
}

/** Anzahl der Beispiele der Vorschau. */
export const PreviewSampleCount = 10;

/**
 * Contract `PreviewCustomRule`; die Regel wird auch ausgeschaltet ausgewertet. `count` ist auf
 * `maxFindingsPerRule` begrenzt.
 */
export const previewCustomRule: PreviewCustomRule = (state, input: RuleCheckInput, rule) => {
  const ctx = createCheckContext({ ...input, state }, undefined);
  const { messages } = evaluateRule(
    ctx,
    rule,
    { steps: RuleConfigLimits.maxPatternSteps },
    null,
    subjectCache(ctx),
  );
  return {
    count: messages.length,
    samples: buildRuleReport(ctx, messages).messages.slice(0, PreviewSampleCount),
  };
};
