import { describe, expect, it } from 'vitest';
import type { WireObject } from '../../src/index';
import {
  applyChangeSet,
  computeConnectivity,
  ConnectivityPerformanceBudget,
  createConnectivityEngine,
} from '../../src/index';
import { bestMedianMs, bestMedianMsSpaced } from '../helpers';
import { benchState, PAGES, WIRES } from './benchState';

declare const process: { env: Record<string, string | undefined> };
declare const console: { log(message: string): void };

describe('Verbindungsmodell – Benchmark (T3-6)', () => {
  it('vollständig ≤ fullComputeMs, inkrementell ≤ incrementalMs (Median)', async () => {
    const state = benchState();
    let wires = 0;
    for (const o of state.pageObjects.values()) if (o.kind === 'wire') wires++;
    expect(wires).toBe(PAGES * WIRES);
    expect(state.pages.size).toBe(PAGES);

    computeConnectivity(state); // Aufwärmen
    const full = bestMedianMs(
      7,
      () => {
        computeConnectivity(state);
      },
      { budget: ConnectivityPerformanceBudget.fullComputeMs },
    );

    // Inkrementell: eine Leitung einer Seite wechselt abwechselnd den Anschluss, danach `get()`.
    const engine = createConnectivityEngine(state);
    engine.get();
    const wire = [...state.pageObjects.values()].find(
      (o): o is WireObject => o.kind === 'wire' && o.to.type === 'connection',
    );
    if (wire?.to.type !== 'connection') throw new Error('keine Leitung');
    const toggled: WireObject = {
      ...wire,
      to: { ...wire.to, connectionId: wire.to.connectionId === 'c1' ? 'c2' : 'c1' },
    };
    const forward = {
      changes: [{ kind: 'pageObject' as const, id: wire.id, before: wire, after: toggled }],
    };
    const back = {
      changes: [{ kind: 'pageObject' as const, id: wire.id, before: toggled, after: wire }],
    };
    const toggledState = applyChangeSet(state, forward);
    if (!toggledState.ok) throw new Error(JSON.stringify(toggledState.error));
    let current = state;
    let flip = false;
    // gerade Zahl von Aufrufen je Reihe: jede Reihe endet wieder beim Ausgangszustand
    const incremental = await bestMedianMsSpaced(
      22,
      () => {
        flip = !flip;
        current = flip ? toggledState.value : state;
        engine.update(current, flip ? forward : back);
        engine.get();
      },
      { budget: ConnectivityPerformanceBudget.incrementalMs },
    );
    expect(JSON.stringify(engine.get().nets)).toBe(
      JSON.stringify(computeConnectivity(current).nets),
    );

    if (process.env['ECAD_BENCH_LOG'] !== undefined) {
      console.log(
        `Netzberechnung: vollständig ${full.toFixed(1)} ms, inkrementell ${incremental.toFixed(2)} ms`,
      );
    }
    expect(full).toBeLessThanOrEqual(ConnectivityPerformanceBudget.fullComputeMs);
    expect(incremental).toBeLessThanOrEqual(ConnectivityPerformanceBudget.incrementalMs);
  });
});
