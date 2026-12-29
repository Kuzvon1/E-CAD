import { describe, expect, it } from 'vitest';
import {
  computeConnectivity,
  deleteAndCloseWires,
  drawWire,
  getAnchorCandidates,
  resolvePotentialPaths,
  wirePoints,
} from '../../src/index';
import type { Command, DocumentState, WireEndTarget } from '../../src/index';
import { createRng } from '../../src/test-support/index';
import type { Rng } from '../../src/test-support/index';
import {
  bench,
  connector,
  placed,
  placeCommand,
  put,
  terminalCommand,
  wired,
  wires,
} from './placementHelpers';
import type { Bench } from './placementHelpers';

/**
 * Zufall mit handgezeichneten Verbindungen, Knoten, Brücken und Klemmen mit Leistenzuordnung (M13 Review
 * K1, K2): Kein Klick und kein Schließen bringt zwei Potenziale zusammen, auch nicht über Schaltglieder.
 */

const Columns = [4_000, 4_800] as const;
const Potentials = ['24V', '0V'] as const;

/**
 * Leiter mit mehr als einem Potenzial, unabhängig vom Programm nachgerechnet: die Netze der Netzliste,
 * verbunden über alle Durchgänge in beliebiger Richtung.
 */
function shorted(state: DocumentState): number {
  const model = computeConnectivity(state);
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    for (let p = parent.get(r); p !== undefined && p !== r; p = parent.get(r)) r = p;
    return r;
  };
  const join = (a: string, b: string): void => {
    const x = find(a);
    const y = find(b);
    if (x !== y) parent.set(x, y);
  };
  const key = (objectId: string, connectionId: string): string => {
    const net = model.netOfPin(objectId, connectionId);
    return net === undefined ? `${objectId} ${connectionId}` : `n${String(net.index)}`;
  };
  for (const o of state.pageObjects.values()) {
    if (o.kind !== 'symbol') continue;
    const definition = state.projectSymbols.get(o.symbolId)?.definition;
    if (definition === undefined) continue;
    for (const [a, b] of resolvePotentialPaths(definition)) join(key(o.id, a), key(o.id, b));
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

function anchor(b: Bench, rng: Rng): WireEndTarget | null {
  const state = b.state();
  const all = [...state.pageObjects.values()].flatMap((o) => getAnchorCandidates(state, o.id));
  if (all.length === 0) return null;
  const found = rng.pick(all).end;
  return found.type === 'free' ? null : found;
}

/** Von Hand: zwischen zwei Anschlüssen oder mit Abzweig (Knoten) von einer Leitung. */
function drawByHand(b: Bench, rng: Rng): void {
  const from = anchor(b, rng);
  const existing = wires(b.state());
  let to: WireEndTarget | null = anchor(b, rng);
  if (existing.length > 0 && rng.bool(0.35)) {
    const wire = rng.pick(existing);
    const points = wirePoints(b.state(), wire);
    const i = rng.int(0, points.length - 2);
    const p = points[i];
    const q = points[i + 1];
    if (p !== undefined && q !== undefined) {
      const point = { x: Math.round((p.x + q.x) / 2), y: Math.round((p.y + q.y) / 2) };
      to = { type: 'onWire', wireId: wire.id, point };
    }
  }
  if (from === null || to === null) return;
  // Gleiche oder ungültige Anker lehnt der Befehl ab.
  b.editor.execute(drawWire({ pageId: b.pageId, from, to }));
}

const Parts = [
  'terminal',
  'terminal.double',
  'contactor.main.2p',
  'contact.no',
  'fuse.1p',
  'coil.contactor',
  'strip',
] as const;

/** Befehl für ein Teil; `strip` setzt eine Klemmendarstellung, oft zu einer vorhandenen Klemme. */
function partCommand(b: Bench, rng: Rng, x: number, y: number): Command {
  const key = rng.pick(Parts);
  if (key !== 'strip') return placeCommand(b, key, x, y);
  const entries = [...b.state().stripEntries.values()].filter((e) => e.kind === 'terminal');
  const entry = entries.length > 0 && rng.bool(0.7) ? rng.pick(entries).id : undefined;
  return terminalCommand(b, x, y, entry);
}

/** Zwei von Hand verbundene Klemmen auf einer Seite, Potenziale auf der anderen (Lage aus Befund K1). */
function linkedPair(b: Bench, rng: Rng): void {
  const above = rng.bool();
  const [left, right] = Columns.map((x) => put(b, 'terminal', x, above ? 2_000 : 7_000));
  const pin = above ? 'c1' : 'c2';
  b.editor.execute(
    drawWire({
      pageId: b.pageId,
      from: { type: 'connection', objectId: left?.id ?? '', connectionId: pin },
      to: { type: 'connection', objectId: right?.id ?? '', connectionId: pin },
    }),
  );
  for (const x of Columns) {
    connector(b, rng.pick(Potentials), x, above ? 9_000 : 1_000, above ? 'up' : 'down');
  }
}

function scene(seed: number): { b: Bench; rng: Rng } {
  const rng = createRng(seed);
  const b = bench(`x${String(seed)}`);
  if (seed % 5 === 0) {
    linkedPair(b, rng);
    return { b, rng };
  }
  for (const x of Columns) {
    for (const [y, direction] of [
      [1_000, 'down'],
      [9_000, 'up'],
    ] as const) {
      const roll = rng.int(0, 3);
      if (roll <= 1) connector(b, rng.pick(Potentials), x, y, direction);
      else if (roll === 2)
        put(b, rng.pick(['terminal', 'contact.no']), x, y === 1_000 ? y + 600 : y - 1_600);
    }
    if (rng.bool(0.3)) placed(b, terminalCommand(b, x + 3_200, 4_000));
  }
  for (let i = rng.int(1, 6); i > 0; i--) drawByHand(b, rng);
  return { b, rng };
}

describe('Zufall mit handgezeichneten Verbindungen und Leistenklemmen', () => {
  it(
    '1500 Seiten: kein Klick und kein Schließen verbindet zwei Potenziale',
    { timeout: 110_000 },
    () => {
      let clicks = 0;
      let changed = 0;
      for (let seed = 0; seed < 1_500; seed++) {
        const { b, rng } = scene(seed);
        for (let i = 0; i < 5; i++) {
          if (shorted(b.state()) > 0) break;
          const x = rng.pick(Columns) + (rng.bool(0.1) ? 3_200 : 0);
          const y = seed % 5 === 0 ? 4_000 : rng.pick([3_000, 4_000, 6_000] as const);
          const before = wires(b.state()).length;
          const autoConnect = rng.bool(0.8);
          // Die Vergleichsseite ohne Verdrahten: eine Leistenklemme kann schon durch das Setzen verbinden.
          const command = partCommand(b, rng, x, y);
          if (!b.editor.execute(command).ok) continue;
          const bare = shorted(b.state());
          b.editor.undo();
          if (bare > 0) continue;
          b.editor.execute(wired(command, { autoConnect }));
          clicks++;
          if (wires(b.state()).length !== before) changed++;
          expect(shorted(b.state()), `seed ${String(seed)} Klick ${String(i)}`).toBe(0);
          if (rng.bool(0.5)) drawByHand(b, rng);
        }
        if (shorted(b.state()) > 0) continue;
        const symbols = [...b.state().pageObjects.values()].filter((o) => o.kind === 'symbol');
        if (symbols.length === 0) continue;
        b.editor.execute(deleteAndCloseWires([rng.pick(symbols).id]));
        expect(shorted(b.state()), `seed ${String(seed)} Schließen`).toBe(0);
      }
      expect(clicks).toBeGreaterThan(3_000);
      expect(changed).toBeGreaterThan(300);
    },
  );
});
