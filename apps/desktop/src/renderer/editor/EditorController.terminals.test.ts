import {
  createCableType,
  createdEntityIds,
  createPage,
  deleteCores,
  drawWire,
  ok,
  updateCableType,
  updateCore,
  updateEntry,
  CableTypePresets,
} from '@ecad/core';
import { buildEmptySnapshot, buildGoldenTerminalCable, createSequentialIdGenerator } from '@ecad/core/test-support';
import type {
  Camera,
  DisplayItem,
  DocumentSnapshot,
  EcadDocumentApi,
  EcadError,
  EntityId,
  OverlayState,
  PageDisplayList,
  PageRenderer,
  RenderStats,
  Vec2,
  Viewport,
} from '@ecad/core/contracts';
import { createSymbolCatalog } from '@ecad/symbols';
import { describe, expect, it } from 'vitest';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { EditorController, type CableDefinitionPlacedEvent } from './EditorController';

/**
 * M5 T10: Bearbeitung von Klemmen und Kabeln in der Zeichenfläche – inkrementelle Aktualisierung bei
 * Kabel-/Kabeltyp-/Ader-/Klemmenänderungen, Werkzeug „Kabeldefinitionslinie“, Klemme mit Leistenwahl
 * platzieren, lose Klemmen in der Auswahl.
 */

const ViewW = 1000;
const ViewH = 800;
const Center = { x: 21_000, y: 14_850 };
const Scale = 0.01;

class FakeRenderer implements PageRenderer {
  camera: Camera = { center: Center, scale: Scale };
  viewport: Viewport = { width: ViewW, height: ViewH, devicePixelRatio: 1 };
  overlay: OverlayState | null = null;
  lists: PageDisplayList[] = [];
  updates: { changed: readonly DisplayItem[]; removed: readonly EntityId[] }[] = [];
  setDisplayList(list: PageDisplayList): void {
    this.lists.push(list);
  }
  updateItems(changed: readonly DisplayItem[], removed: readonly EntityId[]): void {
    this.updates.push({ changed, removed });
  }
  setInteracting(): void {
    // nicht benötigt
  }
  setLayers(): void {
    // nicht benötigt
  }
  setCamera(camera: Camera): void {
    this.camera = camera;
  }
  getCamera(): Camera {
    return this.camera;
  }
  setViewport(viewport: Viewport): void {
    this.viewport = viewport;
  }
  setViewOptions(): void {
    // nicht benötigt
  }
  setOverlay(overlay: OverlayState): void {
    this.overlay = overlay;
  }
  screenToPage(p: Vec2): Vec2 {
    return {
      x: this.camera.center.x + (p.x - this.viewport.width / 2) / this.camera.scale,
      y: this.camera.center.y + (p.y - this.viewport.height / 2) / this.camera.scale,
    };
  }
  pageToScreen(p: Vec2): Vec2 {
    return {
      x: this.viewport.width / 2 + (p.x - this.camera.center.x) * this.camera.scale,
      y: this.viewport.height / 2 + (p.y - this.camera.center.y) * this.camera.scale,
    };
  }
  visibleBox() {
    return { minX: 0, minY: 0, maxX: 42_000, maxY: 29_700 };
  }
  zoomToFit(): void {
    this.camera = { center: Center, scale: Scale };
  }
  requestRender(): void {
    // nicht benötigt
  }
  getStats(): RenderStats {
    return {} as RenderStats;
  }
  dispose(): void {
    // nicht benötigt
  }
}

const info = {
  projectId: '00000000-0000-4000-8000-0000000000aa',
  name: 'Test',
  description: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  modifiedAt: '2026-01-01T00:00:00.000Z',
  createdWithAppVersion: '0.0.0',
};

