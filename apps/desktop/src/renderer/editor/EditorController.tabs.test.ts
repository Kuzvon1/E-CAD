/** M15 T7, ADR 0099: je Zeile der Tabelle ein Fall am Controller (ohne React). */
import {
  approximateTextMetrics,
  createPage,
  deleteObjects,
  deletePage,
  getOrderedPages,
  layoutCrossReferences,
  ok,
  revisionCommands,
} from '@ecad/core';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import {
  PageTabLimits,
  type Camera,
  type DisplayItem,
  type EcadDocumentApi,
  type EntityId,
  type OverlayState,
  type PageDisplayList,
  type PageObject,
  type PageRenderer,
  type RenderStats,
  type Vec2,
  type Viewport,
} from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { EditorController } from './EditorController';

const ViewW = 1000;
const ViewH = 800;
const Center = { x: 21_000, y: 14_850 };

class FakeRenderer implements PageRenderer {
  camera: Camera = { center: Center, scale: 0.01 };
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
    this.camera = { center: Center, scale: 0.01 };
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

async function setup() {
  const tabLimit = vi.fn();
  let snapshot = buildGoldenCrossReferenceDocument();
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
  const frames: (() => void)[] = [];
  const errors: unknown[] = [];
  const controller = new EditorController({
    adapter,
    renderer,
    getContext: () => ({ projectInfo: info, translate: (k) => k, language: 'de' }),
    callbacks: {
      promptText: () => Promise.resolve(null),
      onError: (error) => errors.push(error),
      onTabLimit: tabLimit,
    },
    requestFrame: (cb) => frames.push(cb),
  });
  controller.attach();
  controller.setViewport(ViewW, ViewH, 1);
  const state = () => {
    const current = adapter.state;
    if (current === null) throw new Error('kein Projekt');
    return current;
  };
  const pages = getOrderedPages(state()).map((page) => page.id);
  const [first, second, third] = pages;
  if (first === undefined || second === undefined || third === undefined) {
    throw new Error('zu wenige Seiten');
  }
  const open = (): EntityId[] => controller.tabs.tabs.map((tab) => tab.pageId);
  const objectOn = (pageId: EntityId): PageObject => {
    const object = [...state().pageObjects.values()].find(
      (o) => o.pageId === pageId && o.kind === 'symbol',
    );
    if (object === undefined) throw new Error('kein Symbol');
    return object;
  };
  return {
    adapter,
    renderer,
    controller,
    state,
    first,
    second,
    third,
    open,
    objectOn,
    errors,
    tabLimit,
    load: async (next: typeof snapshot) => {
      snapshot = next;
      await adapter.load();
    },
    flushFrames: () => {
      for (const cb of frames.splice(0)) cb();
    },
  };
}

const view: Camera = { center: { x: 1_000, y: 2_000 }, scale: 0.05 };

describe('EditorController: Reiter (ADR 0099)', () => {
  it('Klick im Seitenbaum: im aktiven Reiter; eine offene Seite wird aktiv', async () => {
    const s = await setup();
    expect(s.open()).toEqual([s.first]);
    s.controller.setPage(s.second);
    expect(s.open()).toEqual([s.second]);
    s.controller.openPageInNewTab(s.first);
    s.controller.setPage(s.second);
    expect(s.open()).toEqual([s.second, s.first]);
    expect(s.controller.pageId).toBe(s.second);
  });

  it('neuer Reiter: jeder behält Lage, Vergrößerung und Auswahl', async () => {
    const s = await setup();
    s.renderer.camera = view;
    s.controller.wheel({ x: 500, y: 400, deltaY: -100 });
    const firstView = s.renderer.camera;
    const selected = s.objectOn(s.first).id;
    s.controller.select([selected]);
    s.controller.openPageInNewTab(s.second);
    expect(s.open()).toEqual([s.first, s.second]);
    expect(s.controller.getSelectionIds()).toEqual([]);
    s.controller.stepTab(1);
    expect(s.controller.pageId).toBe(s.first);
    expect(s.renderer.camera).toEqual(firstView);
    expect(s.controller.getSelectionIds()).toEqual([selected]);
    s.flushFrames();
    expect(s.controller.getStatus().tabs.activePageId).toBe(s.first);
  });

  it('Querverweis: Doppelklick im aktiven, mit Strg in einem neuen Reiter', async () => {
    for (const ctrl of [false, true]) {
      const s = await setup();
      const model = s.adapter.crossReferences;
      if (model === null) throw new Error('kein Modell');
      const jump = [...s.state().pageObjects.values()]
        .flatMap(
          (o) =>
            layoutCrossReferences(s.state(), model, o.id, approximateTextMetrics)?.hitRegions.map(
              (region) => ({ from: o, region }),
            ) ?? [],
        )
        .find(({ from, region }) => region.target.pageId !== from.pageId);
      if (jump === undefined) throw new Error('kein Sprung');
      s.controller.setPage(jump.from.pageId);
      const { box } = jump.region;
      s.renderer.camera = { center: { x: box.minX, y: box.minY }, scale: 0.2 };
      const near = s.renderer.pageToScreen({
        x: (box.minX + box.maxX) / 2,
        y: (box.minY + box.maxY) / 2,
      });
      expect(s.controller.doubleClick({ ...near, ctrl })).toBe(true);
      const target = s.controller.pageId;
      expect(target).not.toBe(jump.from.pageId);
      expect(s.open()).toEqual(ctrl ? [jump.from.pageId, target] : [target]);
    }
  });

  it('Alt+←/→: ein Verlauf für alle Reiter, aktiviert einen offenen', async () => {
    const s = await setup();
    s.controller.revealObject(s.second, s.objectOn(s.second).id);
    s.controller.openPageInNewTab(s.first);
    expect(s.open()).toEqual([s.second, s.first]);
    expect(s.controller.navigateBack()).toBe(true);
    // Der Verlauf führt auf die erste Seite, die schon in einem Reiter liegt.
    expect(s.controller.pageId).toBe(s.first);
    expect(s.open()).toEqual([s.second, s.first]);
    expect(s.controller.getSelectionIds()).toEqual([]);
    expect(s.controller.navigateForward()).toBe(true);
    expect(s.open()).toHaveLength(2);
  });

  it('Rückgängig und Wiederholen wechseln den Reiter nicht', async () => {
    const s = await setup();
    s.controller.run(deleteObjects([s.objectOn(s.first).id]));
    s.controller.openPageInNewTab(s.second);
    s.controller.undo();
    expect(s.controller.pageId).toBe(s.second);
    s.controller.redo();
    expect(s.controller.pageId).toBe(s.second);
    expect(s.open()).toEqual([s.first, s.second]);
  });

  it('gelöschte Seite: Reiter schließt; Rückgängig bringt die Seite, nicht den Reiter', async () => {
    const s = await setup();
    s.controller.openPageInNewTab(s.second);
    s.controller.openPageInNewTab(s.third);
    s.controller.setPage(s.second);
    // nicht aktive Seite
    expect(s.controller.run(deletePage(s.first)).ok).toBe(true);
    expect(s.open()).toEqual([s.second, s.third]);
    s.controller.undo();
    expect(s.open()).toEqual([s.second, s.third]);
    expect(s.state().pages.has(s.first)).toBe(true);
    // aktive Seite: der zuletzt benutzte Reiter kommt nach vorn
    s.controller.run(deletePage(s.second));
    expect(s.controller.pageId).toBe(s.third);
    expect(s.open()).toEqual([s.third]);
    s.controller.undo();
    expect(s.controller.pageId).toBe(s.third);
    expect(s.open()).toEqual([s.third]);
  });

  it('einzige Seite eines Reiters gelöscht: die erste Seite', async () => {
    const s = await setup();
    s.controller.setPage(s.second);
    s.controller.run(deletePage(s.second));
    expect(s.open()).toEqual([s.first]);
    expect(s.controller.pageId).toBe(s.first);
  });

  it('nach der letzten Seite bleibt kein Reiter; Rückgängig zeigt sie wieder', async () => {
    const s = await setup();
    for (const id of getOrderedPages(s.state()).map((page) => page.id)) {
      s.controller.run(deletePage(id));
    }
    expect(s.open()).toEqual([]);
    expect(s.controller.pageId).toBeNull();
    s.controller.undo();
    expect(s.controller.pageId).not.toBeNull();
    expect(s.open()).toEqual([s.controller.pageId]);
  });

  it('eine neu angelegte und wieder zurückgenommene Seite verlässt ihren Reiter', async () => {
    const s = await setup();
    const result = s.adapter.execute(createPage({}));
    if (!result.ok) throw new Error('Seite');
    const created = result.value.changes.find((c) => c.kind === 'page')?.id ?? '';
    s.controller.openPageInNewTab(created);
    s.controller.undo();
    expect(s.open()).toEqual([s.first]);
  });

  it('gelöschte Objekte fallen beim Aktivieren aus der Auswahl', async () => {
    const s = await setup();
    const id = s.objectOn(s.first).id;
    s.controller.select([id]);
    s.controller.openPageInNewTab(s.second);
    s.adapter.execute(deleteObjects([id]));
    s.controller.setPage(s.first);
    expect(s.controller.getSelectionIds()).toEqual([]);
  });

  it('Ziehen und Einfügefolge enden beim Wechsel, ohne offene Transaktion', async () => {
    const s = await setup();
    s.controller.openPageInNewTab(s.second);
    s.controller.setPage(s.first);
    const object = s.objectOn(s.first);
    if (object.kind !== 'symbol') throw new Error('Symbol');
    const before = object.position;
    const start = s.renderer.pageToScreen(before);
    s.controller.pointerDown({ ...start, button: 0, shift: false });
    s.controller.pointerMove({ x: start.x + 48, y: start.y });
    s.controller.pointerMove({ x: start.x + 96, y: start.y });
    s.controller.stepTab(1);
    expect(s.controller.pageId).toBe(s.second);
    const moved = s.state().pageObjects.get(object.id);
    expect(moved?.kind === 'symbol' && moved.position).toEqual(before);
    expect(s.adapter.editor?.canUndo()).toBe(false);
    // Eine neue Transaktion geht: Es ist keine offen.
    const tx = s.adapter.beginTransaction('commands.moveObjects');
    expect(tx.ok).toBe(true);
    if (tx.ok) tx.value.rollback();
    // Das Loslassen nach dem Wechsel tut nichts.
    s.controller.pointerUp({ ...start, button: 0 });
    expect(s.adapter.editor?.canUndo()).toBe(false);

    const source = object.symbolId;
    const symbol = s.state().projectSymbols.get(source);
    if (symbol === undefined) throw new Error('Projektsymbol');
    expect(
      s.controller.startPlacement({
        source: { type: 'project', projectSymbolId: source },
        device: 'auto',
        sequence: { label: null, count: 3, next: () => null },
      }),
    ).toBe(true);
    s.controller.stepTab(1);
    s.flushFrames();
    expect(s.controller.getStatus().placing).toBe(false);
    expect(s.errors).toEqual([]);
  });

  it('freigegebene Revision: Reiter gehen und ändern nichts', async () => {
    const s = await setup();
    s.adapter.execute(
      revisionCommands.openRevision({
        label: 'A',
        description: '',
        createdBy: '',
        createdOn: '2026-12-30',
      }),
    );
    const id = s.state().getRevisionIds()[0] ?? '';
    const released = s.adapter.execute(
      revisionCommands.releaseRevision(id, {
        releasedBy: 'X',
        releasedOn: '2026-12-30',
        pages: [],
        stateChecksum: 'a'.repeat(64),
      }),
    );
    expect(released.ok).toBe(true);
    const locked = s.state();
    s.controller.openPageInNewTab(s.second);
    s.controller.stepTab(1);
    s.controller.closeTab(s.second);
    expect(s.open()).toEqual([s.first]);
    expect(s.state()).toBe(locked);
    expect(s.errors).toEqual([]);
  });

  it('Neuladen behält Reiter vorhandener Seiten; ein anderes Projekt zeigt die erste Seite', async () => {
    const s = await setup();
    s.controller.openPageInNewTab(s.second);
    await s.load(buildGoldenCrossReferenceDocument());
    expect(s.open()).toEqual([s.first, s.second]);
    expect(s.controller.pageId).toBe(s.second);

    const other = buildGoldenCrossReferenceDocument();
    const rename = (value: unknown): unknown =>
      JSON.parse(JSON.stringify(value).replaceAll(s.first, '11111111-1111-4111-8111-111111111111'));
    const withoutSecond = JSON.stringify(rename(other)).replaceAll(
      s.second,
      '22222222-2222-4222-8222-222222222222',
    );
    await s.load(JSON.parse(withoutSecond) as typeof other);
    expect(s.open()).toEqual(['11111111-1111-4111-8111-111111111111']);
    expect(s.controller.pageId).toBe('11111111-1111-4111-8111-111111111111');
    // Projekt geschlossen: keine Reiter.
    await s.adapter.handleReset(null);
    expect(s.open()).toEqual([]);
  });

  it('der letzte Reiter bleibt; andere schließen', async () => {
    const s = await setup();
    s.controller.closeTab(s.first);
    expect(s.open()).toEqual([s.first]);
    s.controller.openPageInNewTab(s.second);
    s.controller.openPageInNewTab(s.third);
    s.controller.closeOtherTabs(s.second);
    expect(s.open()).toEqual([s.second]);
    expect(s.controller.pageId).toBe(s.second);
  });

  it('über 20 Reitern entfällt der am längsten unbenutzte und wird gemeldet', async () => {
    const s = await setup();
    const created: EntityId[] = [];
    for (let i = 0; i < PageTabLimits.maxTabs; i += 1) {
      const result = s.adapter.execute(createPage({}));
      if (!result.ok) throw new Error('Seite');
      created.push(result.value.changes.find((c) => c.kind === 'page')?.id ?? '');
    }
    for (const id of created.slice(0, -1)) s.controller.openPageInNewTab(id);
    expect(s.open()).toHaveLength(PageTabLimits.maxTabs);
    expect(s.tabLimit).not.toHaveBeenCalled();
    s.controller.openPageInNewTab(created.at(-1) ?? '');
    expect(s.open()).toHaveLength(PageTabLimits.maxTabs);
    expect(s.open()).not.toContain(s.first);
    expect(s.tabLimit).toHaveBeenCalledTimes(1);
  });
});
