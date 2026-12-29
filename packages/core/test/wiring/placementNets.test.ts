import { describe, expect, it } from 'vitest';
import {
  addCores,
  computeConnectivity,
  createCable,
  createPage,
  drawWire,
  findWiringNotices,
  getAnchorCandidates,
  numberWires,
  setWireCore,
  updateSettings,
  updateWires,
  wirePlacedObjects,
  wirePoints,
} from '../../src/index';
import type { ChangeSet, DocumentState, WireEndTarget } from '../../src/index';
import { computePartialNets } from '../../src/connectivity/region';
import { createRng, createSequentialIdGenerator } from '../../src/test-support/index';
import type { Rng } from '../../src/test-support/index';
import { must } from '../helpers';
import {
  bench,
  connector,
  continuation,
  placeCommand,
  put,
  terminalCommand,
  wires,
} from './placementHelpers';
import type { Bench } from './placementHelpers';

/**
 * M13: Der Befehl rechnet nach dem Verdrahten nur die berührten Netze neu. Er muss dasselbe ergeben wie die
 * volle Rechnung (Nummern, Adern, Hinweise), auch mit Netzen über mehrere Seiten, Unterbrechungsstellen,
 * Potenzialen und Leisten.
 */

const Columns = [4_000, 4_800, 5_600] as const;
const Rows = [2_000, 3_600, 5_200, 6_800] as const;
const Parts = ['terminal', 'terminal.double', 'contact.no', 'contactor.main.3p', 'coil.contactor'];

function anchor(b: Bench, rng: Rng): WireEndTarget | null {
  const state = b.state();
  const all = state
    .getPageObjectIds(b.pageId)
    .flatMap((id) => getAnchorCandidates(state, id))
    .map((c) => c.end);
  return all.length === 0 ? null : rng.pick(all);
}

function draw(b: Bench, rng: Rng): void {
  const from = anchor(b, rng);
  let to = anchor(b, rng);
  const own = wires(b.state()).filter((w) => w.pageId === b.pageId);
  if (own.length > 0 && rng.bool(0.4)) {
    const wire = rng.pick(own);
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
  b.editor.execute(drawWire({ pageId: b.pageId, from, to }));
}

/** Gerade Leitung mit freien Enden: dort trifft das Einsetzen sicher. */
function upright(b: Bench, rng: Rng): void {
  const x = rng.pick(Columns);
  b.editor.execute(
    drawWire({
      pageId: b.pageId,
      from: { type: 'free', point: { x, y: 1_000 } },
      to: rng.bool(0.5) ? (anchor(b, rng) ?? free(x)) : free(x),
    }),
  );
}
const free = (x: number): WireEndTarget => ({ type: 'free', point: { x, y: 9_000 } });

function scene(seed: number): { b: Bench; rng: Rng; pages: Bench[] } {
  const rng = createRng(seed);
  const first = bench(`n${String(seed)}`);
  must(first.editor.execute(createPage({ title: 'Zwei' })));
  const pages = [...first.state().pages.keys()].map((pageId) => ({ ...first, pageId }));
  const { wires: settings } = first.state().settings;
  must(
    first.editor.execute(
      updateSettings({
        wires: {
          ...settings,
          numbering: {
            ...settings.numbering,
            mode: rng.bool(0.8) ? 'perNet' : 'perWire',
            numberOnDraw: rng.bool(0.4),
          },
        },
      }),
    ),
  );
  for (const page of pages) {
    for (let i = rng.int(1, 4); i > 0; i--) {
      const x = rng.pick(Columns);
      const y = rng.pick([800, 8_400] as const);
      const direction = y === 800 ? 'down' : 'up';
      const roll = rng.int(0, 3);
      if (roll === 0) connector(page, rng.pick(['24V', '0V']), x, y, direction);
      else if (roll === 1) continuation(page, rng.pick(['Q', 'R']), x, y, direction);
      else if (roll === 2) page.editor.execute(terminalCommand(page, x + 2_400, y));
      else put(page, rng.pick(['lamp', 'contact.no']), x, y);
    }
    for (let i = rng.int(1, 3); i > 0; i--) upright(page, rng);
    for (let i = rng.int(0, 4); i > 0; i--) draw(page, rng);
  }
  if (rng.bool(0.7)) {
    first.editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'all' }));
  }
  for (const w of wires(first.state())) {
    if (rng.bool(0.15)) {
      const number = rng.pick(['5', '24V', '']);
      first.editor.execute(updateWires([w.id], { attributes: { number } }));
    }
  }
  if (rng.bool(0.5)) {
    must(
      first.editor.execute(
        createCable({
          device: { functionNodeId: null, locationNodeId: null },
          cableTypeId: null,
        }),
      ),
    );
    const cableId = [...first.state().cables.keys()][0] ?? '';
    const core = (designation: string) => ({
      designation,
      color: null,
      crossSection: null,
      role: 'conductor' as const,
    });
    must(first.editor.execute(addCores(cableId, [core('1'), core('2')], null)));
    const cores = [...first.state().cableCores.keys()];
    for (const w of wires(first.state())) {
      if (rng.bool(0.4)) first.editor.execute(setWireCore(w.id, rng.pick(cores)));
    }
  }
  return { b: first, rng, pages };
}