async function setup(snapshot: DocumentSnapshot, withPage = false) {
  const api = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(snapshot)),
    applyChanges: (request: { baseRevision: number }) =>
      Promise.resolve(ok({ revision: request.baseRevision + 1 })),
    flushCompleted: () => Promise.resolve(ok(null)),
  } as unknown as EcadDocumentApi;
  const adapter = new DocumentAdapter({
    api,
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
    onError: () => undefined,
  });
  await adapter.load();
  if (withPage) adapter.execute(createPage({ title: 'S1' }));
  const renderer = new FakeRenderer();
  const errors: EcadError[] = [];
  const placedLines: CableDefinitionPlacedEvent[] = [];
  const frames: (() => void)[] = [];
  const controller = new EditorController({
    adapter,
    renderer,
    getContext: () => ({ projectInfo: info, translate: (k) => k, language: 'de' }),
    callbacks: {
      promptText: () => Promise.resolve(null),
      onError: (e) => errors.push(e),
      onCableDefinitionPlaced: (e) => placedLines.push(e),
    },
    requestFrame: (cb) => frames.push(cb),
  });
  controller.attach();
  controller.setViewport(ViewW, ViewH, 1);
  return {
    adapter,
    renderer,
    controller,
    errors,
    placedLines,
    flushFrames: () => {
      for (const cb of frames.splice(0)) cb();
    },
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const px = (pageX: number, pageY: number) => ({
  x: ViewW / 2 + (pageX - Center.x) * Scale,
  y: ViewH / 2 + (pageY - Center.y) * Scale,
});

const click = (s: Setup, pageX: number, pageY: number): void => {
  const p = px(pageX, pageY);
  s.controller.pointerDown({ ...p, button: 0, shift: false });
  s.controller.pointerUp({ ...p, button: 0 });
};

const move = (s: Setup, pageX: number, pageY: number): void => {
  s.controller.pointerMove(px(pageX, pageY));
};

function state(s: Setup) {
  const st = s.adapter.state;
  if (st === null) throw new Error('kein Dokument');
  return st;
}

/** IDs der Kabeldefinitionslinien der aktuellen Seite. */
function definitionIds(s: Setup): EntityId[] {
  const st = state(s);
  return [...st.pageObjects.values()]
    .filter((o) => o.kind === 'cableDefinition' && o.pageId === s.controller.pageId)
    .map((o) => o.id);
}

/** Objekt-IDs, die die letzte inkrementelle Aktualisierung neu gebaut hat. */
function lastUpdated(s: Setup): Set<EntityId> {
  return new Set(
    (s.renderer.updates.at(-1)?.changed ?? []).map((i) =>
      i.source.type === 'object' ? i.source.objectId : '',
    ),
  );
}

describe('EditorController M5: inkrementelle Aktualisierung bei Kabeln und Klemmen', () => {
  it('Aderbezeichnung ändern → nur die Kabeldefinitionslinie des Kabels neu, kein Neuaufbau', async () => {
    const { snapshot, ids } = buildGoldenTerminalCable();
    const s = await setup(snapshot);
    const st = state(s);
    const w1 = st.cables.get(ids.cables['W1'] ?? '');
    if (w1 === undefined) throw new Error('W1 fehlt');
    const [lineId] = definitionIds(s);
    expect(lineId).toBeDefined();
    const lists = s.renderer.lists.length;
    const coreId = st.getCableCoreIds(w1.id)[0] ?? '';
    expect(s.adapter.execute(updateCore(coreId, { designation: '9' })).ok).toBe(true);
    expect(s.renderer.lists.length).toBe(lists);
    expect(lastUpdated(s).has(lineId ?? '')).toBe(true);
    // Ader löschen (nicht zugeordnete Ader gibt es bei W1 nicht → Zuordnung fällt weg): Linie aus `previous`
    const updates = s.renderer.updates.length;
    expect(s.adapter.execute(deleteCores([coreId])).ok).toBe(true);
    expect(s.renderer.lists.length).toBe(lists);
    expect(s.renderer.updates.length).toBeGreaterThan(updates);
    expect(lastUpdated(s).has(lineId ?? '')).toBe(true);
  });

  it('Kabeltyp umbenennen → Linien der Kabel dieses Typs neu, kein Neuaufbau', async () => {
    const { snapshot, ids } = buildGoldenTerminalCable();
    const s = await setup(snapshot);
    const st = state(s);
    const w1 = st.cables.get(ids.cables['W1'] ?? '');
    if (w1?.cableTypeId === null || w1 === undefined) throw new Error('W1 ohne Typ');
    const lists = s.renderer.lists.length;
    expect(
      s.adapter.execute(updateCableType(w1.cableTypeId, { name: 'Motorleitung neu' })).ok,
    ).toBe(true);
    expect(s.renderer.lists.length).toBe(lists);
    const [lineId] = definitionIds(s);
    expect(lastUpdated(s).has(lineId ?? '')).toBe(true);
  });

  it('Klemme umbenennen → ihre Darstellungen auf der Seite neu, kein Neuaufbau', async () => {
    const { snapshot, ids } = buildGoldenTerminalCable();
    const s = await setup(snapshot);
    const st = state(s);
    const stripId = ids.strips['X1'] ?? '';
    const entryId =
      st.getStripEntryIds(stripId).find((id) => {
        const e = st.stripEntries.get(id);
        return e?.kind === 'terminal' && e.name === '1';
      }) ?? '';
    const usage = st.getStripEntryUsage(entryId).map((u) => u.objectId);
    expect(usage.length).toBeGreaterThan(0);
    const lists = s.renderer.lists.length;
    expect(s.adapter.execute(updateEntry(entryId, { kind: 'terminal', name: '11' })).ok).toBe(
      true,
    );
    expect(s.renderer.lists.length).toBe(lists);
    const updated = lastUpdated(s);
    for (const id of usage) {
      if (state(s).pageObjects.get(id)?.pageId === s.controller.pageId) {
        expect(updated.has(id)).toBe(true);
      }
    }
  });
});

describe('EditorController M5: Werkzeug Kabeldefinitionslinie', () => {
  async function threeWires() {
    const s = await setup(buildEmptySnapshot({ sessionId: 's1' }), true);
    const pageId = s.controller.pageId ?? '';
    const colors = [null, null, 'GNYE'] as const;
    [10_000, 10_400, 10_800].forEach((x, i) => {
      const r = s.adapter.execute(
        drawWire({
          pageId,
          from: { type: 'free', point: { x, y: 4_000 } },
          to: { type: 'free', point: { x, y: 16_000 } },
          vertices: [],
          attributes: { color: colors[i] ?? null },
        }),
      );
      if (!r.ok) throw new Error(JSON.stringify(r.error));
    });
    const preset = CableTypePresets.find((p) => p.name === 'Anschlussleitung 3G1,5');
    if (preset === undefined) throw new Error('Vorlage fehlt');
    const created = s.adapter.execute(createCableType(preset));
    if (!created.ok) throw new Error(created.error.code);
    const typeId = createdEntityIds(created.value, 'cableType')[0] ?? '';
    return { s, pageId, typeId };
  }

  it('Vorschau zeigt gekreuzte Leitungen mit Ader, Absetzen ordnet zu und meldet „x von n“', async () => {
    const { s, typeId } = await threeWires();
    expect(
      s.controller.startCableDefinition({
        cable: {
          type: 'new',
          device: { functionNodeId: null, locationNodeId: null },
          cableTypeId: typeId,
        },
        strategy: 'byColor',
      }),
    ).toBe(true);
    expect(s.controller.tool).toBe('cableDefinition');
    click(s, 9_600, 10_000);
    move(s, 11_200, 10_000);
    s.flushFrames();
    expect(s.controller.getStatus().cableLine).toEqual({ crossed: 3, assignable: 3 });
    const texts = (s.renderer.overlay?.preview ?? [])
      .filter((c) => c.op === 'text')
      .map((c) => (c.op === 'text' ? c.text : ''));
    expect(texts).toEqual(['BN', 'BU', 'GNYE']);
    click(s, 11_200, 10_000);
    expect(s.errors).toEqual([]);
    expect(s.placedLines).toHaveLength(1);
    expect(s.placedLines[0]).toMatchObject({ crossed: 3, assigned: 3 });
    expect(s.controller.tool).toBe('select');
    const st = state(s);
    const cores = [...st.pageObjects.values()]
      .filter((o) => o.kind === 'wire')
      .map((w) => (w.kind === 'wire' && w.cableCoreId !== undefined ? st.cableCores.get(w.cableCoreId)?.designation : null));
    expect(cores.sort()).toEqual(['BN', 'BU', 'GNYE']);
    expect(definitionIds(s)).toHaveLength(1);
    // Ein Undo-Schritt nimmt Linie, Kabel und Zuordnung zurück
    s.controller.undo();
    expect(state(s).cables.size).toBe(0);
    expect(definitionIds(s)).toHaveLength(0);
  });

  it('nach Reihenfolge: alle drei Leitungen bekommen eine Ader; Esc bricht ab, zweites Esc beendet', async () => {
    const { s, typeId } = await threeWires();
    s.controller.startCableDefinition({
      cable: {
        type: 'new',
        device: { functionNodeId: null, locationNodeId: null },
        cableTypeId: typeId,
      },
      strategy: 'byOrder',
    });
    click(s, 9_600, 10_000);
    move(s, 11_200, 10_000);
    s.flushFrames();
    expect(s.controller.getStatus().cableLine).toEqual({ crossed: 3, assignable: 3 });
    s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    expect(s.controller.tool).toBe('cableDefinition');
    s.flushFrames();
    expect(s.controller.getStatus().cableLine).toBeNull();
    s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    expect(s.controller.tool).toBe('select');
    expect(definitionIds(s)).toHaveLength(0);
  });
});

describe('EditorController M5: Klemme mit Leistenwahl platzieren, lose Klemmen', () => {
  const catalog = createSymbolCatalog();
  const terminalSource = () => {
    const lib = catalog.libraries()[0];
    const def = lib === undefined ? undefined : catalog.getSymbol(lib.libraryId, 'terminal');
    if (lib === undefined || def === undefined) throw new Error('Klemmensymbol fehlt');
    return {
      type: 'library' as const,
      libraryId: lib.libraryId,
      libraryVersion: lib.version,
      connectionGrid: lib.connectionGrid,
      definition: def,
    };
  };

  it('neue Leiste: zwei Klicks → eine Leiste mit Klemmen 1, 2 zwischen den Endwinkeln; je Klick ein Undo-Schritt', async () => {
    const s = await setup(buildEmptySnapshot({ sessionId: 's1' }), true);
    s.controller.startPlacement({
      source: terminalSource(),
      device: 'auto',
      strip: {
        target: {
          type: 'new',
          kind: 'terminalStrip',
          device: { functionNodeId: null, locationNodeId: null },
        },
      },
    });
    for (const x of [10_000, 12_000]) {
      move(s, x, 10_000);
      click(s, x, 10_000);
    }
    expect(s.errors).toEqual([]);
    const st = state(s);
    expect(st.terminalStrips.size).toBe(1);
    const [strip] = [...st.terminalStrips.values()];
    const names = st.getStripEntryIds(strip?.id ?? '').map((id) => {
      const e = st.stripEntries.get(id);
      return e?.kind === 'accessory' ? `[${e.accessory}]` : e?.name;
    });
    expect(names).toEqual(['[endBracket]', '1', '2', '[endBracket]']);
    s.controller.cancel();
    s.controller.undo();
    expect(state(s).terminalStrips.size).toBe(1);
    expect(
      [...state(s).pageObjects.values()].filter((o) => o.kind === 'symbol'),
    ).toHaveLength(1);
  });

  it('lose Klemme (ohne Leistenzuordnung) erscheint in selectionInfo().looseTerminalIds', async () => {
    const s = await setup(buildEmptySnapshot({ sessionId: 's1' }), true);
    s.controller.startPlacement({ source: terminalSource(), device: 'auto' });
    move(s, 10_000, 10_000);
    click(s, 10_000, 10_000);
    s.controller.cancel();
    const [symbol] = [...state(s).pageObjects.values()].filter((o) => o.kind === 'symbol');
    s.controller.select([symbol?.id ?? '']);
    expect(s.controller.selectionInfo().looseTerminalIds).toEqual([symbol?.id]);
  });
});
