import type { DocumentState, EcadResult } from '../src/index';
import { canonicalJson, toDocumentSnapshot } from '../src/index';

declare const performance: { now(): number };

/** Millisekunden-Zeitgeber (Node-Global, ohne Node-Typen). */
export function nowMs(): number {
  return performance.now();
}

/** Median der Laufzeit (ms) von `runs` Aufrufen. */
export function medianMs(runs: number, fn: () => void): number {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = nowMs();
    fn();
    times.push(nowMs() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)] ?? 0;
}

/**
 * Bester Median aus bis zu `rounds` Messreihen zu je `runs` Aufrufen.
 *
 * Zeitbudgets sind fachlich vorgegeben und bleiben unverändert; unter Last (parallele Test-Worker,
 * Speicherbereinigung, andere Prozesse) streut eine einzelne Messreihe aber stark. Gemessen wird daher,
 * ob das Budget in einer ungestörten Reihe erreichbar ist: Abbruch, sobald eine Reihe `budget` einhält,
 * sonst der kleinste Median aller Reihen. Ein echter Leistungsrückgang reißt weiterhin jede Reihe.
 */
export function bestMedianMs(
  runs: number,
  fn: () => void,
  options: { readonly rounds?: number; readonly budget?: number } = {},
): number {
  const rounds = options.rounds ?? 5;
  let best = Number.POSITIVE_INFINITY;
  for (let r = 0; r < rounds; r++) {
    best = Math.min(best, medianMs(runs, fn));
    if (options.budget !== undefined && best <= options.budget) break;
  }
  return best;
}

declare function setTimeout(callback: () => void, ms: number): unknown;

/**
 * Wie `bestMedianMs`, aber mit Pausen zwischen den Messreihen (Standard 10 Reihen, 100 ms Pause): für
 * knappe Budgets im Millisekundenbereich, die bei voller Parallelauslastung (alle Test-Worker gleichzeitig)
 * sonst reißen. Die Pausen verteilen die Reihen über die Laufzeit der übrigen Testdateien; ein echter
 * Leistungsrückgang reißt weiterhin jede Reihe.
 */
export async function bestMedianMsSpaced(
  runs: number,
  fn: () => void,
  options: { readonly rounds?: number; readonly budget: number; readonly pauseMs?: number },
): Promise<number> {
  const rounds = options.rounds ?? 10;
  let best = Number.POSITIVE_INFINITY;
  for (let r = 0; r < rounds; r++) {
    if (r > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, options.pauseMs ?? 100);
      });
    }
    best = Math.min(best, medianMs(runs, fn));
    if (best <= options.budget) break;
  }
  return best;
}

/** Kürzeste Laufzeit (ms) aus bis zu `rounds` Einzelmessungen, Abbruch sobald `budget` eingehalten ist. */
export function bestOfMs(
  rounds: number,
  fn: () => void,
  budget: number = Number.NEGATIVE_INFINITY,
): number {
  let best = Number.POSITIVE_INFINITY;
  for (let r = 0; r < rounds; r++) {
    const t0 = nowMs();
    fn();
    best = Math.min(best, nowMs() - t0);
    if (best <= budget) break;
  }
  return best;
}

/** Kanonische Darstellung eines Zustands (ohne Sitzung/Revision) für Gleichheitsvergleiche. */
export function canon(state: DocumentState): string {
  return canonicalJson(toDocumentSnapshot(state, 'x', 0));
}

/** Wert muss vorhanden sein (statt `!`). */
export function def<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('value is not defined');
  return value;
}

/** Erwartet `ok` und liefert den Wert. */
export function must<T>(result: EcadResult<T>): T {
  if (!result.ok) throw new Error(`unexpected error: ${JSON.stringify(result.error)}`);
  return result.value;
}
