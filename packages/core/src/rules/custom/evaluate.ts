import type { EntityId } from '../../contracts/document';
import type { RuleCheckInput, RuleMessage } from '../../contracts/ruleCheck';
import {
  RuleConfigLimits,
  type CustomRule,
  type CustomRuleCondition,
  type PreviewCustomRule,
} from '../../contracts/ruleConfig';
import { canonicalJson } from '../../model/canonical';
import { type CheckContext, createCheckContext } from '../check/context';
import { buildRuleReport, ruleMessageKey } from '../check/runRuleCheck';
import { factsHash, withFingerprint } from '../check/fingerprint';
import { CustomRuleWork, type RuleBudget } from './budget';
import { compilePattern, foldRuleText, matchTokens, patternChars } from './matchPattern';
import { CustomRuleSubjects, type FieldMemo, type Subject } from './subjects';

/**
 * Auswertung eigener Regeln (ADR 0059): reine Vergleiche über feste Felder und Operatoren, kein Programmcode,
 * kein regulärer Ausdruck aus der Projektdatei.
 */

/** Prüfobjekt mit den je Feld gemerkten Werten. */
interface Item {
  readonly subject: Subject;
  readonly memo: Map<string, FieldMemo>;
}

function fieldOf(item: Item, field: string, propertyKey: string): FieldMemo {
  const key = propertyKey === '' ? field : `${field} ${propertyKey}`;
  let memo = item.memo.get(key);
  if (memo === undefined) {
    item.memo.set(key, (memo = { value: item.subject.value(field, propertyKey) }));
  }
  return memo;
}

/** `null` = Rechengrenze erreicht. */
type Predicate = (item: Item, budget: RuleBudget) => boolean | null;

function compileCondition(c: CustomRuleCondition): Predicate {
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
  return (item, budget) => {
    if (--budget.comparisons < 0) return null;
    const memo = fieldOf(item, c.field, c.propertyKey);
    const { value } = memo;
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
    // Jeder Textvergleich zählt die Länge des Texts, auch `contains` oder `equals`.
    budget.steps -= String(value).length + wanted.length;
    if (budget.steps < 0) return null;
    const text = (memo.folded ??= foldRuleText(String(value)));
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
        return matchTokens((memo.chars ??= patternChars(text)), tokens, budget);
      case 'notMatches': {
        const hit = matchTokens((memo.chars ??= patternChars(text)), tokens, budget);
        return hit === null ? null : !hit;
      }
      default:
        return false;
    }
  };
}

const cut = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text;

/** Setzt `{designation}` und `{<Feld>}` ein, gekürzt. Ergebnis ist reiner Text. */
function fillMessage(rule: CustomRule, item: Item): string {
  const inserted = (text: string): string => cut(text, CustomRuleWork.maxInsertedChars);
  const filled = rule.message.replace(/\{([A-Za-z]+)\}/g, (all, key: string) => {
    if (key === 'designation') return inserted(item.subject.designation());
    const propertyKey = rule.conditions.find((c) => c.field === key)?.propertyKey ?? '';
    const { value } = fieldOf(item, key, propertyKey);
    return value === null ? '' : inserted(String(value));
  });
  return cut(filled, CustomRuleWork.maxMessageChars);
}

/** Werte der Bedingungsfelder: Ändern sie sich, wird eine Ausnahme neu abgefragt. */
function fieldHashes(rule: CustomRule, item: Item): string[] {
  return rule.conditions.map((c) => {
    const memo = fieldOf(item, c.field, c.propertyKey);
    return (memo.hash ??= factsHash(JSON.stringify(memo.value)));
  });
}

interface RuleResult {
  readonly messages: RuleMessage[];
  readonly complete: boolean;
}

function evaluateRule(
  ctx: CheckContext,
  rule: CustomRule,
  budget: RuleBudget,
  pageFilter: ReadonlySet<EntityId> | null,
  subjects: (object: CustomRule['object']) => readonly Item[],
): RuleResult {
  const predicates = rule.conditions.map(compileCondition);
  const all = rule.combine === 'all';
  const messages: RuleMessage[] = [];
  if (predicates.length === 0) return { messages, complete: true };
  // Alles am Regelinhalt, was über den Befund entscheidet (Schwere steht getrennt im Fingerabdruck).
  const definition = factsHash(
    // Kanonisch: Nach dem Speichern und Öffnen stehen die Schlüssel der Bedingungen anders geordnet.
    canonicalJson([rule.object, rule.combine, rule.conditions, rule.message]),
  );
  for (const item of subjects(rule.object)) {
    const { subject } = item;
    let hit = all;
    for (const predicate of predicates) {
      const result = predicate(item, budget);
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
    budget.comparisons -= CustomRuleWork.comparisonsPerFinding;
    if (budget.comparisons < 0) return { messages, complete: false };
    const text = fillMessage(rule, item);
    messages.push({
      code: 'custom.rule',
      severity: rule.severity,
      messageKey: ruleMessageKey('custom.rule'),
      params: withFingerprint({ name: rule.name, description: text }, rule.severity, [
        definition,
        ...fieldHashes(rule, item),
      ]),
      targets: subject.targets(),
      key: ['custom.rule', rule.id, subject.id].join('|'),
      customRule: { ruleId: rule.id, name: rule.name, text },
    });
  }
  return { messages, complete: true };
}

/** Prüfobjekte je Objektart einmal je Lauf, nicht je Regel. */
function subjectCache(ctx: CheckContext) {
  const cache = new Map<CustomRule['object'], readonly Item[]>();
  return (object: CustomRule['object']): readonly Item[] => {
    let list = cache.get(object);
    if (list === undefined) {
      list = Array.from(CustomRuleSubjects[object](ctx), (subject) => ({
        subject,
        memo: new Map<string, FieldMemo>(),
      }));
      cache.set(object, list);
    }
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
  const budget: RuleBudget = {
    steps: maxPatternSteps,
    comparisons: CustomRuleWork.maxComparisons,
  };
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
    { steps: RuleConfigLimits.maxPatternSteps, comparisons: CustomRuleWork.maxComparisons },
    null,
    subjectCache(ctx),
  );
  return {
    count: messages.length,
    samples: buildRuleReport(ctx, messages).messages.slice(0, PreviewSampleCount),
  };
};
