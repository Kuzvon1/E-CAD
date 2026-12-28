/**
 * Berechnung in Stücken (ADR 0076): Ein Schritt-Generator gibt mit `yield` häufig die Kontrolle ab, der
 * Aufrufer entscheidet nach der verstrichenen Zeit, wann er wirklich pausiert, und bricht durch Verwerfen ab.
 * Am Stück gerechnet (`drain`) entsteht dasselbe Ergebnis.
 */
export type Steps<T> = Generator<undefined, T, undefined>;

export function drain<T>(steps: Steps<T>): T {
  for (;;) {
    const next = steps.next();
    if (next.done === true) return next.value;
  }
}
