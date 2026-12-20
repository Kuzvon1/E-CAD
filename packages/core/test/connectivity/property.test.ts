import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  ConnectivityModel,
  DocumentSnapshot,
  DocumentState,
  EntityChange,
  NetlistFile,
  PageObject,
} from '../../src/index';
import {
  applyChangeSet,
  computeConnectivity,
  createConnectivityEngine,
  createDocumentState,
  ProjectSettingsId,
  serializeNetlist,
  toDocumentSnapshot,
} from '../../src/index';
import {
  buildGoldenWiringDocument,
  createRng,
  createSequentialIdGenerator,
  generateRandomChangeSet,
  type Rng,
} from '../../src/test-support/index';
import { CIRCUITS, circuitState, netlistOf } from './circuitHelpers';

/** Vergleichbare Darstellung eines Modells (ohne Funktionen). */
function dump(m: ConnectivityModel): string {
  return JSON.stringify({ revision: m.revision, nets: m.nets, unconnected: m.unconnectedPins });
}

function must(r: { ok: true; value: DocumentState } | { ok: false; error: unknown }) {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** Zusätzliche Änderungen, die der allgemeine Zufallsgenerator nicht erzeugt. */
function extraChangeSet(state: DocumentState, rng: Rng, step: number): ChangeSet | null {
  const changes: EntityChange[] = [];
  switch (rng.int(0, 3)) {
    case 0: {
      // Betriebsmittel umbenennen (Kennzeichen in Knoten und Netznamen)
      const devices = [...state.devices.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
      if (devices.length === 0) return null;
      const d = rng.pick(devices);
      changes.push({
        kind: 'device',
        id: d.id,
        before: d,
        after: { ...d, productCode: `${d.productCode.charAt(0) || 'K'}${String(900 + step)}` },
      });
      break;
    }
    case 1: {
      // Seitennummer ändern (Seitenkennzeichnung, Seitenreihenfolge)
      const pages = [...state.pages.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
      if (pages.length === 0) return null;
      const p = rng.pick(pages);
      changes.push({ kind: 'page', id: p.id, before: p, after: { ...p, number: 5000 + step } });
      break;
    }
    case 2: {
      // Projektsymbol aktualisieren: Durchgänge/Brücken ausdrücklich setzen bzw. entfernen
      const symbols = [...state.projectSymbols.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
      if (symbols.length === 0) return null;
      const s = rng.pick(symbols);
      const ids = s.definition.connections.map((c) => c.id);
      const { potentialPaths: _p, bridgedConnections: _b, ...plain } = s.definition;
      const definition =
        s.definition.potentialPaths !== undefined || ids.length < 2
          ? plain
          : rng.bool()
            ? { ...plain, potentialPaths: [[ids[1] ?? '', ids[0] ?? ''] as const] }
            : { ...plain, bridgedConnections: [ids] };
      changes.push({
        kind: 'projectSymbol',
        id: s.id,
        before: s,
        after: { ...s, definition },
      });
      break;
    }
    default: {
      // Schreibweise der Kennzeichnung umschalten
      const style =
        state.settings.designationStyle === 'repeatPrefix' ? 'dotSeparated' : 'repeatPrefix';
      changes.push({
        kind: 'settings',
        id: ProjectSettingsId,
        before: state.settings,
        after: { ...state.settings, designationStyle: style },
      });
    }
  }
  return { changes };
}

function checkInvariants(state: DocumentState, m: ConnectivityModel): void {
  const pins = new Set<string>();
  const wires = new Map<string, number>();
  for (const n of m.nets) {
    expect(n.wireIds.length + n.connectorIds.length).toBeGreaterThan(0);
    for (const p of n.pins) {
      const k = `${p.objectId}:${p.connectionId}`;
      expect(pins.has(k), k).toBe(false);
      pins.add(k);
    }
    for (const w of n.wireIds) wires.set(w, (wires.get(w) ?? 0) + 1);
  }
  for (const p of m.unconnectedPins) {
    const k = `${p.objectId}:${p.connectionId}`;
    expect(pins.has(k), `offen und im Netz: ${k}`).toBe(false);
  }
  for (const o of state.pageObjects.values()) {
    if (o.kind === 'wire') expect(wires.get(o.id), o.id).toBe(1);
  }
}

/** Schnappschuss mit neu vergebenen IDs (umgekehrte Reihenfolge, damit sich auch die ID-Sortierung ändert). */
function renewIds(state: DocumentState, prefix: string): DocumentState {
  const snap = toDocumentSnapshot(state, 's', 0);
  const old = [
    ...snap.pages,
    ...snap.pageObjects,
    ...snap.devices,
    ...snap.projectSymbols,
    ...snap.potentials,
    ...snap.structureNodes,
  ].map((e) => e.id);
  const gen = createSequentialIdGenerator(prefix);
  const fresh = old.map(() => gen()).reverse();
  const map = new Map(old.map((id, i) => [id, fresh[i] ?? id]));
  const re = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
  const text = JSON.stringify(snap).replace(re, (id) => map.get(id) ?? id);
  const next = JSON.parse(text) as DocumentSnapshot;
  const byId = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
    [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return must(
    createDocumentState({
      ...next,
      pages: byId(next.pages),
      pageObjects: byId(next.pageObjects),
      devices: byId(next.devices),
      projectSymbols: byId(next.projectSymbols),
      potentials: byId(next.potentials),
      structureNodes: byId(next.structureNodes),
    }),
  );
}

/** Alle Seitenobjekte um (dx, dy) verschoben (Symbole, Knoten, Verbinder, Knickpunkte, freie Enden). */
function moveAll(state: DocumentState, dx: number, dy: number): DocumentState {
  const shift = (p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y + dy });
  const changes: EntityChange[] = [];
  for (const o of state.pageObjects.values()) {
    let after: PageObject | null = null;
    switch (o.kind) {
      case 'symbol':
      case 'junction':
      case 'potentialConnector':
      case 'continuation':
        after = { ...o, position: shift(o.position) };
        break;
      case 'wire':
        after = {
          ...o,
          vertices: o.vertices.map(shift),
          from: o.from.type === 'free' ? { type: 'free', point: shift(o.from.point) } : o.from,
          to: o.to.type === 'free' ? { type: 'free', point: shift(o.to.point) } : o.to,
        };
        break;
      default:
        break;
    }
    if (after !== null) changes.push({ kind: 'pageObject', id: o.id, before: o, after });
  }
  return must(applyChangeSet(state, { changes }));
}

/** Netzliste ohne lageabhängige Teile (Knoten ohne Betriebsmittel, Namen `~<Seite>@x,y`). */
function withoutPositions(file: NetlistFile): string {
  const strip = <T extends { position?: unknown }>(n: T) => ({ ...n, position: undefined });
  return serializeNetlist({
    ...file,
    nets: file.nets
      .map((n) => ({
        ...n,
        name: /^~[^:]*@/.test(n.name) ? '~@' : n.name,
        nodes: n.nodes.map(strip),
      }))
      .sort((a, b) => {
        const x = JSON.stringify(a);
        const y = JSON.stringify(b);
        return x < y ? -1 : x > y ? 1 : 0;
      }),
    unconnected: file.unconnected.map(strip),
  });
}

describe('Verbindungsmodell – Property-Test (T3-4)', () => {
  it('Engine = vollständige Berechnung nach jedem Schritt; Invarianten; Verschieben und ID-Neuvergabe', () => {
    const rng = createRng(20_261_220);
    const starts: DocumentState[] = [
      must(createDocumentState(buildGoldenWiringDocument())),
      ...CIRCUITS.map(circuitState),
    ];
    let steps = 0;
    const sequences = 300;
    for (let seq = 0; seq < sequences; seq++) {
      let state = starts[seq % starts.length] ?? starts[0];
      if (state === undefined) throw new Error('kein Start');
      const engine = createConnectivityEngine(state);
      expect(dump(engine.get())).toBe(dump(computeConnectivity(state)));
      const gen = createSequentialIdGenerator(`property-${String(seq)}`);
      const length = rng.int(3, 8);
      for (let i = 0; i < length; i++) {
        const cs = rng.bool(0.2)
          ? (extraChangeSet(state, rng, steps) ?? generateRandomChangeSet(state, rng, gen))
          : generateRandomChangeSet(state, rng, gen);
        const next = applyChangeSet(state, cs);
        if (!next.ok) continue;
        state = next.value;
        engine.update(state, rng.bool(0.05) ? null : cs);
        steps++;
        // Abfrage nicht nach jedem Schritt: mehrere Änderungen zwischen zwei Abfragen müssen sich addieren.
        if (rng.bool(0.25) && i < length - 1) continue;
        const full = computeConnectivity(state);
        expect(dump(engine.get()), `Folge ${String(seq)}, Schritt ${String(i)}`).toBe(dump(full));
        checkInvariants(state, full);
      }
      if (seq % 10 === 0) {
        const text = serializeNetlist(netlistOf(state));
        expect(serializeNetlist(netlistOf(renewIds(state, `renew-${String(seq)}`)))).toBe(text);
        expect(withoutPositions(netlistOf(moveAll(state, 400, 800)))).toBe(
          withoutPositions(netlistOf(state)),
        );
      }
    }
    expect(steps).toBeGreaterThan(1000);
  });

  it('Testschaltungen: Verschieben aller Objekte und ID-Neuvergabe ändern die Netzliste nicht', () => {
    for (const c of CIRCUITS) {
      const state = circuitState(c);
      const text = serializeNetlist(netlistOf(state));
      expect(text).toBe(c.netlistText);
      expect(serializeNetlist(netlistOf(moveAll(state, -400, 1200))), c.name).toBe(text);
      expect(serializeNetlist(netlistOf(renewIds(state, c.name))), c.name).toBe(text);
    }
  });
});
