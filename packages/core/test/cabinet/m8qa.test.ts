import { describe, expect, it } from 'vitest';
import type {
  CabinetPlacement,
  Command,
  DocumentSnapshot,
  DocumentState,
  EntityId,
} from '../../src/index';
import {
  checkCabinetPlacement,
  computeCabinetLayout,
  computeCabinetWiring,
  computeConnections,
  computeConnectivity,
  createDocumentEditor,
  createDocumentState,
  deleteCabinet,
  deleteDevices,
  deleteStructureNode,
  deleteSurface,
  layoutCabinetView,
  removeParts,
  approximateTextMetrics,
} from '../../src/index';
import { buildGoldenPlc, createSequentialIdGenerator } from '../../src/test-support/index';
import { canon, must } from '../helpers';
import {
  byId,
  deviceId,
  golden,
  ids,
  mm,
  onRail,
  placementId,
  remount,
  stateWith,
} from './fixture';

/** M8 T11 (QA): edge cases of the cabinet layout. */

const wiringOf = (state: DocumentState) =>
  computeCabinetWiring(
    state,
    computeConnections(state, computeConnectivity(state)),
    computeCabinetLayout(state),
  );

const viewsOf = (state: DocumentState) =>
  [...state.pageObjects.values()].flatMap((o) => (o.kind === 'cabinetView' ? [o] : []));

const drawn = (state: DocumentState) =>
  viewsOf(state).map((v) =>
    layoutCabinetView(state, v, { metrics: approximateTextMetrics, language: 'de' }),
  );

/** `count` copies of -F1 (with its article), placed by `mountOf`. */
function withCopies(
  s: DocumentSnapshot,
  count: number,
  mountOf: (i: number) => CabinetPlacement['mount'],
): Partial<DocumentSnapshot> & { readonly placementIds: readonly EntityId[] } {
  const template = s.devices.find((d) => d.id === deviceId('F1'));
  const assignment = s.articleAssignments.find((a) => a.owner.id === deviceId('F1'));
  if (template === undefined || assignment === undefined) throw new Error('fixture');
  const id = (kind: number, i: number): string =>
    `00000000-0000-4000-8000-9${String(kind)}${String(i).padStart(10, '0')}`;
  const indices = Array.from({ length: count }, (_, i) => i);
  return {
    devices: byId([
      ...s.devices,
      ...indices.map((i) => ({ ...template, id: id(1, i), productCode: `F${String(100 + i)}` })),
    ]),
    articleAssignments: byId([
      ...s.articleAssignments,
      ...indices.map((i) => ({
        ...assignment,
        id: id(2, i),
        owner: { kind: 'device' as const, id: id(1, i) },
      })),
    ]),
    cabinetPlacements: byId([
      ...s.cabinetPlacements,
      ...indices.map((i) => ({
        id: id(3, i),
        deviceId: id(1, i),
        mount: mountOf(i),
        clearance: null,
      })),
    ]),
    placementIds: indices.map((i) => id(3, i)),
  };
}

/** Placements that no collision finding names. */
function uncovered(state: DocumentState, placements: readonly EntityId[]): EntityId[] {
  const named = new Set(
    computeCabinetLayout(state)
      .issues.filter((i) => i.code === 'overlap' || i.code === 'clearance')
      .flatMap((i) => i.parts.map((p) => p.id)),
  );
  return placements.filter((p) => !named.has(p));
}

