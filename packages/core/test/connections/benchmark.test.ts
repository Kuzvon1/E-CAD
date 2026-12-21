import { describe, expect, it } from 'vitest';
import {
  computeConnections,
  computeConnectivity,
  ConnectionPerformanceBudget,
} from '../../src/index';
import { benchState, PAGES, WIRES } from '../connectivity/benchState';
import { bestMedianMsSpaced } from '../helpers';

declare const process: { env: Record<string, string | undefined> };
declare const console: { log(message: string): void };

/** Abnahme T4-5: `computeConnections` auf dem Netz-Benchmark (100 Seiten × 100 Leitungen × 50 Symbole). */
describe('Verbindungen – Benchmark (T4-5)', () => {
  it('vollständig ≤ ConnectionPerformanceBudget.fullComputeMs (Median)', async () => {
    const state = benchState();
    const connectivity = computeConnectivity(state);
    const first = computeConnections(state, connectivity); // Aufwärmen
    const used = new Set(first.connections.flatMap((c) => c.wireIds));
    for (const id of first.meshWireIds) used.add(id);
    for (const list of first.danglingComponents) for (const id of list) used.add(id);
    expect(used.size).toBe(PAGES * WIRES);

    // Reihen mit Pausen: bei voller Parallelauslastung riss der Median knapp (151 ms, T12), isoliert ~68 ms.
    const ms = await bestMedianMsSpaced(
      7,
      () => {
        computeConnections(state, connectivity);
      },
      { budget: ConnectionPerformanceBudget.fullComputeMs, rounds: 60, pauseMs: 500 },
    );
    if (process.env['ECAD_BENCH_LOG'] !== undefined) {
      console.log(
        `Verbindungen: vollständig ${ms.toFixed(1)} ms (${String(first.connections.length)} Verbindungen)`,
      );
    }
    expect(ms).toBeLessThanOrEqual(ConnectionPerformanceBudget.fullComputeMs);
  }, 90_000);
});
