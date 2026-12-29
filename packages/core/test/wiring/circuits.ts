import {
  computeConnectivity,
  createBridge,
  resolveBridgedConnections,
  resolvePotentialPaths,
} from '../../src/index';
import { createStripJoinKey, stripSideOf } from '../../src/connectivity/strip';
import type { DocumentState, SymbolInstanceObject } from '../../src/index';
import { must } from '../helpers';
import {
  atConnector,
  atPin,
  click,
  connector,
  draw,
  placed,
  put,
  terminalCommand,
  wires,
} from './placementHelpers';
import type { Bench } from './placementHelpers';

/** Alltägliche Schaltungen für die Regressions-, Vollständigkeits- und Zufallstests (Raster 800). */

export const Phases = ['L1', 'L2', 'L3'] as const;

/**
 * Leiter mit mehr als einem Potenzial, unabhängig vom Programm nachgerechnet: die Netze der Netzliste,
 * verbunden über alle Durchgänge in beliebiger Richtung.
 */
export function shortedConductors(state: DocumentState): number {
  const model = computeConnectivity(state);
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    for (let p = parent.get(r); p !== undefined && p !== r; p = parent.get(r)) r = p;
    return r;
  };
  const key = (objectId: string, connectionId: string): string => {
    const net = model.netOfPin(objectId, connectionId);
    return net === undefined ? `${objectId} ${connectionId}` : `n${String(net.index)}`;
  };
  for (const o of state.pageObjects.values()) {
    if (o.kind !== 'symbol') continue;
    const definition = state.projectSymbols.get(o.symbolId)?.definition;
    if (definition === undefined) continue;
    for (const [a, b] of resolvePotentialPaths(definition)) {
      const x = find(key(o.id, a));
      const y = find(key(o.id, b));
      if (x !== y) parent.set(x, y);
    }
  }
  const potentials = new Map<string, Set<string>>();
  for (const net of model.nets) {
    const root = find(`n${String(net.index)}`);
    const set = potentials.get(root) ?? new Set<string>();
    potentials.set(root, set);
    for (const id of net.potentialIds) set.add(id);
  }
  return [...potentials.values()].filter((s) => s.size > 1).length;
}

/** Leitergraph eines Zustands: Netze (bzw. Brückengruppen ohne Netz) und Schaltglieder dazwischen. */
function switchGraph(state: DocumentState) {
  const model = computeConnectivity(state);
  const loose = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    for (let p = loose.get(r); p !== undefined && p !== r; p = loose.get(r)) r = p;
    return r;
  };
  const join = (a: string, b: string): void => {
    const x = find(a);
    const y = find(b);
    if (x !== y) loose.set(x, y);
  };
  const stripJoin = createStripJoinKey(state);
  const symbols = [...state.pageObjects.values()].flatMap((o) => {
    if (o.kind !== 'symbol') return [];
    const definition = state.projectSymbols.get(o.symbolId)?.definition;
    return definition === undefined ? [] : [{ o, definition }];
  });
  // Anschlüsse ohne Netz: Brücken im Symbol und in der Leiste verbinden sie trotzdem.
  const raw = (objectId: string, connectionId: string): string => {
    const net = model.netOfPin(objectId, connectionId);
    return net === undefined ? `${objectId} ${connectionId}` : `n${String(net.index)}`;
  };
  for (const { o, definition } of symbols) {
    for (const group of resolveBridgedConnections(definition)) {
      for (const id of group) join(raw(o.id, id), raw(o.id, group[0] ?? id));
    }
    for (const [id, ref] of Object.entries(o.stripAssignments ?? {})) {
      const key = stripJoin(ref, stripSideOf(definition, o.stripAssignments, id));
      if (key !== null) join(raw(o.id, id), key);
    }
  }
  const node = (objectId: string, connectionId: string): string =>
    find(raw(objectId, connectionId));
  const switches = new Map<string, readonly [string, string]>();
  for (const { o, definition } of symbols) {
    for (const [a, b] of resolvePotentialPaths(definition)) {
      switches.set(`${o.id} ${a} ${b}`, [node(o.id, a), node(o.id, b)]);
    }
  }
  const direct = new Map<string, Set<string>>();
  const netNodes = new Map<number, string>();
  for (const net of model.nets) {
    const key = find(`n${String(net.index)}`);
    netNodes.set(net.index, key);
    const set = direct.get(key) ?? new Set<string>();
    direct.set(key, set);
    for (const id of net.potentialIds) set.add(id);
  }
  return { switches, direct, node };
}

/**
 * Unabhängige Gegenprobe zur Potenzialregel: jeder Weg zwischen zwei Potenzialen, den es `after` gibt, muss mit
 * denselben Schaltgliedern schon `before` bestanden haben. `closed`: Schaltglieder, die der Schritt dauerhaft
 * schließt (Löschen und Leitung schließen). Liefert die neuen Wege.
 */
