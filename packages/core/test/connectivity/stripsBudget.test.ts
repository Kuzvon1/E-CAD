/**
 * M12 T1 Abnahme 7: Netze je Änderung ≤ 15 ms bei 456 Seiten und 912 Leisten (Förderband 228-mal). Gemessen wird
 * `engine.update` + `get()` für drei typische Änderungen; das Ergebnis muss der vollständigen Berechnung
 * entsprechen. Messwerte mit `ECAD_BENCH_LOG=1`.
 */
import { describe, expect, it } from 'vitest';
import { replicate } from '../../../reports/test/replicate';
import type { ChangeSet, DocumentState, EntityChange } from '../../src/index';
import {
  applyChangeSet,
  computeConnectivity,
  createConnectivityEngine,
  createDocumentState,
} from '../../src/index';
import { buildGoldenTerminalCableDocument } from '../../src/test-support/index';
import { bestMedianMsSpaced } from '../helpers';

declare const process: { env: Record<string, string | undefined> };
declare const console: { log(message: string): void };

const BUDGET_MS = 15;

function build(): DocumentState {
  const r = createDocumentState(replicate(buildGoldenTerminalCableDocument(), 228));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

function cases(state: DocumentState): Record<string, EntityChange> {
  const terminal = [...state.stripEntries.values()].find(
    (e) => e.kind === 'terminal' && e.name === '1' && state.getStripEntryUsage(e.id).length > 0,
  );
  const wire = [...state.pageObjects.values()].find((o) => o.kind === 'wire');
  const device = [...state.devices.values()][5];
  if (terminal?.kind !== 'terminal' || wire === undefined || device === undefined) {
    throw new Error('Beispiel unvollständig');
  }
  return {
    'Klemme umbenannt': {
      kind: 'stripEntry',
      id: terminal.id,
      before: terminal,
      after: { ...terminal, name: '1A' },
    },
    'Leitung geändert': {
      kind: 'pageObject',
      id: wire.id,
      before: wire,
      after: { ...wire, z: wire.z + 1 },
    },
    'Betriebsmittel geändert': {
      kind: 'device',
      id: device.id,
      before: device,
      after: { ...device, description: 'neu' },
    },
  };
}

const inverse = (c: EntityChange): EntityChange =>
  ({ ...c, before: c.after, after: c.before }) as EntityChange;

describe('Netze je Änderung bei 912 Leisten', () => {
  it('≤ 15 ms und gleich der vollständigen Berechnung', async () => {
    const state = build();
    expect(state.pages.size).toBe(456);
    expect(state.terminalStrips.size).toBe(912);
    for (const [name, change] of Object.entries(cases(state))) {
      const forward: ChangeSet = { changes: [change] };
      const back: ChangeSet = { changes: [inverse(change)] };
      const next = applyChangeSet(state, forward);
      if (!next.ok) throw new Error(JSON.stringify(next.error));
      const engine = createConnectivityEngine(state);
      engine.get();
      let flip = false;
      let current = state;
      const ms = await bestMedianMsSpaced(
        10,
        () => {
          flip = !flip;
          current = flip ? next.value : state;
          engine.update(current, flip ? forward : back);
          engine.get();
        },
        { budget: BUDGET_MS, rounds: 40, pauseMs: 500 },
      );
      expect(JSON.stringify(engine.get().nets), name).toBe(
        JSON.stringify(computeConnectivity(current).nets),
      );
      if (process.env['ECAD_BENCH_LOG'] !== undefined) {
        console.log(`Netze 912 Leisten, ${name}: ${ms.toFixed(1)} ms`);
      }
      expect(ms, name).toBeLessThanOrEqual(BUDGET_MS);
    }
  }, 180_000);
});
