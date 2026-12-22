import { createPage, ok, updateLayer } from '@ecad/core';
import { buildGoldenCabinet, createSequentialIdGenerator } from '@ecad/core/test-support';
import {
  BuiltinIds,
  type Camera,
  type ClipboardPayload,
  type Command,
  type DisplayItem,
  type DocumentState,
  type EcadDocumentApi,
  type EcadError,
  type EntityChange,
  type EntityId,
  type EntityKind,
  type OverlayState,
  type PageDisplayList,
  type PageRenderer,
  type RenderStats,
  type Vec2,
  type Viewport,
} from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { ClipboardStore } from '../clipboard/ClipboardStore';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { EditorController, type CabinetViewTarget } from './EditorController';

/**
 * M8 T9 (ADR 0047): Schrankansichten im Seiteneditor – neu zeichnen bei Modelländerungen je
 * Entitätsart, Einfügen, Doppelklick, Zwischenablage, Drehen, Bemaßung.
 */

const ViewW = 1000;
const ViewH = 800;
const Center = { x: 21_000, y: 14_850 };
const Scale = 0.01;
const ProjectId = '00000000-0000-4000-8000-0000000000aa';

/** Flächen auf dem Blatt (1:5): Platte bei (60, 45) mm, 100 × 140 mm. */
const InPlate = { x: 11_000, y: 11_000 };
const Outside = { x: 3_000, y: 26_000 };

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