export function newPaths(
  before: DocumentState,
  after: DocumentState,
  closed: (switchId: string) => boolean = () => false,
): string[] {
  const old = switchGraph(before);
  const now = switchGraph(after);
  const name = (id: string): string => after.potentials.get(id)?.name ?? '';
  /** Ein Anschluss je Netz von `after`, um dasselbe Netz `before` wiederzufinden. */
  const connectedBefore = (used: ReadonlySet<string>, p: string, q: string): boolean => {
    const parent = new Map<string, string>();
    const find = (k: string): string => {
      let r = k;
      for (let u = parent.get(r); u !== undefined && u !== r; u = parent.get(r)) r = u;
      return r;
    };
    for (const [id, [a, b]] of old.switches) {
      if (!used.has(id) && !closed(id)) continue;
      const x = find(a);
      const y = find(b);
      if (x !== y) parent.set(x, y);
    }
    const potentials = new Map<string, Set<string>>();
    for (const [key, set] of old.direct) {
      const root = find(key);
      const all = potentials.get(root) ?? new Set<string>();
      potentials.set(root, all);
      for (const id of set) all.add(id);
    }
    return [...potentials.values()].some((s) => s.has(p) && s.has(q));
  };
  const found = new Set<string>();
  for (const [start, potentials] of now.direct) {
    for (const p of potentials) {
      let budget = 4_000;
      const walk = (node: string, seen: Set<string>, used: Set<string>): void => {
        if (budget-- <= 0 || found.size > 0) return;
        const here = now.direct.get(node);
        for (const q of here ?? []) {
          if (q !== p && !connectedBefore(used, p, q)) found.add(`${name(p)}-${name(q)}`);
        }
        // Ein Weg endet am nächsten Potenzial; was dahinter liegt, beginnt dort.
        if (used.size > 0 && here !== undefined && here.size > 0) return;
        for (const [id, [a, b]] of now.switches) {
          const next = a === node ? b : b === node ? a : null;
          if (next === null || seen.has(next)) continue;
          walk(next, new Set([...seen, next]), new Set([...used, id]));
        }
      };
      walk(start, new Set([start]), new Set());
    }
  }
  return [...found];
}

function supply(b: Bench, x: number, y = 1_000): string[] {
  return Phases.map((name, i) => connector(b, name, x + 800 * i, y, 'down'));
}

const three = [1, 2, 3] as const;

export interface Reversing {
  readonly k1: SymbolInstanceObject;
  readonly k2: SymbolInstanceObject;
  readonly motor: SymbolInstanceObject;
}

/** Wendeschaltung: zwei Schütze parallel an L1–L3, beim zweiten L1 und L3 getauscht. Von Hand gezeichnet. */
export function reversingStarter(b: Bench, x = 4_000): Reversing {
  const lines = supply(b, x);
  const k1 = put(b, 'contactor.main.3p', x, 4_000);
  const k2 = put(b, 'contactor.main.3p', x + 3_200, 4_000);
  const motor = put(b, 'motor.3ph', x, 8_000);
  for (const i of three) {
    const top = `c${String(2 * i - 1)}`;
    const bottom = `c${String(2 * i)}`;
    draw(b, atConnector(lines[i - 1] ?? ''), atPin(k1, top));
    draw(b, atPin(k1, top), atPin(k2, top));
    draw(b, atPin(k1, bottom), atPin(motor, `c${String(i)}`));
    draw(b, atPin(k2, bottom), atPin(motor, `c${String(4 - i)}`));
  }
  return { k1, k2, motor };
}

/** Stern-Dreieck: Netzschütz, Dreieckschütz und Sternschütz am Motor mit sechs Klemmen. */
export function starDelta(b: Bench, x = 4_000): void {
  const lines = supply(b, x);
  const main = put(b, 'contactor.main.3p', x, 4_000);
  const delta = put(b, 'contactor.main.3p', x + 3_200, 4_000);
  const star = put(b, 'contactor.main.3p', x + 6_400, 4_000);
  const motor = put(b, 'motor.3ph.6', x, 8_000);
  for (const i of three) {
    const top = `c${String(2 * i - 1)}`;
    const bottom = `c${String(2 * i)}`;
    draw(b, atConnector(lines[i - 1] ?? ''), atPin(main, top));
    draw(b, atPin(main, top), atPin(delta, top));
    draw(b, atPin(main, bottom), atPin(motor, `c${String(i)}`));
    draw(b, atPin(delta, bottom), atPin(motor, `c${String(4 + (i % 3))}`));
    draw(b, atPin(star, top), atPin(motor, `c${String(i + 3)}`));
  }
  draw(b, atPin(star, 'c2'), atPin(star, 'c4'));
  draw(b, atPin(star, 'c4'), atPin(star, 'c6'));
}

/** Neuer, getrennter Motorabgang per Klick: Potenziale, Sicherung, Schütz, Motor. Liefert die neuen Leitungen. */
export function newFeeder(b: Bench, x: number): number {
  const before = wires(b.state()).length;
  Phases.forEach((name, i) => connector(b, name, x + 800 * i, 1_000, 'down', { auto: true }));
  click(b, 'fuse.3p', x, 3_000);
  click(b, 'contactor.main.3p', x, 6_000);
  click(b, 'motor.3ph', x, 9_000);
  return wires(b.state()).length - before;
}

/** Zwei in der Leiste gebrückte, noch unverdrahtete Klemmen nebeneinander bei `y`. */
export function bridgedTerminals(b: Bench, x: number, y: number): void {
  const first = placed(b, terminalCommand(b, x, y));
  const second = placed(b, terminalCommand(b, x + 800, y));
  const entryOf = (o: SymbolInstanceObject): string => o.stripAssignments?.['c1']?.entryId ?? '';
  const stripId = b.state().stripEntries.get(entryOf(first))?.stripId ?? '';
  must(
    b.editor.execute(
      createBridge({
        stripId,
        level: 1,
        kind: 'plugIn',
        entryIds: [entryOf(first), entryOf(second)],
      }),
    ),
  );
}
