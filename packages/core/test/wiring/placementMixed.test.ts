import { describe, expect, it } from 'vitest';
import {
  deleteAndCloseWires,
  drawWire,
  getAnchorCandidates,
  resolvePotentialPaths,
  wirePoints,
} from '../../src/index';
import type { Command, DocumentState, WireEndTarget } from '../../src/index';
import { createRng } from '../../src/test-support/index';
import type { Rng } from '../../src/test-support/index';
import { bridgedTerminals, newPaths, reversingStarter, starDelta } from './circuits';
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

function anchor(b: Bench, rng: Rng): WireEndTarget | null {
  const state = b.state();
  const all = [...state.pageObjects.values()].flatMap((o) => getAnchorCandidates(state, o.id));
  if (all.length === 0) return null;
  const found = rng.pick(all).end;
  return found;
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

/** Zwei Klemmen, oben und unten an zufällige Anschlüsse der Schaltung gelegt: Lage zum Vorbeiverbinden. */
function taps(b: Bench, rng: Rng): void {
  for (const [y, pin] of [
    [2_000, 'c1'],
    [8_000, 'c2'],
  ] as const) {
    const terminal = put(b, 'terminal', 14_000, y);
    // Anschlüsse der Schaltung: Versorgung oder Motor.
    const sources = [...b.state().pageObjects.values()].filter(
      (o) => o.kind === 'potentialConnector',
    );
    const motor = [...b.state().pageObjects.values()].find(
      (o) => o.kind === 'symbol' && o.position.y === 8_000 && o.position.x === 4_000,
    );
    const from: WireEndTarget =
      y === 2_000 && rng.bool()
        ? { type: 'connector', objectId: rng.pick(sources).id }
        : { type: 'connection', objectId: motor?.id ?? '', connectionId: rng.pick(MotorPins) };
    b.editor.execute(
      drawWire({
        pageId: b.pageId,
        from,
        to: { type: 'connection', objectId: terminal.id, connectionId: pin },
      }),
    );
  }
}

const MotorPins = ['c1', 'c2', 'c3'] as const;

type Kind = 'random' | 'linked' | 'bridged' | 'reversing';
const kindOf = (seed: number): Kind =>
  seed % 5 === 0 ? 'linked' : seed % 7 === 1 ? 'bridged' : seed % 11 === 2 ? 'reversing' : 'random';

function scene(seed: number): { b: Bench; rng: Rng; kind: Kind } {
  const rng = createRng(seed);
  const b = bench(`x${String(seed)}`);
  const kind = kindOf(seed);
  if (kind === 'linked') {
    linkedPair(b, rng);
  } else if (kind === 'bridged') {
    const above = rng.bool();
    bridgedTerminals(b, 4_000, above ? 2_000 : 7_000);
    for (const x of Columns) {
      connector(b, rng.pick(Potentials), x, above ? 9_000 : 1_000, above ? 'up' : 'down');
    }
  } else if (kind === 'reversing') {
    if (rng.bool()) reversingStarter(b);
    else starDelta(b);
    taps(b, rng);
  } else {
    for (const x of Columns) {
      for (const [y, direction] of [
        [1_000, 'down'],
        [9_000, 'up'],
      ] as const) {
        const roll = rng.int(0, 3);
        if (roll <= 1) connector(b, rng.pick(Potentials), x, y, direction);
        else if (roll === 2) {
          const at = y === 1_000 ? y + 600 : y - 1_600;
          put(b, rng.pick(['terminal', 'contact.no']), x, at);
        }
      }
      if (rng.bool(0.3)) placed(b, terminalCommand(b, x + 3_200, 4_000));
    }
    for (let i = rng.int(1, 6); i > 0; i--) drawByHand(b, rng);
  }
  return { b, rng, kind };
}

/** Stelle eines Klicks, passend zur Szene. */
function spot(kind: Kind, rng: Rng): { x: number; y: number } {
  if (kind === 'reversing') {
    return rng.bool(0.6)
      ? { x: 14_000, y: 5_000 }
      : { x: rng.pick([4_000, 7_200, 11_000]), y: rng.pick([2_200, 6_000]) };
  }
  if (kind === 'linked' || kind === 'bridged') return { x: rng.pick(Columns), y: 4_000 };
  const x = rng.pick(Columns) + (rng.bool(0.1) ? 3_200 : 0);
  return { x, y: rng.pick([3_000, 4_000, 6_000] as const) };
}

describe('Zufall mit handgezeichneten Verbindungen, Brücken und Wendeschaltungen', () => {
  it('1500 Seiten: kein Klick und kein Schließen schafft einen neuen Weg zwischen Potenzialen', () => {
    let clicks = 0;
    let changed = 0;
    const failures: string[] = [];
    for (let seed = 0; seed < 1_500; seed++) {
      const { b, rng, kind } = scene(seed);
      for (let i = 0; i < 4; i++) {
        const { x, y } = spot(kind, rng);
        const autoConnect = rng.bool(0.85);
        const command = partCommand(b, rng, x, y);
        // Vergleichsstand: gesetzt, aber nicht verdrahtet.
        if (!b.editor.execute(command).ok) continue;
        const bare = b.state();
        b.editor.undo();
        const count = wires(b.state()).length;
        b.editor.execute(wired(command, { autoConnect }));
        clicks++;
        if (wires(b.state()).length !== count) changed++;
        for (const path of newPaths(bare, b.state())) {
          failures.push(`${String(seed)} ${kind} Klick ${String(i)} ${path}`);
        }
        if (kind === 'random' && rng.bool(0.5)) drawByHand(b, rng);
      }
      const symbols = [...b.state().pageObjects.values()].filter((o) => o.kind === 'symbol');
      if (symbols.length === 0) continue;
      const target = rng.pick(symbols);
      const before = b.state();
      if (!b.editor.execute(deleteAndCloseWires([target.id])).ok) continue;
      const definition = before.projectSymbols.get(target.symbolId)?.definition;
      const passes = definition === undefined ? [] : resolvePotentialPaths(definition);
      const closed = (id: string): boolean =>
        passes.some(([a, c]) => id === `${target.id} ${a} ${c}`);
      for (const path of newPaths(before, b.state(), closed)) {
        failures.push(`${String(seed)} ${kind} Schließen ${path}`);
      }
    }
    expect(failures.slice(0, 12)).toEqual([]);
    expect(clicks).toBeGreaterThan(3_000);
    expect(changed).toBeGreaterThan(300);
  }, 110_000);
});