describe('many stacked parts (ADR 0048, at most 20 partners per part)', () => {
  const stacked = (count: number) => {
    let placements: readonly EntityId[] = [];
    const state = stateWith((s) => {
      const { placementIds, ...rest } = withCopies(s, count, () => onRail('TS2', 500));
      placements = placementIds;
      return rest;
    });
    return { state, placements };
  };

  it('up to 21 parts on one spot: every part has a finding', () => {
    const { state, placements } = stacked(21);
    expect(uncovered(state, placements)).toEqual([]);
  });

  /**
   * FINDING (cabinet-layout, packages/core/src/cabinet/check.ts `take`): the pair is dropped if EITHER part
   * already has 20 partners. In a stack of 22 the first 21 fill each other up, the 22nd gets no finding.
   */
  it.fails('22 parts on one spot: every part has a finding', () => {
    const { state, placements } = stacked(22);
    expect(uncovered(state, placements)).toEqual([]);
  });

  /** Same cause for the drag preview: the dropped part gets no red marker. */
  it.fails('preview: a part dropped onto a stack of 21 is reported', () => {
    const { state } = stacked(21);
    const rail = ids.rails['TS2'] ?? '';
    const preview = checkCabinetPlacement(state, [deviceId('F1')], {
      type: 'rail',
      railId: rail,
      offset: mm(500),
      axisOffset: 0,
    });
    expect(preview.issues.map((i) => i.code)).toContain('overlap');
  });

  it('500 parts on one spot stay linear in the number of findings', () => {
    const { state } = stacked(500);
    const overlaps = computeCabinetLayout(state).issues.filter((i) => i.code === 'overlap');
    expect(overlaps.length).toBeGreaterThan(0);
    expect(overlaps.length).toBeLessThanOrEqual(500 * 10);
  });
});

describe('project without cabinet', () => {
  const state = must(createDocumentState(buildGoldenPlc().snapshot));

  it('has no items, findings, wires or views', () => {
    const layout = computeCabinetLayout(state);
    expect(layout.items).toEqual([]);
    expect(layout.issues).toEqual([]);
    expect(wiringOf(state).cabinets.size).toBe(0);
  });
});

describe('empty cabinet', () => {
  it('without surfaces: only "not placed", empty wiring', () => {
    const state = stateWith((s) => ({
      cabinetSurfaces: [],
      cabinetRails: [],
      cabinetDucts: [],
      cabinetPlacements: [],
      pageObjects: s.pageObjects.filter((o) => o.kind !== 'cabinetView'),
    }));
    const layout = computeCabinetLayout(state);
    expect(new Set(layout.issues.map((i) => i.code))).toEqual(new Set(['notPlaced']));
    expect(layout.issues).toHaveLength(14);
    const cabinet = wiringOf(state).cabinets.get(ids.cabinet);
    expect(cabinet?.ducts).toEqual([]);
    expect(cabinet?.wires.every((w) => w.estimatedLength === null)).toBe(true);
  });

  it('empty surfaces are drawn with title and finite coordinates', () => {
    const state = stateWith(() => ({
      cabinetRails: [],
      cabinetDucts: [],
      cabinetPlacements: [],
    }));
    for (const layout of drawn(state)) {
      expect(layout.graphics.some((g) => g.kind === 'text' && g.text.includes('1:5'))).toBe(true);
      expect(Object.values(layout.bounds).every(Number.isInteger)).toBe(true);
      expect(JSON.stringify(layout.graphics)).not.toMatch(/null,"y"|NaN/);
    }
  });
});

describe('vertical rails', () => {
  it('a turned terminal rail keeps lengths, order and fill', () => {
    const state = stateWith((s) => ({
      cabinetRails: s.cabinetRails.map((r) =>
        r.id === ids.rails['TS3']
          ? { ...r, orientation: 'vertical' as const, position: { x: mm(440), y: mm(230) } }
          : r,
      ),
    }));
    const layout = computeCabinetLayout(state);
    const strip = layout.itemByDevice.get(deviceId('X1'));
    expect(strip?.rotation).toBe(90_000);
    expect(strip && strip.box.maxY - strip.box.minY).toBe(4_850);
    const cabinet = wiringOf(state).cabinets.get(ids.cabinet);
    const internal = cabinet?.wires.filter((w) => w.kind === 'wire') ?? [];
    expect(internal).toHaveLength(25);
    for (const w of internal) {
      expect(w.lengthStatus).toBe('estimated');
      expect(w.estimatedLength).toBeGreaterThan(0);
      expect((w.estimatedLength ?? 1) % 1_000).toBe(0);
    }
    for (const duct of cabinet?.ducts ?? []) expect(Number.isFinite(duct.fillPermille)).toBe(true);
  });
});