async function setup() {
  const { snapshot, ids } = buildGoldenCabinet();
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
  const renderer = new FakeRenderer();
  const errors: EcadError[] = [];
  const opened: CabinetViewTarget[] = [];
  const frames: (() => void)[] = [];
  const clipboard = new ClipboardStore();
  const project = {
    projectId: ProjectId,
    name: 'Test',
    description: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    modifiedAt: '2026-01-01T00:00:00.000Z',
    createdWithAppVersion: '0.0.0',
  };
  const controller = new EditorController({
    adapter,
    renderer,
    clipboard,
    getContext: () => ({ projectInfo: project, translate: (k) => k, language: 'de' }),
    callbacks: {
      promptText: () => Promise.resolve(null),
      onError: (e) => errors.push(e),
      onOpenCabinet: (target) => opened.push(target),
    },
    requestFrame: (cb) => frames.push(cb),
  });
  controller.attach();
  controller.setViewport(ViewW, ViewH, 1);
  controller.setPage(ids.page);
  const state = (): DocumentState => {
    const s = adapter.state;
    if (s === null) throw new Error('kein Dokument');
    return s;
  };
  const px = (p: Vec2) => renderer.pageToScreen(p);
  return {
    ids,
    adapter,
    renderer,
    controller,
    clipboard,
    errors,
    opened,
    state,
    click: (p: Vec2): void => {
      controller.pointerDown({ ...px(p), button: 0, shift: false });
      controller.pointerUp({ ...px(p), button: 0 });
    },
    move: (p: Vec2): void => {
      controller.pointerMove(px(p));
    },
    doubleClick: (p: Vec2): void => {
      controller.doubleClick(px(p));
    },
    status: () => {
      for (const cb of frames.splice(0)) cb();
      return controller.getStatus();
    },
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** Darstellung der beiden Ansichten im zuletzt gezeichneten Stand. */
function viewItems(s: Setup): Map<EntityId, string> {
  const current = new Map<EntityId, string>();
  const apply = (items: readonly DisplayItem[]): void => {
    for (const i of items) {
      if (i.source.type === 'object') current.set(i.source.objectId, JSON.stringify(i.commands));
    }
  };
  apply(s.renderer.lists.at(-1)?.items ?? []);
  for (const u of s.renderer.updates) apply(u.changed);
  return new Map(
    [s.ids.views.plate, s.ids.views.door].map((id) => [id, current.get(id) ?? ''] as const),
  );
}

/** Ändert genau eine Entität (ohne fachlichen Befehl), wie es jeder Befehl am Ende auch tut. */
function change(kind: EntityKind, pick: (state: DocumentState) => object, patch: object): Command {
  return {
    labelKey: 'commands.moveObjects',
    prepare: ({ state }) => {
      const before = pick(state) as { readonly id: string };
      const entity = { kind, id: before.id, before, after: { ...before, ...patch } };
      return ok({ changes: [entity as unknown as EntityChange] });
    },
  };
}

function first<T>(map: ReadonlyMap<EntityId, T>, test: (v: T) => boolean = () => true): T {
  const found = [...map.values()].find(test);
  if (found === undefined) throw new Error('Entität fehlt');
  return found;
}

describe('EditorController M8: Ansicht folgt dem Modell', () => {
  it('zeigt beide Ansichten der Aufbauplanseite', async () => {
    const s = await setup();
    for (const commands of viewItems(s).values()) expect(commands).not.toBe('');
  });

  const cases: readonly [EntityKind, (s: Setup) => Command, boolean][] = [
    ['cabinet', () => change('cabinet', (st) => first(st.cabinets), { name: 'Neu' }), true],
    [
      'cabinetSurface',
      (s) =>
        change('cabinetSurface', (st) => st.cabinetSurfaces.get(s.ids.surfaces.plate) ?? {}, {
          name: 'Platte neu',
        }),
      true,
    ],
    [
      'cabinetRail',
      (s) =>
        change('cabinetRail', (st) => st.cabinetRails.get(s.ids.rails['TS1'] ?? '') ?? {}, {
          length: 40_000,
        }),
      true,
    ],
    [
      'cabinetDuct',
      (s) =>
        change('cabinetDuct', (st) => st.cabinetDucts.get(s.ids.ducts['KK1'] ?? '') ?? {}, {
          name: 'KK9',
        }),
      true,
    ],
    [
      'cabinetPlacement',
      (s) =>
        change(
          'cabinetPlacement',
          (st) => st.cabinetPlacements.get(s.ids.placements['K2'] ?? '') ?? {},
          { mount: { type: 'rail', railId: s.ids.rails['TS2'], offset: 30_000, axisOffset: 0 } },
        ),
      true,
    ],
    [
      'device',
      (s) =>
        change('device', (st) => st.devices.get(s.ids.devices['K1'] ?? '') ?? {}, {
          productCode: 'K7',
        }),
      true,
    ],
    [
      'article',
      (s) =>
        change('article', (st) => st.articles.get(s.ids.articles['BWN-SC-9-24'] ?? '') ?? {}, {
          dimensions: { width: 6_000, height: 7_800, depth: 9_000 },
        }),
      true,
    ],
    [
      'articleAssignment',
      (s) =>
        change(
          'articleAssignment',
          (st) => first(st.articleAssignments, (a) => a.articleId === s.ids.articles['BWN-HS-325']),
          { articleId: s.ids.articles['BWN-ZB-1'] },
        ),
      true,
    ],
    ['terminalStrip', () => change('terminalStrip', (st) => first(st.terminalStrips), {}), false],
    ['stripEntry', () => change('stripEntry', (st) => first(st.stripEntries), {}), false],
    [
      'terminalType',
      () => change('terminalType', (st) => first(st.terminalTypes), { name: 'x' }),
      false,
    ],
    [
      'structureNode',
      () =>
        change('structureNode', (st) => first(st.structureNodes, (n) => n.code === 'S1'), {
          code: 'S9',
        }),
      false,
    ],
  ];

  for (const [kind, command, visible] of cases) {
    it(`zeichnet nach einer Änderung an ${kind} neu, auch ohne Änderung auf der Seite`, async () => {
      const s = await setup();
      const before = viewItems(s);
      const lists = s.renderer.lists.length;
      const updates = s.renderer.updates.length;
      const result = s.adapter.execute(command(s));
      expect(result.ok ? null : result.error).toBeNull();
      const rebuilt = new Set(
        s.renderer.updates
          .slice(updates)
          .flatMap((u) => u.changed)
          .map((i) => (i.source.type === 'object' ? i.source.objectId : '')),
      );
      if (s.renderer.lists.length === lists) {
        expect(rebuilt.has(s.ids.views.plate)).toBe(true);
        expect(rebuilt.has(s.ids.views.door)).toBe(true);
      }
      if (visible) expect([...viewItems(s).values()]).not.toEqual([...before.values()]);
      // Undo stellt die Darstellung wieder her.
      s.controller.undo();
      expect(viewItems(s)).toEqual(before);
    });
  }

  it('zeichnet nach geänderten Einstellungen neu (Ersatzmaße)', async () => {
    const s = await setup();
    const lists = s.renderer.lists.length;
    const result = s.adapter.execute({
      labelKey: 'commands.setCabinetSettings',
      prepare: ({ state }) =>
        ok({
          changes: [
            {
              kind: 'settings',
              id: 'settings',
              before: state.settings,
              after: { ...state.settings, defaultTextHeight: 400 },
            } as unknown as EntityChange,
          ],
        }),
    });
    expect(result.ok).toBe(true);
    expect(s.renderer.lists.length).toBeGreaterThan(lists);
  });
});

describe('EditorController M8: Ansicht bearbeiten', () => {
  const viewsOf = (s: Setup) =>
    [...s.state().pageObjects.values()].filter((o) => o.kind === 'cabinetView');

  it('fügt per Vorschau und Klick ein, wählt aus, verschiebt und löscht; Esc bricht ab', async () => {
    const s = await setup();
    expect(s.controller.startCabinetView(s.ids.surfaces.door, 10)).toBe(true);
    s.move(Outside);
    expect(s.status().placingCabinetView).toBe(true);
    expect(s.renderer.overlay?.preview.length).toBeGreaterThan(0);
    s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    expect(s.status().placingCabinetView).toBe(false);
    expect(viewsOf(s)).toHaveLength(2);

    s.controller.startCabinetView(s.ids.surfaces.door, 10);
    s.click({ x: 30_000, y: 21_000 });
    expect(s.status().placingCabinetView).toBe(false);
    const [id] = s.controller.getSelectionIds();
    const added = s.state().pageObjects.get(id ?? '');
    expect(added).toMatchObject({ kind: 'cabinetView', scale: 10 });

    s.controller.keyDown({ key: 'ArrowRight', shift: false, ctrl: false });
    const moved = s.state().pageObjects.get(id ?? '');
    expect(moved?.kind === 'cabinetView' && added?.kind === 'cabinetView').toBe(true);
    if (moved?.kind === 'cabinetView' && added?.kind === 'cabinetView') {
      expect(moved.position.x).toBeGreaterThan(added.position.x);
    }
    s.controller.deleteSelection();
    expect(viewsOf(s)).toHaveLength(2);
    expect(s.errors).toEqual([]);
  });

  it('meldet bei Doppelklick irgendwo in der Fläche Schrank und Fläche', async () => {
    const s = await setup();
    s.doubleClick(InPlate);
    expect(s.opened).toEqual([
      {
        cabinetId: s.ids.cabinet,
        surfaceId: s.ids.surfaces.plate,
        objectId: s.ids.views.plate,
      },
    ]);
    s.doubleClick(Outside);
    expect(s.opened).toHaveLength(1);
  });

  it('lehnt Drehen und Spiegeln mit verständlicher Meldung ab', async () => {
    const s = await setup();
    s.click(InPlate);
    s.controller.keyDown({ key: 'r', shift: false, ctrl: false });
    s.controller.keyDown({ key: 'm', shift: false, ctrl: false });
    expect(s.errors.map((e) => e.params?.['reason'])).toEqual([
      'cabinet.notTransformable',
      'cabinet.notTransformable',
    ]);
  });

  it('Leertaste beim Ziehen meldet den Fehler, das Verschieben läuft weiter', async () => {
    const s = await setup();
    const position = () => {
      const view = s.state().pageObjects.get(s.ids.views.plate);
      return view?.kind === 'cabinetView' ? view.position : null;
    };
    const before = position();
    const from = s.renderer.pageToScreen(InPlate);
    s.controller.pointerDown({ ...from, button: 0, shift: false });
    s.move({ x: InPlate.x + 1_000, y: InPlate.y });
    s.controller.keyDown({ key: ' ', shift: false, ctrl: false });
    s.move({ x: InPlate.x + 2_000, y: InPlate.y });
    s.controller.pointerUp({ ...from, button: 0 });
    expect(s.errors).toHaveLength(1);
    expect(position()?.x).toBe((before?.x ?? 0) + 2_000);
  });

  it('legt mit dem Bemaßungswerkzeug in einer Ansicht nichts an und zeigt den Hinweis', async () => {
    const s = await setup();
    const count = s.state().pageObjects.size;
    s.controller.setTool('dimension');
    s.click(InPlate);
    expect(s.status().notice).toEqual({ key: 'cabinet.editor.noDimensionInView' });
    expect(s.status().toolPoints).toBe(0);
    // zweiter Messpunkt in der Ansicht zählt ebenfalls nicht
    s.click(Outside);
    s.click(InPlate);
    expect(s.status().toolPoints).toBe(1);
    s.click({ x: Outside.x + 2_000, y: Outside.y });
    s.click({ x: Outside.x + 1_000, y: Outside.y - 1_000 });
    expect(s.state().pageObjects.size).toBe(count + 1);
  });

  it('sperrt der Layer „cabinet“, bleibt die Ansicht liegen', async () => {
    const s = await setup();
    s.adapter.execute(updateLayer(BuiltinIds.layers.cabinet, { locked: true }));
    s.controller.startCabinetView(s.ids.surfaces.door, 10);
    s.click(Outside);
    expect(s.errors).toHaveLength(1);
    expect(viewsOf(s)).toHaveLength(2);
  });
});

describe('EditorController M8: Zwischenablage', () => {
  const payloadFrom = (s: Setup): ClipboardPayload => {
    s.click(InPlate);
    expect(s.controller.copy()).toBe(true);
    const payload = s.clipboard.get();
    if (payload === null) throw new Error('nichts kopiert');
    return payload;
  };
  const count = (s: Setup): number => s.state().pageObjects.size;

  it('fügt eine Ansicht im selben Projekt auf einer neuen Seite ein, ohne Hinweis', async () => {
    const s = await setup();
    payloadFrom(s);
    s.adapter.execute(createPage({ title: 'Zweite' }));
    const page = [...s.state().pages.values()].find((p) => p.title === 'Zweite');
    s.controller.setPage(page?.id ?? null);
    const before = count(s);
    expect(s.controller.startPaste()).toBe(true);
    s.click(Outside);
    await Promise.resolve();
    expect(count(s)).toBe(before + 1);
    expect(s.status().notice).toBeNull();
  });

  it('meldet weggelassene Ansichten eines anderen Projekts schon vor dem Einfügen', async () => {
    const s = await setup();
    const payload = payloadFrom(s);
    s.clipboard.set({ ...payload, sourceProjectId: 'anderes-projekt' });
    const before = count(s);
    s.controller.startPaste();
    expect(s.status().notice).toEqual({ key: 'cabinet.editor.viewsDropped', count: 1 });
    // nichts übrig: keine Vorschau, kein Einfügen
    expect(s.status().pasting).toBe(false);
    s.click(Outside);
    expect(count(s)).toBe(before);
  });
});
