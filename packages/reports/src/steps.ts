/**
 * Berechnung in Stücken (ADR 0076): Ein Schritt-Generator gibt mit `yield` häufig die Kontrolle ab, der
 * Aufrufer entscheidet nach der verstrichenen Zeit, wann er wirklich pausiert, und bricht durch Verwerfen ab.
 * Am Stück gerechnet (`drain`) entsteht dasselbe Ergebnis.
 */
export type Steps<T> = Generator<StepHint, T, undefined>;

/**
 * `'pause'`: Als Nächstes folgt ein langer Schritt am Stück; der Aufrufer beginnt dafür besser ein neues
 * Stück, damit sich dessen Dauer nicht zu der schon verbrauchten addiert.
 */
export type StepHint = 'pause' | undefined;

export function drain<T>(steps: Steps<T>): T {
  for (;;) {
    const next = steps.next();
    if (next.done === true) return next.value;
  }
}

/** Elemente je Teilstück beim Sortieren. */
const SortRun = 1000;

/**
 * Stabiles Sortieren in Schritten (Teilstücke sortieren, dann mischen): gleiches Ergebnis wie
 * `Array.prototype.sort`.
 */
export function* sortSteps<T>(items: readonly T[], compare: (a: T, b: T) => number): Steps<T[]> {
  let runs: T[][] = [];
  for (let i = 0; i < items.length; i += SortRun) {
    yield;
    runs.push(items.slice(i, i + SortRun).sort(compare));
  }
  while (runs.length > 1) {
    const merged: T[][] = [];
    for (let r = 0; r < runs.length; r += 2) {
      const left = runs[r] ?? [];
      const right = runs[r + 1] ?? [];
      const out: T[] = [];
      let i = 0;
      let j = 0;
      while (i < left.length || j < right.length) {
        if (out.length % SortRun === 0) yield;
        const a = left[i];
        const b = right[j];
        if (a !== undefined && (b === undefined || compare(a, b) <= 0)) {
          out.push(a);
          i++;
        } else if (b !== undefined) {
          out.push(b);
          j++;
        }
      }
      merged.push(out);
    }
    runs = merged;
  }
  return runs[0] ?? [];
}
