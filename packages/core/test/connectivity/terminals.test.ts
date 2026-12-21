import { describe, expect, it } from 'vitest';
import type {
  DocumentState,
  EntityChange,
  Net,
  ProjectSymbol,
  StripEntry,
  SymbolInstanceObject,
} from '../../src/index';
import type { DocumentSnapshot } from '../../src/index';
import {
  applyChangeSet,
  computeConnections,
  computeConnectivity,
  connectionEndpointKey,
  createConnectivityEngine,
  createDocumentState,
  serializeNetlist,
} from '../../src/index';
import {
  buildGoldenTerminalCable,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import foerderbandNetlistText from './foerderband.netlist.json?raw';
import { netlistOf } from './circuitHelpers';
import { def } from '../helpers';

/**
 * Netze mit Klemmen, Steckverbindern und Brücken (ADR 0028, Abnahme T4-1) am Beispielprojekt „Förderband“.
 */

const golden = buildGoldenTerminalCable();
const r = createDocumentState(golden.snapshot);
if (!r.ok) throw new Error(JSON.stringify(r.error));
const base: DocumentState = r.value;

function stripInstances(state: DocumentState, productCode: string): SymbolInstanceObject[] {
  const stripId = golden.ids.strips[productCode] ?? '';
  const deviceId = state.terminalStrips.get(stripId)?.deviceId ?? '';
  return state
    .getDeviceObjectIds(deviceId)
    .map((id) => state.pageObjects.get(id))
    .filter((o): o is SymbolInstanceObject => o?.kind === 'symbol');
}

function entry(state: DocumentState, productCode: string, name: string): StripEntry {
  const stripId = golden.ids.strips[productCode] ?? '';
  const e = state
    .getStripEntryIds(stripId)
    .map((id) => state.stripEntries.get(id))
    .find((x) => x !== undefined && x.kind !== 'accessory' && x.name === name);
  if (e === undefined) throw new Error(`${productCode}:${name}`);
  return e;
}

/** Netze aller Anschlüsse, die (Eintrag, Ebene) zugeordnet sind. */
function netsOfEntry(state: DocumentState, productCode: string, name: string, level = 1): Net[] {
  const m = computeConnectivity(state);
  const e = entry(state, productCode, name);
  const out: Net[] = [];
  for (const u of state.getStripEntryUsage(e.id)) {
    if (u.level !== level) continue;
    const n = m.netOfPin(u.objectId, u.connectionId);
    if (n === undefined) throw new Error(`offen: ${productCode}:${name}`);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

const deviceNet = (state: DocumentState, productCode: string, connectionId: string): Net => {
  const d = [...state.devices.values()].find(
    (x) => x.productCode === productCode && x.locationNodeId !== null,
  );
  const m = computeConnectivity(state);
  for (const id of state.getDeviceObjectIds(d?.id ?? '')) {
    const n = m.netOfPin(id, connectionId);
    if (n !== undefined) return n;
  }
  throw new Error(`${productCode}:${connectionId}`);
};

describe('Netze mit Klemmen, Stift/Buchse und Brücken (T4-1)', () => {
  it('Klemme oben/unten bilden ein Netz (-X1:1 im L1-Netz mit -Q1:1)', () => {
    const nets = netsOfEntry(base, 'X1', '1');
    expect(nets.map((n) => n.name)).toEqual(['L1']);
    const n = def(nets[0]);
    expect(n.pins).toHaveLength(3); // -X1:1 oben, unten, -Q1:1
  });

  it('Brücke B1 verbindet 24V mit -X3:5 Ebene 1 und über Stift/Buchse mit -B1:1', () => {
    expect(netsOfEntry(base, 'X3', '1').map((n) => n.name)).toEqual(['24V']);
    expect(netsOfEntry(base, 'X3', '5', 1).map((n) => n.name)).toEqual(['24V']);
    expect(netsOfEntry(base, 'X10', '1').map((n) => n.name)).toEqual(['24V']);
    expect(deviceNet(base, 'B1', 'c1').name).toBe('24V');
    expect(deviceNet(base, 'S1', 'c1').name).toBe('24V');
  });

  it('-X3:5 Ebene 2 liegt im 0V-Netz, kein Kurzschluss, keine offenen Anschlüsse', () => {
    expect(netsOfEntry(base, 'X3', '5', 2).map((n) => n.name)).toEqual(['0V']);
    expect(deviceNet(base, 'B1', 'c3').name).toBe('0V');
    const m = computeConnectivity(base);
    expect(m.nets.filter((n) => n.potentialIds.length > 1)).toEqual([]);
    expect(m.unconnectedPins).toEqual([]);
  });

  it('Netzliste: ein Knoten je Klemme/Ebene (`5.1`, `5.2`), bytegleich zur Golden-Datei', () => {
    const file = netlistOf(base);
    const nodes = file.nets.flatMap((n) => n.nodes.map((x) => `${x.device ?? ''}:${x.connection}`));
    expect(nodes.filter((x) => x === '=A1+S1-X1:1')).toHaveLength(1);
    expect(nodes).toContain('=A1+S1-X3:5.2');
    expect(nodes.filter((x) => x === '=A1+M1-X10:1')).toHaveLength(1); // Stift und Buchse
    expect(new Set(nodes).size).toBe(nodes.length);
    expect(serializeNetlist(file)).toBe(foerderbandNetlistText);
  });

  it('Brücke entfernen trennt 24V von -X3:5 Ebene 1; Engine folgt', () => {
    const bridge = def([...base.terminalBridges.values()][0]);
    const engine = createConnectivityEngine(base);
    engine.get();
    const cs = {
      changes: [{ kind: 'terminalBridge', id: bridge.id, before: bridge, after: null }],
    };
    const next = applyChangeSet(base, cs as { changes: EntityChange[] });
    if (!next.ok) throw new Error(JSON.stringify(next.error));
    engine.update(next.value, cs as { changes: EntityChange[] });
    const nets = netsOfEntry(next.value, 'X3', '5', 1);
    expect(nets).toHaveLength(1);
    expect(nets[0]?.name).not.toBe('24V');
    expect(JSON.stringify(engine.get().nets)).toBe(
      JSON.stringify(computeConnectivity(next.value).nets),
    );
  });

  it('Klemmendarstellung ohne Leitung liegt über die Klemme im Netz der anderen Darstellung', () => {
    // Zweite Darstellung von -X1:1 auf Seite 2 ohne Leitung (gleiche Zuordnung).
    const first = stripInstances(base, 'X1').find((o) => {
      const ref = o.stripAssignments?.['c1'];
      return ref?.entryId === entry(base, 'X1', '1').id;
    });
    if (first === undefined) throw new Error('keine Darstellung');
    const copy: SymbolInstanceObject = {
      ...first,
      id: '00000000-0000-4000-8000-0000000b0001',
      pageId: golden.ids.pages[1],
      position: { x: 30_000, y: 20_000 },
      z: 50_000,
    };
    const next = applyChangeSet(base, {
      changes: [{ kind: 'pageObject', id: copy.id, before: null, after: copy }],
    });
    if (!next.ok) throw new Error(JSON.stringify(next.error));
    const m = computeConnectivity(next.value);
    expect(m.netOfPin(copy.id, 'c1')?.name).toBe('L1');
    expect(m.netOfPin(copy.id, 'c2')?.name).toBe('L1');
    expect(m.unconnectedPins).toEqual([]);
    expect(m.netOfPin(copy.id, 'c1')?.pageIds).toEqual(golden.ids.pages);
    // Netzliste unverändert: die Klemme bleibt ein Knoten (erste Darstellung auf Seite 1).
    expect(serializeNetlist(netlistOf(next.value))).toBe(foerderbandNetlistText);
  });

  it('Klemme ohne verdrahtete Darstellung bleibt offen (ein Knoten in `unconnected`)', () => {
    // Leitungen an -X1:N entfernen → beide Anschlüsse der Darstellung offen, ein Knoten.
    const nEntry = entry(base, 'X1', 'N');
    const objectIds = new Set(base.getStripEntryUsage(nEntry.id).map((u) => u.objectId));
    const changes: EntityChange[] = [];
    for (const o of base.pageObjects.values()) {
      if (o.kind !== 'wire') continue;
      const touches = [o.from, o.to].some(
        (e) => e.type === 'connection' && objectIds.has(e.objectId),
      );
      if (touches) changes.push({ kind: 'pageObject', id: o.id, before: o, after: null });
    }
    expect(changes).toHaveLength(1);
    const next = applyChangeSet(base, { changes });
    if (!next.ok) throw new Error(JSON.stringify(next.error));
    const m = computeConnectivity(next.value);
    expect(m.unconnectedPins).toHaveLength(2);
    const file = netlistOf(next.value);
    expect(file.unconnected.map((x) => `${x.device ?? ''}:${x.connection}`)).toEqual([
      '=A1+S1-X1:N',
    ]);
  });

  it('Netzliste und Verbindungen unabhängig von IDs (alle IDs neu, umgekehrte Reihenfolge)', () => {
    const snap = golden.snapshot;
    const head = golden.ids.pages[0].slice(0, 8);
    const text = JSON.stringify(snap);
    const old = [...new Set(text.match(/[0-9a-f]{8}-0000-4000-8000-[0-9a-f]{12}/g) ?? [])].filter(
      (id) => id.startsWith(head),
    );
    const gen = createSequentialIdGenerator('renewed-terminals');
    const fresh = old.map(() => gen()).reverse();
    const map = new Map(old.map((id, i) => [id, fresh[i] ?? id]));
    const renewed = JSON.parse(
      text.replace(/[0-9a-f]{8}-0000-4000-8000-[0-9a-f]{12}/g, (id) => map.get(id) ?? id),
    ) as Record<string, unknown>;
    for (const [k, v] of Object.entries(renewed)) {
      if (Array.isArray(v) && v.every((x) => typeof (x as { id?: unknown }).id === 'string')) {
        renewed[k] = [...(v as { id: string }[])].sort((a, b) =>
          a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
        );
      }
    }
    const next = renewed as unknown as DocumentSnapshot;
    const rs = createDocumentState({
      ...next,
      terminalBridges: next.terminalBridges.map((b) => ({
        ...b,
        entryIds: [...b.entryIds].sort(),
      })),
    });
    if (!rs.ok) throw new Error(JSON.stringify(rs.error));
    const other = rs.value;
    expect(serializeNetlist(netlistOf(other))).toBe(foerderbandNetlistText);
    const rows = (st: DocumentState): string[] =>
      computeConnections(st, computeConnectivity(st)).connections.map(
        (c) =>
          `${c.kind} ${connectionEndpointKey(st, c.from)} ${connectionEndpointKey(st, c.to)} ${String(c.crossSection)}`,
      );
    expect(rows(other)).toEqual(rows(base));
  });

  it('erste Darstellung ohne Koordinaten: Stiftleiste über die Buchse schieben ändert die Netzliste nicht', () => {
    const changes: EntityChange[] = [];
    for (const o of stripInstances(base, 'X10')) {
      const key = base.projectSymbols.get(o.symbolId)?.definition.key;
      if (key !== 'plug.pin' && key !== 'socket.pin') continue;
      // Stifte nach oben über die Buchsen, Buchsen nach unten und seitlich versetzt.
      const after: SymbolInstanceObject =
        key === 'plug.pin'
          ? { ...o, position: { x: o.position.x, y: o.position.y - 6_000 } }
          : { ...o, position: { x: o.position.x + 400, y: o.position.y + 6_000 } };
      changes.push({ kind: 'pageObject', id: o.id, before: o, after });
    }
    expect(changes).toHaveLength(6);
    const next = applyChangeSet(base, { changes });
    if (!next.ok) throw new Error(JSON.stringify(next.error));
    expect(serializeNetlist(netlistOf(next.value))).toBe(foerderbandNetlistText);
    // Feste Präferenz über den Symbolschlüssel: gemeinsamer Knoten zeigt `plug.pin`.
    const x10 = netlistOf(next.value)
      .nets.flatMap((n) => n.nodes)
      .filter((x) => x.device === '=A1+M1-X10');
    expect(x10.map((x) => x.symbol)).toEqual(['plug.pin', 'plug.pin', 'plug.pin']);
  });
});

describe('Sicherungsklemme in einer Leiste (M5 Review B1)', () => {
  const FUSE_SYMBOL = '00000000-0000-4000-8000-0000000b0101';
  const COPY = '00000000-0000-4000-8000-0000000b0102';

  /** -X1:1 als Sicherungsklemme (Durchgang statt Brücke), dazu eine zweite Darstellung ohne Leitung. */
  function withFuse(assigned: boolean): { state: DocumentState; rep: SymbolInstanceObject } {
    const e1 = entry(base, 'X1', '1');
    const rep = stripInstances(base, 'X1').find(
      (o) => o.stripAssignments?.['c1']?.entryId === e1.id,
    );
    if (rep === undefined) throw new Error('keine Darstellung');
    const terminal = def(base.projectSymbols.get(rep.symbolId));
    const fuse: ProjectSymbol = {
      ...terminal,
      id: FUSE_SYMBOL,
      definition: { ...terminal.definition, key: 'terminal.fuse', functionKind: 'terminalFuse' },
    };
    // Lose Sicherungsklemme: dasselbe Symbol ohne Leistenzuordnung.
    const { stripAssignments, ...loose } = rep;
    const changed: SymbolInstanceObject = assigned
      ? { ...rep, symbolId: fuse.id, stripAssignments: def(stripAssignments) }
      : { ...loose, symbolId: fuse.id };
    const changes: EntityChange[] = [
      { kind: 'projectSymbol', id: fuse.id, before: null, after: fuse },
      { kind: 'pageObject', id: rep.id, before: rep, after: changed },
    ];
    if (assigned) {
      const copy: SymbolInstanceObject = {
        ...changed,
        id: COPY,
        pageId: golden.ids.pages[1],
        position: { x: 30_000, y: 20_000 },
        z: 50_000,
      };
      changes.push({ kind: 'pageObject', id: copy.id, before: null, after: copy });
    }
    const next = applyChangeSet(base, { changes });
    if (!next.ok) throw new Error(JSON.stringify(next.error));
    return { state: next.value, rep: changed };
  }

  const names = (state: DocumentState, ids: readonly string[]): string[] =>
    ids.map((id) => state.potentials.get(id)?.name ?? id);

  it('Ober- und Unterseite getrennte Netze, Potenzial über den Durchgang wie M3', () => {
    const { state, rep } = withFuse(true);
    const m = computeConnectivity(state);
    const top = def(m.netOfPin(rep.id, 'c1'));
    const bottom = def(m.netOfPin(rep.id, 'c2'));
    expect(top).not.toBe(bottom);
    expect(names(state, top.potentialIds)).toEqual(['L1']);
    expect(names(state, bottom.potentialIds)).toEqual([]);
    expect(names(state, bottom.propagatedPotentialIds)).toEqual(['L1']);
    // Zweite Darstellung: Seite für Seite im Netz der ersten, keine offenen Anschlüsse.
    expect(m.netOfPin(COPY, 'c1')).toBe(top);
    expect(m.netOfPin(COPY, 'c2')).toBe(bottom);
    expect(m.unconnectedPins).toEqual([]);
    // Engine wie vollständige Berechnung.
    const engine = createConnectivityEngine(state);
    expect(JSON.stringify(engine.get().nets)).toBe(JSON.stringify(m.nets));
  });

  it('gleiche Netzaufteilung und Potenziale wie die lose Sicherungsklemme', () => {
    const shape = (state: DocumentState, rep: SymbolInstanceObject) => {
      const m = computeConnectivity(state);
      return ['c1', 'c2'].map((c) => {
        const n = def(m.netOfPin(rep.id, c));
        return {
          pins: n.pins.filter((p) => p.objectId !== COPY),
          direct: names(state, n.potentialIds),
          propagated: names(state, n.propagatedPotentialIds),
        };
      });
    };
    const inStrip = withFuse(true);
    const loose = withFuse(false);
    expect(shape(inStrip.state, inStrip.rep)).toEqual(shape(loose.state, loose.rep));
  });

  it('Netzliste: je Seite ein Knoten -X1:1 in getrenntem Netz', () => {
    const { state } = withFuse(true);
    const file = netlistOf(state);
    const nets = file.nets.filter((n) =>
      n.nodes.some((x) => x.device === '=A1+S1-X1' && x.connection === '1'),
    );
    expect(nets).toHaveLength(2);
    for (const n of nets) {
      expect(n.nodes.filter((x) => x.device === '=A1+S1-X1' && x.connection === '1')).toEqual([
        { device: '=A1+S1-X1', connection: '1', symbol: 'terminal.fuse', page: '=A1+S1/1' },
      ]);
    }
  });
});
