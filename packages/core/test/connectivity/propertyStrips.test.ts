import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  ConnectivityModel,
  DocumentState,
  EntityChange,
  StripEntry,
  SymbolInstanceObject,
  TerminalBridge,
} from '../../src/index';
import {
  applyChangeSet,
  computeConnections,
  computeConnectivity,
  createConnectivityEngine,
  createDocumentState,
  serializeNetlist,
} from '../../src/index';
import {
  buildGoldenTerminalCableDocument,
  createRng,
  createSequentialIdGenerator,
  generateRandomChangeSet,
  type Rng,
} from '../../src/test-support/index';
import { netlistOf } from './circuitHelpers';

/**
 * Abnahme T4-2: Engine = vollständige Berechnung auch bei Änderungen an Leisteneinträgen, Brücken und
 * Zuordnungen (Seed fest, ≥ 500 angewendete Schritte ab dem Beispielprojekt „Förderband“).
 */

const dump = (m: ConnectivityModel): string =>
  JSON.stringify({ revision: m.revision, nets: m.nets, unconnected: m.unconnectedPins });

const byId = <T extends { readonly id: string }>(xs: Iterable<T>): T[] =>
  [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Zufällige Änderung an Leisten, Brücken oder Zuordnungen (darf ungültig sein → wird übersprungen). */
function stripChangeSet(state: DocumentState, rng: Rng, gen: () => string, step: number) {
  const changes: EntityChange[] = [];
  const entries = byId(state.stripEntries.values()).filter(
    (e): e is Exclude<StripEntry, { kind: 'accessory' }> => e.kind !== 'accessory',
  );
  const bridges = byId(state.terminalBridges.values());
  const instances = byId(state.pageObjects.values()).filter(
    (o): o is SymbolInstanceObject => o.kind === 'symbol' && o.stripAssignments !== undefined,
  );
  switch (rng.int(0, 6)) {
    case 0: {
      // Klemme/Pin umbenennen
      if (entries.length === 0) return null;
      const e = rng.pick(entries);
      changes.push({
        kind: 'stripEntry',
        id: e.id,
        before: e,
        after: { ...e, name: `R${String(step)}` },
      });
      break;
    }
    case 1: {
      // Brücke löschen
      if (bridges.length === 0) return null;
      const b = rng.pick(bridges);
      changes.push({ kind: 'terminalBridge', id: b.id, before: b, after: null });
      break;
    }
    case 2: {
      // Brücke zwischen zwei Klemmen derselben Leiste anlegen (Ebene 1)
      const terminals = entries.filter((e) => e.kind === 'terminal');
      if (terminals.length < 2) return null;
      const a = rng.pick(terminals);
      const others = terminals.filter((e) => e.stripId === a.stripId && e.id !== a.id);
      if (others.length === 0) return null;
      const b = rng.pick(others);
      const bridge: TerminalBridge = {
        id: gen(),
        stripId: a.stripId,
        level: 1,
        kind: 'plugIn',
        entryIds: [a.id, b.id].sort(),
      };
      changes.push({ kind: 'terminalBridge', id: bridge.id, before: null, after: bridge });
      break;
    }
    case 3: {
      // Brücke um eine Klemme erweitern bzw. verkleinern
      if (bridges.length === 0) return null;
      const b = rng.pick(bridges);
      const candidates = entries.filter(
        (e) => e.kind === 'terminal' && e.stripId === b.stripId && !b.entryIds.includes(e.id),
      );
      const entryIds =
        rng.bool() && candidates.length > 0
          ? [...b.entryIds, rng.pick(candidates).id].sort()
          : b.entryIds.slice(1);
      changes.push({ kind: 'terminalBridge', id: b.id, before: b, after: { ...b, entryIds } });
      break;
    }
    case 4: {
      // Zuordnung einer Darstellung lösen
      if (instances.length === 0) return null;
      const o = rng.pick(instances);
      const { stripAssignments: _removed, ...plain } = o;
      changes.push({ kind: 'pageObject', id: o.id, before: o, after: plain });
      break;
    }
    case 5: {
      // Darstellung einem anderen Eintrag derselben Leiste zuordnen (Ebene beibehalten)
      if (instances.length === 0) return null;
      const o = rng.pick(instances);
      const assignments = o.stripAssignments ?? {};
      const first = Object.values(assignments)[0];
      const current = first === undefined ? undefined : state.stripEntries.get(first.entryId);
      if (current === undefined || current.kind === 'accessory') return null;
      const pool = entries.filter(
        (e) => e.stripId === current.stripId && e.kind === current.kind && e.id !== current.id,
      );
      if (pool.length === 0) return null;
      const target = rng.pick(pool);
      const next: Record<string, { entryId: string; level: number }> = {};
      for (const [cid, ref] of Object.entries(assignments)) {
        next[cid] = ref.entryId === current.id ? { entryId: target.id, level: ref.level } : ref;
      }
      changes.push({
        kind: 'pageObject',
        id: o.id,
        before: o,
        after: { ...o, stripAssignments: next },
      });
      break;
    }
    default: {
      // Reihenfolge ändern (sortIndex)
      if (entries.length === 0) return null;
      const e = rng.pick(entries);
      changes.push({
        kind: 'stripEntry',
        id: e.id,
        before: e,
        after: { ...e, sortIndex: rng.int(0, 1000) * 10 + 5 },
      });
    }
  }
  return { changes } satisfies ChangeSet;
}

function checkInvariants(state: DocumentState, m: ConnectivityModel): void {
  const pins = new Set<string>();
  for (const n of m.nets) {
    expect(n.wireIds.length + n.connectorIds.length).toBeGreaterThan(0);
    for (const p of n.pins) {
      const k = `${p.objectId}:${p.connectionId}`;
      expect(pins.has(k), k).toBe(false);
      pins.add(k);
    }
  }
  for (const p of m.unconnectedPins)
    expect(pins.has(`${p.objectId}:${p.connectionId}`)).toBe(false);
  // Alle Anschlüsse derselben (Eintrag, Ebene) liegen im selben Netz bzw. alle offen.
  for (const e of state.stripEntries.values()) {
    const byLevel = new Map<number, Set<number>>();
    for (const u of state.getStripEntryUsage(e.id)) {
      const set = byLevel.get(u.level) ?? new Set<number>();
      set.add(m.netOfPin(u.objectId, u.connectionId)?.index ?? -1);
      byLevel.set(u.level, set);
    }
    for (const set of byLevel.values()) expect(set.size).toBe(1);
  }
  // Brücken: alle verbrückten (Eintrag, Ebene) mit Darstellung in einem Netz.
  for (const b of state.terminalBridges.values()) {
    const nets = new Set<number>();
    for (const id of b.entryIds) {
      for (const u of state.getStripEntryUsage(id)) {
        if (u.level !== b.level) continue;
        const n = m.netOfPin(u.objectId, u.connectionId);
        if (n !== undefined) nets.add(n.index);
      }
    }
    expect(nets.size).toBeLessThanOrEqual(1);
  }
}

describe('Verbindungsmodell mit Leisten – Property-Test (T4-2)', () => {
  it('Engine = vollständige Berechnung nach jedem Schritt (Leisten, Brücken, Zuordnungen)', () => {
    const rng = createRng(20_261_221);
    const r = createDocumentState(buildGoldenTerminalCableDocument());
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const start = r.value;
    let applied = 0;
    let stripApplied = 0;
    for (let seq = 0; seq < 60; seq++) {
      let state = start;
      const engine = createConnectivityEngine(state);
      expect(dump(engine.get())).toBe(dump(computeConnectivity(state)));
      const gen = createSequentialIdGenerator(`strip-property-${String(seq)}`);
      const length = rng.int(6, 14);
      for (let i = 0; i < length; i++) {
        const strip = rng.bool(0.6);
        const cs = strip
          ? (stripChangeSet(state, rng, gen, applied) ?? generateRandomChangeSet(state, rng, gen))
          : generateRandomChangeSet(state, rng, gen);
        const next = applyChangeSet(state, cs);
        if (!next.ok) continue;
        state = next.value;
        engine.update(state, rng.bool(0.05) ? null : cs);
        applied++;
        if (cs.changes.some((c) => c.kind === 'stripEntry' || c.kind === 'terminalBridge'))
          stripApplied++;
        else if (
          cs.changes.some(
            (c) =>
              c.kind === 'pageObject' &&
              c.before?.kind === 'symbol' &&
              c.before.stripAssignments !== undefined,
          )
        )
          stripApplied++;
        if (rng.bool(0.25) && i < length - 1) continue;
        const full = computeConnectivity(state);
        expect(dump(engine.get()), `Folge ${String(seq)}, Schritt ${String(i)}`).toBe(dump(full));
        checkInvariants(state, full);
        // Verbindungen rechnen ohne Fehler, deterministisch.
        const a = computeConnections(state, full);
        const b = computeConnections(state, computeConnectivity(state));
        expect(JSON.stringify(b.connections)).toBe(JSON.stringify(a.connections));
      }
      if (seq % 10 === 0) {
        const text = serializeNetlist(netlistOf(state));
        expect(serializeNetlist(netlistOf(state))).toBe(text);
      }
    }
    expect(applied).toBeGreaterThanOrEqual(500);
    expect(stripApplied).toBeGreaterThanOrEqual(150);
  });
});