describe('devices without any article dimensions', () => {
  const state = stateWith(() => ({ articles: [], articleAssignments: [] }));

  it('every placed part uses fallbacks, is marked, and no overlap is an error', () => {
    const layout = computeCabinetLayout(state);
    expect(layout.items).toHaveLength(14);
    for (const item of layout.items) expect(item.size.missing).toContain('depth');
    const missing = layout.issues.filter((i) => i.code === 'sizeMissing');
    // Terminal strips keep a width from the terminal type, but no height.
    expect(missing).toHaveLength(14);
    expect(layout.issues.filter((i) => i.code === 'overlap' && i.severity === 'error')).toEqual([]);
    const texts = drawn(state).flatMap((l) =>
      l.graphics.flatMap((g) => (g.kind === 'text' ? [g.text] : [])),
    );
    expect(texts.filter((t) => t.endsWith(' ?'))).toHaveLength(14);
    expect(wiringOf(state).cabinets.get(ids.cabinet)?.wires.length).toBeGreaterThan(0);
  });
});

describe('delete chains with undo and redo', () => {
  it('device, rail, part, surface, cabinet, location: each step is undone and redone exactly', () => {
    const editor = createDocumentEditor(must(createDocumentState(golden.snapshot)), {
      generateId: createSequentialIdGenerator('m8qa'),
      now: () => 0,
      undoLimit: 100,
    });
    const location = golden.snapshot.cabinets[0]?.locationNodeId ?? '';
    const refused = editor.execute(deleteStructureNode(location));
    expect(refused.ok).toBe(false);

    const commands: readonly Command[] = [
      deleteDevices([deviceId('F1'), deviceId('X2')]),
      removeParts([{ type: 'rail', id: ids.rails['TS1'] ?? '' }]),
      removeParts([{ type: 'placement', id: placementId('K1') }]),
      deleteSurface(ids.surfaces.door),
      deleteCabinet(ids.cabinet),
    ];
    const states = [canon(editor.getState())];
    for (const command of commands) {
      must(editor.execute(command));
      states.push(canon(editor.getState()));
    }
    const end = editor.getState();
    expect(end.cabinets.size + end.cabinetSurfaces.size + end.cabinetRails.size).toBe(0);
    expect(end.cabinetDucts.size + end.cabinetPlacements.size + viewsOf(end).length).toBe(0);
    expect(computeCabinetLayout(end).issues).toEqual([]);

    for (let i = commands.length - 1; i >= 0; i--) {
      must(editor.undo());
      expect(canon(editor.getState())).toBe(states[i]);
    }
    for (let i = 1; i <= commands.length; i++) {
      must(editor.redo());
      expect(canon(editor.getState())).toBe(states[i]);
    }
  });
});

describe('umlauts and special characters', () => {
  const name = 'Schränk „Ü“ & <ß> "; =1+1 µ²';
  const state = stateWith((s) => ({
    cabinets: s.cabinets.map((c) => ({ ...c, name })),
    cabinetRails: s.cabinetRails.map((r) => ({ ...r, name: `Schiene Ä ${r.name}` })),
    cabinetDucts: s.cabinetDucts.map((d) => ({ ...d, name: `Kanal Ö ${d.name}` })),
    cabinetPlacements: remount(s, {}),
  }));

  it('are kept in title and labels (product codes allow no umlauts)', () => {
    const texts = drawn(state).flatMap((l) =>
      l.graphics.flatMap((g) => (g.kind === 'text' ? [g.text] : [])),
    );
    expect(texts).toContain(`${name} – Montageplatte  1:5`);
    expect(texts.some((t) => t.startsWith('Kanal Ö KK1'))).toBe(true);
  });
});
