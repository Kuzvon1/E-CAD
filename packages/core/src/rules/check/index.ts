// Regelprüfung (ADR 0022): `runRuleCheck` und eine Funktion je Regel. Besitz: standards-expert.
export {
  runRuleCheck,
  RuleCheckFunctions,
  ruleMessageKey,
  ruleDescriptionKey,
  ruleMessageKeyOf,
} from './runRuleCheck';
export type { CheckContext, Finding, RuleCheckFunction } from './context';
export { isProtectiveBonding } from './netShortCircuit';
export { voltageRange } from './normMixedVoltageInCable';
