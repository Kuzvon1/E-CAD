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
