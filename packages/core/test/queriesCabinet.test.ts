import { describe, expect, it } from 'vitest';
import type {
  Box,
  ChangeSet,
  DocumentSnapshot,
  DocumentState,
  EntityChange,
  EntityId,
  PageQueries,
} from '../src/index';
import {
  applyChangeSet,
  approximateTextMetrics,
  createDocumentState,
  createPageQueries,
  ProjectSettingsId,
} from '../src/index';
import { byId, golden, ids, mm, onSurface, remount } from './cabinet/fixture';
import { def, must } from './helpers';

const M = approximateTextMetrics;
const WIDE = '00000000-0000-4000-8000-0000000000f2';

const stateOf = (change: Partial<DocumentSnapshot> = {}): DocumentState =>
  must(createDocumentState({ ...golden.snapshot, ...change }));

const object = (state: DocumentState, id: EntityId) => def(state.pageObjects.get(id));
const inside = (q: PageQueries, box: Box): readonly EntityId[] =>
  q.selectInBox(ids.page, box, 'inside');

/**
 * The incrementally updated index must hold exactly the bounds a fresh one computes, and they must have
 * changed (otherwise the case would prove nothing).
 */
function expectRefreshed(
  start: DocumentState,
  viewId: EntityId,
  change: (state: DocumentState) => EntityChange,
): void {
  const q = createPageQueries(start, M);
  const before = q.getBounds(object(start, viewId));
  expect(inside(q, before)).toContain(viewId);
  const delta: ChangeSet = { changes: [change(start)] };
  const next = must(applyChangeSet(start, delta));
  q.update(next, delta);
  const fresh = createPageQueries(next, M).getBounds(object(next, viewId));
  expect(fresh).not.toEqual(before);
  expect(inside(q, fresh)).toContain(viewId);
  expect(
    inside(q, {
      minX: fresh.minX + 1,
      minY: fresh.minY + 1,
      maxX: fresh.maxX - 1,
      maxY: fresh.maxY - 1,
    }),
  ).not.toContain(viewId);
}

/** Change of one existing entity; `before` must be the object held by the state. */
function update(
  kind: EntityChange['kind'],
  before: object,
  patch: Record<string, unknown>,
): EntityChange {
  const id = (before as { readonly id?: string }).id ?? ProjectSettingsId;
  return { kind, id, before, after: { ...before, ...patch } } as unknown as EntityChange;
}

const NoDimensions = { width: null, height: null, depth: null };
const plate = ids.views.plate;
const base = stateOf();
const device = (code: string): EntityId => def(ids.devices[code]);
const strip = def(base.getStripByDevice(device('X1')));

/** -X1 far right of the plate: every change of its width moves the right edge of the view. */
const farStrip = {
  cabinetPlacements: remount(golden.snapshot, {
    X1: { type: 'rail', railId: def(ids.rails['TS3']), offset: mm(900), axisOffset: 0 },
  }),
};

