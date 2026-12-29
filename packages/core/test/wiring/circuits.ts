import { computeConnectivity, createBridge, resolvePotentialPaths } from '../../src/index';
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
