import { describe, expect, it } from 'vitest';
import type {
  DerivedConnectionModel,
  DocumentState,
  EntityChange,
  JunctionObject,
  WireObject,
} from '../../src/index';
import {
  applyChangeSet,
  computeConnections,
  computeConnectivity,
  connectionEndpointKey,
  createDocumentState,
} from '../../src/index';
import { buildGoldenTerminalCable, testSymbols } from '../../src/test-support/index';
import { at, free, pin, Scenario } from '../connectivity/scenario';

/** Tabellenfälle der Kettenregel (ADR 0030, Abnahme T4-3). */

const compute = (state: DocumentState): DerivedConnectionModel =>
  computeConnections(state, computeConnectivity(state));

/** Verbindungen als `von → nach` (Schlüsseltexte). */
function rows(state: DocumentState, m = compute(state)): string[] {
  return m.connections.map(
    (c) =>
      `${connectionEndpointKey(state, c.from)} → ${connectionEndpointKey(state, c.to)}${c.kind === 'bridge' ? ' (Brücke)' : ''}`,
  );
}

describe('computeConnections – Kettenregel (T4-3)', () => {
  it('zwei Endpunkte → eine Verbindung; freies Ende ist „nach“', () => {
    const s = new Scenario('two');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 2000, 2000);
    const k2 = s.symbol(p, testSymbols.contactNO, s.device('K2'), 2000, 6000);
    s.wire(p, pin(k2, 'c1'), pin(k1, 'c2')); // gezeichnet von -K2:13 nach -K1:14
    s.wire(p, free(6000, 6000), pin(k2, 'c2'));
    const state = s.state();
    expect(rows(state)).toEqual(['-K1:14 → -K2:13', '-K2:14 → ~~/1']);
  });

  it('T-Abzweig über einen Knoten: Kette in Schlüsselreihenfolge, Pfade über den Knoten', () => {
    const s = new Scenario('tee');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 2000, 2000);
    const k2 = s.symbol(p, testSymbols.contactNO, s.device('K2'), 6000, 2000);
    const k3 = s.symbol(p, testSymbols.contactNO, s.device('K3'), 4000, 6000);
    const j = s.junction(p, 4000, 4000);
    const w1 = s.wire(p, at(j), pin(k3, 'c1'));
    const w2 = s.wire(p, pin(k1, 'c2'), at(j));
    const w3 = s.wire(p, at(j), pin(k2, 'c2'));
    const state = s.state();
    const m = compute(state);
    expect(rows(state, m)).toEqual(['-K1:14 → -K2:14', '-K2:14 → -K3:13']);
    expect(m.connections[0]?.wireIds).toEqual([w2.id, w3.id]);
    expect(m.connections[1]?.wireIds).toEqual([w3.id, w1.id]);
    expect(m.connectionsOfPin(k2.id, 'c2')).toEqual([0, 1]);
  });

  it('Stern mit 4 Endpunkten über zwei Knoten → 3 Verbindungen', () => {
    const s = new Scenario('star');
    const p = s.page(1);
    const ks = ['K4', 'K2', 'K3', 'K1'].map((code, i) =>
      s.symbol(p, testSymbols.contactNO, s.device(code), 2000 + 2000 * i, 2000),
    );
    const j1 = s.junction(p, 3000, 5000);
    const j2 = s.junction(p, 7000, 5000);
    const [a, b, c, d] = ks;
    if (a === undefined || b === undefined || c === undefined || d === undefined) throw new Error();
    s.wire(p, at(j1), pin(a, 'c2')); // -K4
    s.wire(p, at(j1), pin(b, 'c2')); // -K2
    s.wire(p, at(j1), at(j2));
    s.wire(p, at(j2), pin(c, 'c2')); // -K3
    s.wire(p, pin(d, 'c2'), at(j2)); // -K1
    const state = s.state();
    // Start -K1 (an j2), dann Nachbar mit kleinstem erreichbaren Endpunkt: j1 (-K2) vor -K3.
    expect(rows(state)).toEqual(['-K1:14 → -K2:14', '-K2:14 → -K4:14', '-K3:14 → -K4:14']);
  });

  it('Unterbrechungsstelle seitenübergreifend verbindet; ungepaarte ist offenes Ende', () => {
    const s = new Scenario('cont');
    const p1 = s.page(1);
    const p2 = s.page(2);
    const k1 = s.symbol(p1, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    const k2 = s.symbol(p2, testSymbols.contactNO, s.device('K2'), 4000, 4000);
    const k3 = s.symbol(p2, testSymbols.contactNO, s.device('K3'), 8000, 4000);
    const w1 = s.wire(p1, pin(k1, 'c2'), at(s.continuation(p1, 'X1', 1200, 4000)));
    const w2 = s.wire(p2, at(s.continuation(p2, 'X1', 1200, 4000)), pin(k2, 'c1'));
    s.wire(p2, pin(k3, 'c1'), at(s.continuation(p2, 'Y9', 9000, 1000)));
    const state = s.state();
    const m = compute(state);
    expect(rows(state, m)).toEqual(['-K1:14 → -K2:13', '-K3:13 → ~~/2']);
    expect(m.connections[0]?.wireIds).toEqual([w1.id, w2.id]);
    expect(m.connections[0]?.pageIds).toEqual([p1.id, p2.id]);
  });

  it('Kreis: kreisschließende Leitung wird gemeldet und übersprungen', () => {
    const s = new Scenario('mesh');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 2000, 2000);
    const k2 = s.symbol(p, testSymbols.contactNO, s.device('K2'), 6000, 2000);
    const j1 = s.junction(p, 2000, 4000);
    const j2 = s.junction(p, 6000, 4000);
    s.wire(p, pin(k1, 'c2'), at(j1));
    const a = s.wire(p, at(j1), at(j2));
    const b = s.wire(p, at(j1), at(j2), [{ x: 4000, y: 5000 }]);
    s.wire(p, at(j2), pin(k2, 'c2'));
    const state = s.state();
    const m = compute(state);
    expect(rows(state, m)).toEqual(['-K1:14 → -K2:14']);
    expect(m.meshWireIds).toHaveLength(1);
    expect([a.id, b.id]).toContain(m.meshWireIds[0]);
    expect(m.connections[0]?.wireIds).toHaveLength(3);
    expect(m.connections[0]?.wireIds).not.toContain(m.meshWireIds[0]);
  });

  it('Stichleitung mit einem Endpunkt → keine Verbindung, gemeldet', () => {
    const s = new Scenario('stub');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 2000, 2000);
    const j1 = s.junction(p, 2000, 4000);
    const j2 = s.junction(p, 6000, 4000);
    const w1 = s.wire(p, pin(k1, 'c2'), at(j1));
    const w2 = s.wire(p, at(j1), at(j2));
    const state = s.state();
    const m = compute(state);
    expect(m.connections).toEqual([]);
    expect(m.danglingComponents).toEqual([[w1.id, w2.id].sort()]);
  });

  it('Potenzialverbinder ist Endpunkt (keine Kette über das Potenzial), immer „nach“', () => {
    const s = new Scenario('pot');
    const p = s.page(1);
    const l1 = s.potential('L1');
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 2000, 4000);
    const k2 = s.symbol(p, testSymbols.contactNO, s.device('K2'), 6000, 4000);
    s.wire(p, at(s.connector(p, l1, 2000, 1000)), pin(k1, 'c1'));
    s.wire(p, pin(k2, 'c1'), at(s.connector(p, l1, 6000, 1000)));
    const state = s.state();
    expect(rows(state)).toEqual(['-K1:13 → ~L1', '-K2:13 → ~L1']);
  });

  it('Richtung und Reihenfolge unabhängig von der Zeichenrichtung', () => {
    const build = (reverse: boolean): string[] => {
      const s = new Scenario(reverse ? 'rev' : 'fwd');
      const p = s.page(1);
      const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 2000, 2000);
      const k2 = s.symbol(p, testSymbols.contactNO, s.device('K2'), 6000, 2000);
      const k3 = s.symbol(p, testSymbols.contactNO, s.device('K3'), 4000, 6000);
      const j = s.junction(p, 4000, 4000);
      const ends = [
        [pin(k1, 'c2'), at(j)],
        [pin(k2, 'c2'), at(j)],
        [pin(k3, 'c1'), at(j)],
      ] as const;
      for (const [a, b] of reverse ? [...ends].reverse() : ends) {
        if (reverse) s.wire(p, b, a);
        else s.wire(p, a, b);
      }
      return rows(s.state());
    };
    expect(build(true)).toEqual(build(false));
  });
});

