import type { StepBudget } from './matchPattern';

/**
 * Rechengrenze eigener Regeln je Prüflauf (ADR 0059), gemeinsam für alle Regeln. `steps`: gelesene Zeichen
 * (jeder Vergleich zählt die Textlänge, Muster jeden Schritt). `comparisons`: ausgewertete Bedingungen und
 * Treffer, damit auch viele kurze Vergleiche begrenzt sind. Ist eine der beiden Zahlen aufgebraucht, gilt jede
 * noch offene Regel als unvollständig geprüft.
 */
export interface RuleBudget extends StepBudget {
  comparisons: number;
}

export const CustomRuleWork = {
  /** Reicht für 200 Regeln mit je drei Bedingungen auf rund 10 000 Objekten. */
  maxComparisons: 6_000_000,
  /** Ein Treffer kostet Meldung, Ziel und Sortierung. */
  comparisonsPerFinding: 100,
  /** Längster Feldwert, der in eine Meldung eingesetzt wird, und längste Meldung. */
  maxInsertedChars: 200,
  maxMessageChars: 1_000,
} as const;
