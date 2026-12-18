import type { Coord } from '../contracts/geometry';
import type { FontKey } from '../contracts/document';
import type { TextMetricsProvider } from '../contracts/query';

/** Konstanten der Näherungs-Textmaße (ADR 0007/0009, docs/plans/M1.md T1a). */
export const ApproxTextMetrics = {
  /** Zeichenbreite als Bruchteil der Schrifthöhe: 3/5 = 0,6. */
  charWidthNumerator: 3,
  charWidthDenominator: 5,
  /** Zeilenabstand (Grundlinie zu Grundlinie) als Faktor der Schrifthöhe. */
  lineSpacing: 1.5,
} as const;

/**
 * Deterministische Näherung: jede Zeichen (Unicode-Codepoint) ist 0,6 × Schrifthöhe breit,
 * Zeilenabstand 1,5. Rechnet mit ganzzahliger Arithmetik, damit das Ergebnis bitgenau ist.
 */
export const approximateTextMetrics: TextMetricsProvider = {
  measureLine(text: string, height: Coord, _font: FontKey): number {
    let count = 0;
    for (const _ of text) count++;
    return (
      (count * ApproxTextMetrics.charWidthNumerator * height) /
      ApproxTextMetrics.charWidthDenominator
    );
  },
  lineSpacing: ApproxTextMetrics.lineSpacing,
};