describe('computeConnections – Adern (T4-3)', () => {
  const golden = buildGoldenTerminalCable();
  const r = createDocumentState(golden.snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  const base = r.value;

  /** Leitung `index` (0-basiert) über einen neuen Knoten in zwei Leitungen teilen; zweite mit Ader `coreId`. */
  function split(state: DocumentState, index: number, coreId: string | undefined): DocumentState {
    const w = state.pageObjects.get(golden.ids.wires[index] ?? '') as WireObject;
    const junction: JunctionObject = {
      id: '00000000-0000-4000-8000-0000000a0001',
      pageId: w.pageId,
      layerId: w.layerId,
      z: 100_000,
      kind: 'junction',
      position: { x: 100, y: 100 },
      style: 'auto',
    };
    const { cableCoreId: _ignored, ...plain } = w;
    const second: WireObject = {
      ...plain,
      id: '00000000-0000-4000-8000-0000000a0002',
      z: 100_001,
      from: { type: 'junction', objectId: junction.id },
      ...(coreId === undefined ? {} : { cableCoreId: coreId }),
    };
    const first: WireObject = { ...w, to: { type: 'junction', objectId: junction.id } };
    const changes: EntityChange[] = [
      { kind: 'pageObject', id: junction.id, before: null, after: junction },
      { kind: 'pageObject', id: w.id, before: w, after: first },
      { kind: 'pageObject', id: second.id, before: null, after: second },
    ];
    const next = applyChangeSet(state, { changes });
    if (!next.ok) throw new Error(JSON.stringify(next.error));
    return next.value;
  }

  it('Aderkonflikt: zwei verschiedene Adern in einem Pfad → gemeldet, erste gewinnt', () => {
    // Leitung 27 (-X3:1 → -S1:21, Ader -W2 1) über einen Knoten geteilt, zweiter Teil mit Ader -W2 4.
    const w27 = base.pageObjects.get(golden.ids.wires[26] ?? '') as WireObject;
    const cable = golden.ids.cables['W2'] ?? '';
    const core4 = base
      .getCableCoreIds(cable)
      .find((id) => base.cableCores.get(id)?.designation === '4');
    const state = split(base, 26, core4);
    const m = compute(state);
    const i = m.connections.findIndex((c) => c.wireIds.includes(w27.id));
    const c = m.connections[i];
    expect(c?.wireIds).toHaveLength(2);
    // Pfadreihenfolge von „von“ (-S1:21, zweiter Teil mit -W2 4) nach „nach“ (-X3:1).
    expect(m.coreConflicts).toEqual([{ connectionIndex: i, coreIds: [core4, w27.cableCoreId] }]);
    expect(c?.cableCoreId).toBe(core4);
    expect(m.connectionsOfCore(core4 ?? '')).toEqual([i]);
    expect(m.connections).toHaveLength(45);
  });

  it('Ader nur an einem Teil des Pfads: Ader gilt für die ganze Verbindung, kein Konflikt', () => {
    const state = split(base, 26, undefined);
    const m = compute(state);
    const w27 = golden.ids.wires[26] ?? '';
    const c = m.connections.find((x) => x.wireIds.includes(w27));
    expect(c?.cableCoreId).not.toBeNull();
    expect(m.coreConflicts).toEqual([]);
  });
});
