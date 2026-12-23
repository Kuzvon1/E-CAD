import type { CheckContext, Finding } from './context';

/**
 * `custom.rule` (M10): Eigene Regeln wertet `evaluateRules` aus (rules/custom/), weil sie nicht Teil des
 * Prüfkontexts sind. `runRuleCheck` allein meldet hier nichts.
 */
export function checkCustomRulePlaceholder(_ctx: CheckContext): Finding[] {
  return [];
}