/** Netze als Gruppen von Objekt-IDs samt Potenzialen. */
function partition(state: DocumentState, netOf: (id: string) => object | undefined): string[] {
  const groups = new Map<object, string[]>();
  for (const o of state.pageObjects.values()) {
    if (o.kind !== 'wire' && o.kind !== 'continuation' && o.kind !== 'potentialConnector') continue;
    const net = netOf(o.id);
    if (net === undefined) continue;
    const list = groups.get(net) ?? [];
    list.push(o.id);
    groups.set(net, list);
  }
  return [...groups.entries()]
    .map(([net, ids]) => {
      const { potentialIds } = net as { potentialIds: readonly string[] };
      return `${ids.sort().join(',')} | ${potentialIds.join(',')}`;
    })
    .sort();
}

describe('Teilrechnung der Netze = volle Rechnung', () => {
  it('computePartialNets über alles ergibt dieselben Netze', () => {
    for (let seed = 0; seed < 150; seed++) {
      const { b } = scene(seed);
      const state = b.state();
      const full = computeConnectivity(state);
      const objects = [...state.pageObjects.values()];
      const partial = computePartialNets(state, {
        wireIds: objects.filter((o) => o.kind === 'wire').map((o) => o.id),
        connectorIds: objects
          .filter((o) => o.kind === 'continuation' || o.kind === 'potentialConnector')
          .map((o) => o.id),
        pins: full.nets.flatMap((n) => n.pins),
      });
      expect(
        partition(state, (id) => partial.netOfObject(id)),
        `seed ${String(seed)}`,
      ).toEqual(partition(state, (id) => full.netOfObject(id)));
    }
  });

  it('600 Seiten: Befehl mit Teilrechnung wie mit voller Rechnung', { timeout: 110_000 }, () => {
    let split = 0;
    let cleared = 0;
    let released = 0;
    for (let seed = 0; seed < 600; seed++) {
      const { rng, pages } = scene(1_000 + seed);
      for (let i = 0; i < 4; i++) {
        const b = rng.pick(pages);
        const before = b.state();
        const key = rng.pick(Parts);
        const x = rng.pick(Columns);
        const y = rng.pick(Rows);
        const command =
          rng.bool(0.15) && before.terminalStrips.size > 0
            ? terminalCommand(b, x, y, rng.pick([...before.stripEntries.keys()]))
            : placeCommand(b, key, x, y);
        if (!b.editor.execute(command).ok) continue;
        const placed = b.state();
        const objectIds = [...placed.pageObjects.keys()].filter(
          (id) => !before.pageObjects.has(id),
        );
        const input = { objectIds, insertIntoWires: true, autoConnect: rng.bool(0.6) };
        const run = (full: boolean): ChangeSet =>
          must(
            wirePlacedObjects(input, { full }).prepare({
              state: placed,
              generateId: createSequentialIdGenerator(`w${String(seed)}-${String(i)}`),
            }),
          );
        const fast = run(false);
        const whole = run(true);
        expect(fast, `seed ${String(seed)} Klick ${String(i)}`).toEqual(whole);
        const notices = findWiringNotices(placed, fast);
        expect(notices).toEqual(findWiringNotices(placed, whole));
        if (fast.changes.length > 0) split++;
        if (notices.some((n) => n.kind === 'numberCleared')) cleared++;
        if (notices.some((n) => n.kind === 'coreReleased')) released++;
        must(b.editor.execute(wirePlacedObjects(input)));
      }
    }
    expect(split).toBeGreaterThan(300);
    expect(cleared).toBeGreaterThan(50);
    expect(released).toBeGreaterThan(20);
  });
});