describe('PageQueries with cabinet views', () => {
  it('hits the view inside the surface and on its dimensions, not beside them', () => {
    const q = createPageQueries(base, M);
    const ids5 = (x: number, y: number): readonly EntityId[] =>
      q.hitTest(ids.page, { x, y }, 50).map((h) => h.objectId);
    expect(ids5(mm(150), mm(175))).toEqual([plate]);
    // Below the plate: dimension line of the overall width.
    expect(ids5(mm(110), 20_000)).toEqual([plate]);
    expect(ids5(mm(200), mm(20))).toEqual([]);
    expect(
      q.selectInBox(ids.page, { minX: 15_900, minY: 5000, maxX: 17_000, maxY: 6000 }, 'intersect'),
    ).toEqual([plate]);
    // Only the insertion point of the surface is not enough for `inside`.
    expect(inside(q, { minX: 5900, minY: 4400, maxX: 6100, maxY: 4600 })).toEqual([]);
  });

  it('follows the cabinet (title)', () => {
    expectRefreshed(base, plate, (s) =>
      update('cabinet', def(s.cabinets.get(ids.cabinet)), { name: 'W'.repeat(64) }),
    );
  });

  it('follows the surface', () => {
    expectRefreshed(base, plate, (s) =>
      update('cabinetSurface', def(s.cabinetSurfaces.get(ids.surfaces.plate)), { width: mm(600) }),
    );
  });

  it('follows a rail', () => {
    expectRefreshed(base, plate, (s) =>
      update('cabinetRail', def(s.cabinetRails.get(def(ids.rails['TS1']))), { length: mm(900) }),
    );
  });

  it('follows a duct', () => {
    expectRefreshed(base, plate, (s) =>
      update('cabinetDuct', def(s.cabinetDucts.get(def(ids.ducts['KK2']))), { length: mm(900) }),
    );
  });

  it('follows a placement', () => {
    expectRefreshed(base, plate, (s) =>
      update('cabinetPlacement', def(s.getPlacementByDevice(device('K1'))), {
        mount: onSurface('plate', 900, 100),
      }),
    );
  });

  it('follows a device (designation below a small free standing part)', () => {
    const start = stateOf({
      cabinetPlacements: remount(golden.snapshot, { P1: onSurface('door', 700, 100) }),
    });
    expectRefreshed(start, ids.views.door, (s) =>
      update('device', def(s.devices.get(device('P1'))), { productCode: 'P12345678' }),
    );
  });

  it('follows an article', () => {
    expectRefreshed(base, plate, (s) =>
      update('article', def(s.articles.get(def(ids.articles['BWN-HS-325']))), {
        dimensions: { width: mm(900), height: mm(80), depth: mm(70) },
      }),
    );
  });

  it('follows an article assignment', () => {
    const template = def(base.articles.get(def(ids.articles['BWN-HS-325'])));
    const start = stateOf({
      articles: byId([
        ...golden.snapshot.articles,
        {
          ...template,
          id: WIDE,
          orderNumber: 'BWN-WIDE',
          dimensions: { width: mm(900), height: mm(80), depth: mm(70) },
        },
      ]),
    });
    expectRefreshed(start, plate, (s) => {
      const [assignmentId] = s.getAssignmentIds({ kind: 'device', id: device('Q1') });
      return update('articleAssignment', def(s.articleAssignments.get(def(assignmentId))), {
        articleId: WIDE,
      });
    });
  });

  it('follows a terminal strip (a device turns into an empty strip)', () => {
    const start = stateOf({
      cabinetPlacements: remount(golden.snapshot, { Q1: onSurface('plate', 900, 100) }),
    });
    // A new, empty strip takes the fallback terminal width instead of the article width.
    expectRefreshed(start, plate, () => ({
      kind: 'terminalStrip',
      id: WIDE,
      before: null,
      after: { ...strip, id: WIDE, deviceId: device('Q1') },
    }));
  });

  it('follows a strip entry', () => {
    const start = stateOf(farStrip);
    const entry = def(
      start
        .getStripEntryIds(strip.id)
        .map((id) => def(start.stripEntries.get(id)))
        .find((e) => e.kind === 'terminal'),
    );
    const other = def(
      [...start.terminalTypes.values()].find((t) => t.name === 'Durchgangsklemme 2,5 mm²'),
    );
    expectRefreshed(start, plate, (s) =>
      update('stripEntry', def(s.stripEntries.get(entry.id)), { terminalTypeId: other.id }),
    );
  });

  it('follows a terminal type (width without article width)', () => {
    const start = stateOf({
      ...farStrip,
      articles: golden.snapshot.articles.map((a) =>
        a.orderNumber === 'BWN-DK-4' ? { ...a, dimensions: NoDimensions } : a,
      ),
    });
    const type = def(
      [...start.terminalTypes.values()].find((t) => t.name === 'Durchgangsklemme 4 mm²'),
    );
    expectRefreshed(start, plate, (s) =>
      update('terminalType', def(s.terminalTypes.get(type.id)), { width: mm(30) }),
    );
  });

  it('follows the cabinet settings (fallback width)', () => {
    const start = stateOf({
      ...farStrip,
      cabinetPlacements: remount(golden.snapshot, { Q1: onSurface('plate', 900, 100) }),
      articles: golden.snapshot.articles.map((a) =>
        a.orderNumber === 'BWN-HS-325' ? { ...a, dimensions: NoDimensions } : a,
      ),
    });
    expectRefreshed(start, plate, (s) =>
      update('settings', s.settings, {
        cabinet: { ...s.settings.cabinet, fallbackWidth: mm(100) },
      }),
    );
  });
});
