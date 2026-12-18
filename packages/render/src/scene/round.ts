/** Rundet auf die nächste Ganzzahl (ADR 0007/0008), nie `-0`. */
export function r(value: number): number {
  return Math.round(value) + 0;
}

/** Rundet auf 4 Nachkommastellen (nur für Stauchungsfaktoren). */
export function r4(value: number): number {
  return Math.round(value * 10_000) / 10_000 + 0;
}
