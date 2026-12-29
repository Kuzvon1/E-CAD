import {
  approximateTextMetrics,
  BuiltinIds,
  createObjects,
  createPage,
  deleteObjects,
  ecadError,
  err,
  getAnchorCandidates,
  layoutSymbolInstance,
  numberWires,
  ok,
  updateLayer,
  wirePoints,
  addRevisionTitleBlockTemplate,
  revisionCommands,
  updatePage,
} from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type {
  Camera,
  DisplayItem,
  EcadDocumentApi,
  EcadError,
  EntityId,
  OverlayState,
  PageDisplayList,
  PageRenderer,
  RenderStats,
  Viewport,
} from '@ecad/core/contracts';
import { createSymbolCatalog } from '@ecad/symbols';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClipboardStore } from '../clipboard/ClipboardStore';
import { buildNumberingRequest, previewNumbering, scopeOf } from '../dialogs/numberingLogic';
import { DocumentAdapter } from '../document/DocumentAdapter';
import type { BlockedEdit } from '../document/editGuard';
import { checkProject, resolveJump } from '../ruleCheck/ruleCheckView';
import {
  EditorController,
  ScaleAt100Percent,
  type EditorCallbacks,
  type SymbolPlacedEvent,
} from './EditorController';

/** 1 px = 1 mm bei Maßstab 0,01; Kamera zeigt die Mitte eines A3-Blatts (42 000 × 29 700). */
const ViewW = 1000;
const ViewH = 800;
const Scale = 0.01;
const Center = { x: 21_000, y: 14_850 };

/** Bildschirmpunkt zu einem Seitenpunkt (Kamera des Fake-Renderers beim Start). */
const px = (pageX: number, pageY: number) => ({
  x: ViewW / 2 + (pageX - Center.x) * Scale,
  y: ViewH / 2 + (pageY - Center.y) * Scale,
});

class FakeRenderer implements PageRenderer {
  camera: Camera = { center: Center, scale: Scale };
  viewport: Viewport = { width: ViewW, height: ViewH, devicePixelRatio: 1 };
  overlay: OverlayState | null = null;
  lists: PageDisplayList[] = [];
  updates: { changed: readonly DisplayItem[]; removed: readonly EntityId[] }[] = [];
  fitCalls = 0;
  viewportCalls: Viewport[] = [];
  interacting: boolean[] = [];
  /** Wechsel des Ziehens und Item-Änderungen in ihrer Reihenfolge. */
  drawLog: string[] = [];
  dragging = false;
  options: { gridVisible: boolean; snapEnabled: boolean } | null = null;
  disposed = false;

  setDisplayList(list: PageDisplayList): void {
    this.lists.push(list);
  }
  updateItems(changed: readonly DisplayItem[], removed: readonly EntityId[]): void {
    this.updates.push({ changed, removed });
    this.drawLog.push(this.dragging ? 'Schritt' : 'Änderung');
  }
  setDragging(on: boolean): void {
    if (on === this.dragging) return;
    this.dragging = on;
    this.drawLog.push(on ? 'Beginn' : 'Ende');
  }
  setInteracting(on: boolean): void {
    this.interacting.push(on);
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
    this.viewportCalls.push(viewport);
  }
  setViewOptions(options: { gridVisible: boolean; snapEnabled: boolean }): void {
    this.options = options;
  }
  setOverlay(overlay: OverlayState): void {
    this.overlay = overlay;
  }
  screenToPage(p: { x: number; y: number }) {
    return {
      x: this.camera.center.x + (p.x - this.viewport.width / 2) / this.camera.scale,
      y: this.camera.center.y + (p.y - this.viewport.height / 2) / this.camera.scale,
    };
  }
  pageToScreen(p: { x: number; y: number }) {
    return {
      x: this.viewport.width / 2 + (p.x - this.camera.center.x) * this.camera.scale,
      y: this.viewport.height / 2 + (p.y - this.camera.center.y) * this.camera.scale,
    };
  }
  visibleBox() {
    return { minX: 0, minY: 0, maxX: 42_000, maxY: 29_700 };
  }
  zoomToFit(): void {
    this.fitCalls += 1;
    this.camera = { center: Center, scale: Scale };
  }
  requestRender(): void {
    // nicht benötigt
  }
  getStats(): RenderStats {
    return {} as RenderStats;
  }
  dispose(): void {
    this.disposed = true;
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

interface Setup {
  controller: EditorController;
  renderer: FakeRenderer;
  adapter: DocumentAdapter;
  errors: EcadError[];
  promptText: ReturnType<typeof vi.fn>;
  frames: (() => void)[];
  flushFrames: () => void;
  pageId: EntityId;
  count: () => number;
  api: { applyChanges: ReturnType<typeof vi.fn> };
}

async function setup(
  options: {
    withPage?: boolean;
    clipboard?: ClipboardStore;
    callbacks?: Partial<EditorCallbacks>;
  } = {},
): Promise<Setup> {
  const applyChanges = vi.fn((request: { baseRevision: number }) =>
    Promise.resolve(ok({ revision: request.baseRevision + 1 })),
  );
  const api = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(buildEmptySnapshot({ sessionId: 's1' }))),
    applyChanges,
    flushCompleted: () => Promise.resolve(ok(null)),
  } as unknown as EcadDocumentApi;
  const adapter = new DocumentAdapter({
    api,
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
    onError: () => undefined,
  });
  await adapter.load();
  if (options.withPage !== false) adapter.execute(createPage({ title: 'S1' }));
  const renderer = new FakeRenderer();
  const errors: EcadError[] = [];
  const promptText = vi.fn(() => Promise.resolve<string | null>('Text'));
  const frames: (() => void)[] = [];
  const controller = new EditorController({
    adapter,
    renderer,
    getContext: () => ({
      projectInfo: info,
      translate: (key) => key,
      language: 'de',
    }),
    clipboard: options.clipboard,
    callbacks: { promptText, onError: (e) => errors.push(e), ...options.callbacks },
    requestFrame: (cb) => frames.push(cb),
  });
  controller.attach();
  controller.setViewport(ViewW, ViewH, 1);
  const pageId = [...(adapter.state?.pages.keys() ?? [])][0] ?? '';
  return {
    controller,
    renderer,
    adapter,
    errors,
    promptText,
    frames,
    flushFrames: () => {
      for (const cb of frames.splice(0)) cb();
    },
    pageId,
    count: () => adapter.state?.getPageObjectIds(pageId).length ?? 0,
    api: { applyChanges },
  };
}

const click = (s: Setup, pageX: number, pageY: number, shift = false): void => {
  const p = px(pageX, pageY);
  s.controller.pointerDown({ ...p, button: 0, shift });
  s.controller.pointerUp({ ...p, button: 0 });
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Zeichnet eine Linie von (a) nach (b) in Seitenkoordinaten (Raster 400, Fang an). */
function drawLine(s: Setup, a: [number, number], b: [number, number]): void {
  s.controller.setTool('line');
  click(s, ...a);
  click(s, ...b);
  s.controller.setTool('select');
}

afterEach(() => {
  vi.useRealTimers();
});

describe('EditorController: Lebenszyklus und Anzeige', () => {
  it('attach wählt die erste Seite, baut die Display-Liste und meldet bereit', async () => {
    const s = await setup();
    expect(s.controller.pageId).toBe(s.pageId);
    expect(s.controller.ready).toBe(true);
    expect(s.renderer.lists.at(-1)?.pageId).toBe(s.pageId);
    expect(s.renderer.options).toMatchObject({ gridVisible: true, snapEnabled: true });
  });

  it('ohne Seiten: keine aktive Seite, aber bereit nur mit Seite', async () => {
    const s = await setup({ withPage: false });
    expect(s.controller.pageId).toBeNull();
    expect(s.controller.ready).toBe(false);
    // Werkzeugklicks ohne Seite sind wirkungslos
    s.controller.setTool('line');
    click(s, 1000, 1000);
    click(s, 2000, 2000);
    expect(s.controller.getStatus().objectCount).toBe(0);
  });

  it('Reset auf null leert Seite und Bereitschaft; onReadyChange meldet beide Wechsel', async () => {
    const s = await setup();
    const states: boolean[] = [];
    const off = s.controller.onReadyChange(() => states.push(s.controller.ready));
    await s.adapter.handleReset(null);
    expect(s.controller.pageId).toBeNull();
    expect(s.controller.ready).toBe(false);
    await s.adapter.handleReset({ sessionId: 's1', revision: 0 });
    s.adapter.execute(createPage());
    expect(states).toContain(false);
    off();
  });

  it('detach beendet Abonnements: spätere Änderungen erreichen den Renderer nicht mehr', async () => {
    const s = await setup();
    s.controller.detach();
    const before = s.renderer.updates.length + s.renderer.lists.length;
    s.adapter.execute(
      createObjects([
        {
          kind: 'line',
          pageId: s.pageId,
          start: { x: 0, y: 0 },
          end: { x: 400, y: 0 },
          stroke: { color: null, width: null, lineType: null },
        },
      ]),
    );
    expect(s.renderer.updates.length + s.renderer.lists.length).toBe(before);
  });

  it('Status: Zoom in Prozent aus dem Maßstab, Rasteroptionen, gebündelte Benachrichtigung je Frame', async () => {
    const s = await setup();
    s.flushFrames();
    const status = s.controller.getStatus();
    expect(status.zoomPercent).toBe(Math.round((Scale / ScaleAt100Percent) * 100));
    expect(status.gridVisible).toBe(true);
    expect(status.snapEnabled).toBe(true);
    const listener = vi.fn();
    s.controller.subscribeStatus(listener);
    s.controller.toggleGrid();
    s.controller.toggleSnap();
    s.controller.toggleSnap();
    expect(listener).not.toHaveBeenCalled(); // erst im nächsten Frame
    s.flushFrames();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(s.controller.getStatus()).toMatchObject({ gridVisible: false, snapEnabled: true });
  });
});

describe('EditorController: Zeichenwerkzeuge', () => {
  it('Linie: Klick-Klick mit Rasterfang, ein Undo-Schritt, Objektzahl im Status', async () => {
    const s = await setup();
    s.controller.setTool('line');
    click(s, 1010, 2030); // → Raster 1200/2000
    expect(s.count()).toBe(0);
    s.flushFrames();
    expect(s.controller.getStatus().toolPoints).toBe(1);
    click(s, 5990, 2030);
    expect(s.count()).toBe(1);
    const id = s.adapter.state?.getPageObjectIds(s.pageId)[0] ?? '';
    expect(s.adapter.state?.pageObjects.get(id)).toMatchObject({
      kind: 'line',
      start: { x: 1200, y: 2000 },
      end: { x: 6000, y: 2000 },
    });
    s.flushFrames();
    expect(s.controller.getStatus()).toMatchObject({ objectCount: 1, toolPoints: 0 });
    s.controller.undo();
    expect(s.count()).toBe(0);
    s.controller.redo();
    expect(s.count()).toBe(1);
  });

  it('Fang aus: Koordinaten werden nur gerundet, nicht aufs Raster gelegt', async () => {
    const s = await setup();
    s.controller.toggleSnap();
    s.controller.setTool('line');
    click(s, 1010, 2030);
    click(s, 5990, 2030);
    const id = s.adapter.state?.getPageObjectIds(s.pageId)[0] ?? '';
    const line = s.adapter.state?.pageObjects.get(id);
    expect(line).toMatchObject({ kind: 'line' });
    if (line?.kind !== 'line') throw new Error('Linie erwartet');
    expect(Number.isInteger(line.start.x) && Number.isInteger(line.start.y)).toBe(true);
    expect(Math.abs(line.start.x - 1010)).toBeLessThanOrEqual(1);
    expect(Math.abs(line.start.y - 2030)).toBeLessThanOrEqual(1);
  });

  it('Endpunktfang geht vor Raster', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    s.controller.setTool('line');
    // 3 mm neben dem Endpunkt (8000, 2000) – Raster läge bei 8000 bzw. 8400, Endpunkt gewinnt
    click(s, 8240, 2000);
    click(s, 8000, 6000);
    const ids = s.adapter.state?.getPageObjectIds(s.pageId) ?? [];
    expect(ids).toHaveLength(2);
    const second = s.adapter.state?.pageObjects.get(ids[1] ?? '');
    expect(second).toMatchObject({ kind: 'line', start: { x: 8000, y: 2000 } });
  });

  it('Rechteck, Kreis und Bogen entstehen mit den erwarteten Klickzahlen', async () => {
    const s = await setup();
    s.controller.setTool('rectangle');
    click(s, 2000, 2000);
    click(s, 6000, 4000);
    s.controller.setTool('circle');
    click(s, 10_000, 10_000);
    click(s, 12_000, 10_000);
    s.controller.setTool('arc');
    click(s, 20_000, 10_000);
    click(s, 22_000, 10_000);
    expect(s.count()).toBe(2); // Bogen braucht den dritten Punkt
    click(s, 20_000, 8000);
    expect(s.count()).toBe(3);
    const kinds = (s.adapter.state?.getPageObjectIds(s.pageId) ?? []).map(
      (id) => s.adapter.state?.pageObjects.get(id)?.kind,
    );
    expect(kinds).toEqual(['rectangle', 'circle', 'arc']);
  });

  it('Kreis mit Radius 0 erzeugt nichts und wartet auf einen gültigen Punkt', async () => {
    const s = await setup();
    s.controller.setTool('circle');
    click(s, 10_000, 10_000);
    click(s, 10_000, 10_000);
    expect(s.count()).toBe(0);
    expect(s.errors).toEqual([]);
    click(s, 12_000, 10_000);
    expect(s.count()).toBe(1);
  });

  it('Polylinie: Enter beendet, doppelte Punkte hintereinander werden ignoriert', async () => {
    const s = await setup();
    s.controller.setTool('polyline');
    click(s, 2000, 2000);
    click(s, 2000, 2000);
    click(s, 6000, 2000);
    click(s, 6000, 6000);
    s.flushFrames();
    expect(s.controller.getStatus().toolPoints).toBe(3);
    expect(s.controller.keyDown({ key: 'Enter', shift: false, ctrl: false })).toBe(true);
    expect(s.count()).toBe(1);
    const id = s.adapter.state?.getPageObjectIds(s.pageId)[0] ?? '';
    const poly = s.adapter.state?.pageObjects.get(id);
    expect(poly?.kind === 'polyline' && poly.points.length).toBe(3);
  });

  it('Polylinie: Doppelklick beendet; mit nur einem Punkt entsteht nichts', async () => {
    const s = await setup();
    s.controller.setTool('polyline');
    click(s, 2000, 2000);
    s.controller.doubleClick();
    expect(s.count()).toBe(0);
    click(s, 2000, 2000);
    click(s, 4000, 2000);
    s.controller.doubleClick();
    expect(s.count()).toBe(1);
  });

  it('Enter ohne Polylinienwerkzeug wird nicht verbraucht', async () => {
    const s = await setup();
    expect(s.controller.keyDown({ key: 'Enter', shift: false, ctrl: false })).toBe(false);
    expect(s.controller.keyDown({ key: 'x', shift: false, ctrl: false })).toBe(false);
  });

  it('Esc: bricht angefangenes Objekt ab, dann Auswahl, dann Werkzeug', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    click(s, 5000, 2000);
    expect(s.controller.selection.size).toBe(1);
    s.controller.setTool('line');
    click(s, 2000, 6000);
    s.flushFrames();
    expect(s.controller.getStatus().toolPoints).toBe(1);
    s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    s.flushFrames();
    expect(s.controller.getStatus().toolPoints).toBe(0);
    expect(s.controller.tool).toBe('line');
    s.controller.setTool('select');
    expect(s.controller.selection.size).toBe(1);
    s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    expect(s.controller.selection.size).toBe(0);
    s.controller.setTool('rectangle');
    s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    expect(s.controller.tool).toBe('select');
    expect(s.count()).toBe(1);
  });

  it('Text: Eingabe erzeugt Objekt; Abbruch und Leertext nichts; Klicks während des Dialogs werden ignoriert', async () => {
    const s = await setup();
    s.controller.setTool('text');
    s.promptText.mockResolvedValueOnce('Motor 1');
    click(s, 4000, 4000);
    // während der Dialog offen ist, wirken Zeiger und Tasten nicht
    click(s, 6000, 6000);
    expect(s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false })).toBe(false);
    await tick();
    expect(s.count()).toBe(1);
    expect(s.promptText).toHaveBeenCalledTimes(1);

    s.promptText.mockResolvedValueOnce(null);
    click(s, 8000, 4000);
    await tick();
    s.promptText.mockResolvedValueOnce('   ');
    click(s, 10_000, 4000);
    await tick();
    expect(s.count()).toBe(1);
    const id = s.adapter.state?.getPageObjectIds(s.pageId)[0] ?? '';
    const text = s.adapter.state?.pageObjects.get(id);
    expect(text?.kind === 'text' && text.content).toBe('Motor 1');
  });

  it('Text: wirft der Dialog, wird die Sperre trotzdem aufgehoben', async () => {
    const s = await setup();
    s.controller.setTool('text');
    s.promptText.mockRejectedValueOnce(new Error('boom'));
    const unhandled = vi.fn();
    process.once('unhandledRejection', unhandled);
    click(s, 4000, 4000);
    await tick();
    process.removeListener('unhandledRejection', unhandled);
    s.promptText.mockResolvedValueOnce('wieder da');
    click(s, 6000, 4000);
    await tick();
    expect(s.count()).toBe(1);
  });

  it('Bemaßung braucht drei Klicks', async () => {
    const s = await setup();
    s.controller.setTool('dimension');
    click(s, 4000, 4000);
    click(s, 12_000, 4000);
    expect(s.count()).toBe(0);
    click(s, 8000, 2000);
    expect(s.count()).toBe(1);
  });

  it('gesperrter Layer: Zeichnen meldet einen Fehler und ändert nichts', async () => {
    const s = await setup();
    s.controller.run(updateLayer(BuiltinIds.layers.graphics, { locked: true }));
    s.controller.setTool('line');
    click(s, 2000, 2000);
    click(s, 6000, 2000);
    expect(s.count()).toBe(0);
    expect(s.errors).toHaveLength(1);
    expect(s.errors[0]?.code).toBe('INVALID_DOCUMENT_CHANGE');
  });
});

describe('EditorController: Auswahl', () => {
  it('Klick wählt, Umschalt-Klick fügt hinzu und entfernt, Klick ins Leere löscht die Auswahl', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    drawLine(s, [2000, 6000], [8000, 6000]);
    click(s, 5000, 2000);
    expect(s.controller.selection.size).toBe(1);
    click(s, 5000, 6000, true);
    expect(s.controller.selection.size).toBe(2);
    click(s, 5000, 2000, true);
    expect(s.controller.selection.size).toBe(1);
    click(s, 30_000, 25_000);
    expect(s.controller.selection.size).toBe(0);
  });

  it('Trefferradius ist in Pixeln: knapp neben der Linie trifft, weit weg nicht', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    click(s, 5000, 2000 + 400); // 4 px
    expect(s.controller.selection.size).toBe(1);
    click(s, 5000, 2000 + 1500); // 15 px
    expect(s.controller.selection.size).toBe(0);
  });

  it('Rahmen links→rechts wählt nur vollständig enthaltene Objekte, rechts→links auch geschnittene', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [6000, 2000]);
    drawLine(s, [2000, 6000], [14_000, 6000]);
    const drag = (from: [number, number], to: [number, number]) => {
      const a = px(...from);
      const b = px(...to);
      s.controller.pointerDown({ ...a, button: 0, shift: false });
      s.controller.pointerMove(b);
      expect(s.renderer.overlay?.selectionBox).not.toBeNull();
      s.controller.pointerUp({ ...b, button: 0 });
      expect(s.renderer.overlay?.selectionBox).toBeNull();
    };
    drag([1000, 1000], [9000, 8000]);
    expect(s.controller.selection.size).toBe(1);
    expect(s.renderer.overlay?.selectionBox).toBeNull();
    drag([9000, 8000], [1000, 1000]);
    expect(s.controller.selection.size).toBe(2);
  });

  it('Umschalt-Rahmen ergänzt die bestehende Auswahl', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [6000, 2000]);
    drawLine(s, [2000, 12_000], [6000, 12_000]);
    click(s, 4000, 2000);
    const a = px(1000, 11_000);
    const b = px(8000, 13_000);
    s.controller.pointerDown({ ...a, button: 0, shift: true });
    s.controller.pointerMove(b);
    s.controller.pointerUp({ ...b, button: 0 });
    expect(s.controller.selection.size).toBe(2);
  });

  it('Alles auswählen, Entf löscht (ein Undo-Schritt) und Seitenwechsel verwirft die Auswahl', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [6000, 2000]);
    drawLine(s, [2000, 6000], [6000, 6000]);
    s.controller.selectAll();
    expect(s.controller.selection.size).toBe(2);
    s.controller.deleteSelection();
    expect(s.count()).toBe(0);
    expect(s.controller.selection.size).toBe(0);
    s.controller.undo();
    expect(s.count()).toBe(2);
    s.controller.selectAll();
    s.adapter.execute(createPage({ title: 'S2' }));
    const second = [...(s.adapter.state?.pages.keys() ?? [])].find((id) => id !== s.pageId) ?? '';
    s.controller.setPage(second);
    expect(s.controller.selection.size).toBe(0);
    expect(s.controller.pageId).toBe(second);
  });

  it('deleteSelection ohne Auswahl tut nichts', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [6000, 2000]);
    const before = s.api.applyChanges.mock.calls.length;
    s.controller.deleteSelection();
    await s.adapter.whenIdle();
    expect(s.api.applyChanges.mock.calls.length).toBe(before);
    expect(s.count()).toBe(1);
  });

  it('von außen gelöschtes Objekt verschwindet aus der Auswahl', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [6000, 2000]);
    click(s, 4000, 2000);
    const id = [...s.controller.selection][0] ?? '';
    s.adapter.execute(deleteObjects([id]));
    expect(s.controller.selection.size).toBe(0);
    expect(s.renderer.updates.at(-1)?.removed).toContain(id);
  });
});

describe('EditorController: Verschieben', () => {
  it('Ziehen verschiebt rasterweise und ergibt genau einen Undo-Schritt', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    const down = px(5000, 2000);
    s.controller.pointerDown({ ...down, button: 0, shift: false });
    const b = px(5000, 6000);
    s.controller.pointerMove(px(5000, 4000));
    s.controller.pointerMove(b);
    s.controller.pointerUp({ ...b, button: 0 });
    const id = s.adapter.state?.getPageObjectIds(s.pageId)[0] ?? '';
    expect(s.adapter.state?.pageObjects.get(id)).toMatchObject({
      start: { x: 2000, y: 6000 },
      end: { x: 8000, y: 6000 },
    });
    s.controller.undo();
    expect(s.adapter.state?.pageObjects.get(id)).toMatchObject({ start: { x: 2000, y: 2000 } });
    // zweites Undo entfernt die Linie selbst: das Ziehen war genau ein Schritt
    s.controller.undo();
    expect(s.count()).toBe(0);
  });

  it('Klick ohne Ziehschwelle verschiebt nichts und erzeugt keinen Undo-Eintrag', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    const down = px(5000, 2000);
    s.controller.pointerDown({ ...down, button: 0, shift: false });
    s.controller.pointerMove({ x: down.x + 1, y: down.y + 1 });
    s.controller.pointerUp({ ...down, button: 0 });
    expect(s.adapter.editor?.undoLabelKey()).toBe('commands.drawLine');
  });

  it('meldet dem Renderer Beginn und Ende des Ziehens: Loslassen, Esc, Seitenwechsel, Undo', async () => {
    const s = await setup();
    drawLine(s, [4000, 4000], [8000, 4000]);
    const drag = (): void => {
      s.renderer.drawLog = [];
      s.controller.pointerDown({ ...px(6000, 4000), button: 0, shift: false });
      s.controller.pointerMove(px(6400, 4400));
      s.controller.pointerMove(px(6800, 4800));
    };
    drag();
    // schon der erste Schritt liegt im Ziehen
    expect(s.renderer.drawLog).toEqual(['Beginn', 'Schritt', 'Schritt']);
    s.controller.pointerUp({ ...px(6800, 4800), button: 0 });
    expect(s.renderer.dragging).toBe(false);
    s.renderer.drawLog = [];
    s.controller.undo();
    expect(s.renderer.drawLog).toEqual(['Änderung']);

    drag();
    s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    expect(s.renderer.drawLog.at(-1)).toBe('Ende');

    s.adapter.execute(createPage({ title: 'S2' }));
    drag();
    expect(s.renderer.dragging).toBe(true);
    s.controller.setPage([...(s.adapter.state?.pages.keys() ?? [])].at(-1) ?? null);
    expect(s.renderer.dragging).toBe(false);
  });

  it('Ziehen und zurück auf den Start: Transaktion wird ohne Eintrag verworfen', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    const down = px(5000, 2000);
    s.controller.pointerDown({ ...down, button: 0, shift: false });
    s.controller.pointerMove(px(5000, 6000));
    s.controller.pointerMove(down);
    s.controller.pointerUp({ ...down, button: 0 });
    const id = s.adapter.state?.getPageObjectIds(s.pageId)[0] ?? '';
    expect(s.adapter.state?.pageObjects.get(id)).toMatchObject({ start: { x: 2000, y: 2000 } });
    expect(s.adapter.editor?.undoLabelKey()).toBe('commands.drawLine');
  });

  it('Esc während des Ziehens setzt zurück', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    const down = px(5000, 2000);
    s.controller.pointerDown({ ...down, button: 0, shift: false });
    s.controller.pointerMove(px(5000, 8000));
    const id = s.adapter.state?.getPageObjectIds(s.pageId)[0] ?? '';
    expect(s.adapter.state?.pageObjects.get(id)).toMatchObject({ start: { x: 2000, y: 8000 } });
    s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    expect(s.adapter.state?.pageObjects.get(id)).toMatchObject({ start: { x: 2000, y: 2000 } });
    s.controller.pointerUp({ ...px(5000, 8000), button: 0 });
    expect(s.adapter.editor?.undoLabelKey()).toBe('commands.drawLine');
  });

  it('nur bestätigte Schritte werden persistiert: laufende Transaktion sendet nichts', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    await s.adapter.whenIdle();
    const sent = s.api.applyChanges.mock.calls.length;
    s.controller.pointerDown({ ...px(5000, 2000), button: 0, shift: false });
    s.controller.pointerMove(px(5000, 6000));
    await tick();
    expect(s.api.applyChanges.mock.calls.length).toBe(sent);
    s.controller.pointerUp({ ...px(5000, 6000), button: 0 });
    await s.adapter.whenIdle();
    expect(s.api.applyChanges.mock.calls.length).toBe(sent + 1);
  });

  it('Pfeiltasten verschieben um das Raster (Umschalt ×5), mehrere Tastendrücke = 1 Undo-Schritt', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    expect(s.controller.keyDown({ key: 'ArrowRight', shift: false, ctrl: false })).toBe(false);
    click(s, 5000, 2000);
    expect(s.controller.keyDown({ key: 'ArrowRight', shift: false, ctrl: false })).toBe(true);
    expect(s.controller.keyDown({ key: 'ArrowDown', shift: true, ctrl: false })).toBe(true);
    const id = s.adapter.state?.getPageObjectIds(s.pageId)[0] ?? '';
    expect(s.adapter.state?.pageObjects.get(id)).toMatchObject({
      start: { x: 2400, y: 4000 },
      end: { x: 8400, y: 4000 },
    });
    s.controller.undo();
    expect(s.adapter.state?.pageObjects.get(id)).toMatchObject({ start: { x: 2000, y: 2000 } });
  });

  it('Pfeiltasten ohne Fang bewegen um 1 mm', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    click(s, 5000, 2000);
    s.controller.toggleSnap();
    s.controller.keyDown({ key: 'ArrowLeft', shift: false, ctrl: false });
    const id = s.adapter.state?.getPageObjectIds(s.pageId)[0] ?? '';
    expect(s.adapter.state?.pageObjects.get(id)).toMatchObject({ start: { x: 1900, y: 2000 } });
  });

  it('Verschieben auf gesperrtem Layer meldet den Fehler und lässt das Objekt unverändert', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    click(s, 5000, 2000);
    s.controller.run(updateLayer(BuiltinIds.layers.graphics, { locked: true }));
    s.controller.keyDown({ key: 'ArrowRight', shift: false, ctrl: false });
    expect(s.errors.length).toBeGreaterThan(0);
    const id = s.adapter.state?.getPageObjectIds(s.pageId)[0] ?? '';
    expect(s.adapter.state?.pageObjects.get(id)).toMatchObject({ start: { x: 2000, y: 2000 } });
  });
});

describe('EditorController: Kamera', () => {
  it('Mausrad zoomt um den Cursor: der Seitenpunkt unter dem Cursor bleibt stehen', async () => {
    const s = await setup();
    const cursor = px(30_000, 20_000);
    const before = s.renderer.screenToPage(cursor);
    s.controller.wheel({ ...cursor, deltaY: -100 });
    expect(s.renderer.camera.scale).toBeGreaterThan(Scale);
    const after = s.renderer.screenToPage(cursor);
    expect(after.x).toBeCloseTo(before.x, 4);
    expect(after.y).toBeCloseTo(before.y, 4);
    s.controller.wheel({ ...cursor, deltaY: 0 }); // keine Änderung
    const scale = s.renderer.camera.scale;
    s.controller.wheel({ ...cursor, deltaY: 100 });
    expect(s.renderer.camera.scale).toBeLessThan(scale);
  });

  it('zoomStep zoomt um die Fenstermitte', async () => {
    const s = await setup();
    s.controller.zoomStep(1);
    expect(s.renderer.camera.scale).toBeGreaterThan(Scale);
    expect(s.renderer.camera.center.x).toBeCloseTo(Center.x, 4);
    s.controller.zoomStep(-1);
    s.controller.zoomStep(-1);
    expect(s.renderer.camera.scale).toBeLessThan(Scale);
  });

  it('mittlere Taste und Leertaste schwenken; zoomToFit stellt wieder ein', async () => {
    const s = await setup();
    s.controller.pointerDown({ x: 100, y: 100, button: 1, shift: false });
    s.controller.pointerMove({ x: 150, y: 120 });
    s.controller.pointerUp({ x: 150, y: 120, button: 1 });
    expect(s.renderer.camera.center.x).toBeCloseTo(Center.x - 50 / Scale, 4);
    expect(s.renderer.camera.center.y).toBeCloseTo(Center.y - 20 / Scale, 4);
    expect(s.controller.getStatus().objectCount).toBe(0);

    s.controller.keyDown({ key: ' ', shift: false, ctrl: false });
    s.controller.pointerDown({ x: 100, y: 100, button: 0, shift: false });
    s.controller.pointerMove({ x: 110, y: 100 });
    s.controller.pointerUp({ x: 110, y: 100, button: 0 });
    s.controller.keyUp({ key: ' ' });
    expect(s.controller.selection.size).toBe(0);

    s.controller.zoomToFit();
    expect(s.renderer.camera.center).toEqual(Center);
  });

  it('nach manuellem Zoom bleibt die Kamera bei Größenänderung; vorher wird eingepasst', async () => {
    const s = await setup();
    const fits = s.renderer.fitCalls;
    s.controller.setViewport(1200, 900, 1);
    expect(s.renderer.fitCalls).toBe(fits + 1);
    s.controller.wheel({ x: 600, y: 450, deltaY: -100 });
    const zoomed = s.renderer.camera;
    const fitsAfterZoom = s.renderer.fitCalls;
    s.controller.setViewport(1000, 800, 1);
    expect(s.renderer.fitCalls).toBe(fitsAfterZoom);
    expect(s.renderer.camera).toEqual(zoomed);
  });

  it('Cursorposition wird gefangen gemeldet und beim Verlassen gelöscht', async () => {
    const s = await setup();
    s.controller.pointerMove(px(1010, 2030));
    s.flushFrames();
    expect(s.controller.getStatus().cursor).toEqual({ x: 1200, y: 2000 });
    s.controller.pointerLeave();
    s.flushFrames();
    expect(s.controller.getStatus().cursor).toBeNull();
  });

  it('Interaktions-LOD: Zoom meldet setInteracting(true), 150 ms später false; Liste bleibt unangetastet', async () => {
    vi.useFakeTimers();
    const s = await setup();
    const lists = s.renderer.lists.length;
    s.controller.wheel({ x: 500, y: 400, deltaY: -100 });
    s.controller.wheel({ x: 500, y: 400, deltaY: -100 });
    expect(s.renderer.interacting).toEqual([true]);
    vi.advanceTimersByTime(200);
    expect(s.renderer.interacting).toEqual([true, false]);
    expect(s.renderer.lists.length).toBe(lists);
    expect(s.renderer.viewportCalls.every((v) => v.devicePixelRatio === 1)).toBe(true);
  });
});

describe('EditorController: Fehler und Seiten', () => {
  it('undo/redo ohne Schritte melden keinen Fehler', async () => {
    const s = await setup();
    if (s.adapter.state !== null) s.adapter.editor?.reset(s.adapter.state);
    s.controller.undo();
    s.controller.redo();
    expect(s.errors).toEqual([]);
  });

  it('run meldet Fehler an die Oberfläche und gibt das Ergebnis zurück', async () => {
    const s = await setup();
    const result = s.controller.run({
      labelKey: 'commands.test',
      prepare: () => err(ecadError('INVALID_DOCUMENT_CHANGE')),
    });
    expect(result.ok).toBe(false);
    expect(s.errors).toHaveLength(1);
  });

  it('Löschen der aktiven Seite (Undo der Neuanlage) wechselt auf die erste verbleibende', async () => {
    const s = await setup();
    s.adapter.execute(createPage({ title: 'S2' }));
    const second = [...(s.adapter.state?.pages.keys() ?? [])].find((id) => id !== s.pageId) ?? '';
    s.controller.setPage(second);
    s.controller.undo();
    expect(s.controller.pageId).toBe(s.pageId);
    s.controller.undo();
    expect(s.controller.pageId).toBeNull();
  });

  it('Objekte anderer Seiten ändern die Anzeige der aktiven Seite nicht', async () => {
    const s = await setup();
    s.adapter.execute(createPage({ title: 'S2' }));
    const second = [...(s.adapter.state?.pages.keys() ?? [])].find((id) => id !== s.pageId) ?? '';
    const updates = s.renderer.updates.length;
    const lists = s.renderer.lists.length;
    s.adapter.execute(
      createObjects([
        {
          kind: 'line',
          pageId: second,
          start: { x: 0, y: 0 },
          end: { x: 400, y: 0 },
          stroke: { color: null, width: null, lineType: null },
        },
      ]),
    );
    expect(s.renderer.updates.length).toBe(updates);
    expect(s.renderer.lists.length).toBe(lists);
    expect(s.controller.getStatus().objectCount).toBe(0);
  });

  it('Layerwechsel erzwingt den Neuaufbau, Farbänderung eines Objekts nur ein Teilupdate', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [8000, 2000]);
    const lists = s.renderer.lists.length;
    const updates = s.renderer.updates.length;
    s.controller.run(updateLayer(BuiltinIds.layers.graphics, { color: '#ff0000' }));
    expect(s.renderer.lists.length).toBe(lists + 1);
    click(s, 5000, 2000);
    s.controller.keyDown({ key: 'ArrowRight', shift: false, ctrl: false });
    expect(s.renderer.updates.length).toBe(updates + 1);
    expect(s.renderer.lists.length).toBe(lists + 1);
  });

  it('refresh baut die Display-Liste neu auf', async () => {
    const s = await setup();
    const lists = s.renderer.lists.length;
    s.controller.refresh();
    expect(s.renderer.lists.length).toBe(lists + 1);
  });
});

describe('EditorController: Symbole (M2)', () => {
  const catalog = createSymbolCatalog();
  const librarySource = (query: string) => {
    const hit = catalog.search(query, { language: 'de', limit: 1 })[0];
    if (hit === undefined) throw new Error(`kein Treffer für ${query}`);
    const def = catalog.getSymbol(hit.libraryId, hit.key);
    const info = catalog.libraries().find((l) => l.libraryId === hit.libraryId);
    if (def === undefined || info === undefined) throw new Error('Bibliothek fehlt');
    return {
      type: 'library' as const,
      libraryId: hit.libraryId,
      libraryVersion: info.version,
      connectionGrid: info.connectionGrid,
      definition: def,
    };
  };
  const symbols = (s: Setup) =>
    [...(s.adapter.state?.pageObjects.values() ?? [])].filter((o) => o.kind === 'symbol');

  it('Platzieren: Vorschau folgt dem Zeiger, Klick setzt Symbol mit Auto-BMK, Esc beendet', async () => {
    const placed: SymbolPlacedEvent[] = [];
    const s = await setup({ callbacks: { onSymbolPlaced: (e) => placed.push(e) } });
    expect(s.controller.startPlacement({ source: librarySource('Schütz'), device: 'auto' })).toBe(
      true,
    );
    s.flushFrames();
    expect(s.controller.getStatus().placing).toBe(true);
    s.controller.pointerMove(px(8000, 8000));
    expect(s.renderer.overlay?.preview.length).toBeGreaterThan(0);
    s.controller.pointerDown({ ...px(8000, 8000), button: 0, shift: false });
    s.controller.pointerUp({ ...px(8000, 8000), button: 0 });
    expect(symbols(s)).toHaveLength(1);
    expect(placed).toHaveLength(1);
    expect(placed[0]?.needsDesignation).toBe(false);
    const device = [...(s.adapter.state?.devices.values() ?? [])][0];
    expect(device?.productCode).toBe('K1');
    // bleibt im Platzieren-Modus (mehrfach), Esc beendet
    s.flushFrames();
    expect(s.controller.getStatus().placing).toBe(true);
    s.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    s.flushFrames();
    expect(s.controller.getStatus().placing).toBe(false);
    expect(symbols(s)).toHaveLength(1);
  });

  it('an der Freigabesperre nachgeholtes Platzieren meldet das Symbol trotzdem (M10)', async () => {
    const placed: SymbolPlacedEvent[] = [];
    const s = await setup({ callbacks: { onSymbolPlaced: (e) => placed.push(e) } });
    const blocked: BlockedEdit[] = [];
    s.adapter.onBlocked((b) => blocked.push(b));
    const open = (label: string): void => {
      s.adapter.execute(
        revisionCommands.openRevision({
          label,
          description: '',
          createdBy: '',
          createdOn: '2026-12-23',
        }),
      );
    };
    open('A');
    const id = s.adapter.state?.getRevisionIds()[0] ?? '';
    s.adapter.execute(
      revisionCommands.releaseRevision(id, {
        releasedBy: 'X',
        releasedOn: '2026-12-23',
        pages: [],
        stateChecksum: 'a'.repeat(64),
      }),
    );
    s.controller.startPlacement({ source: librarySource('Schütz'), device: 'auto' });
    click(s, 8000, 8000);
    expect(symbols(s)).toHaveLength(0);
    expect(placed).toHaveLength(0);
    open('B');
    expect(blocked[0]?.retry().ok).toBe(true);
    expect(symbols(s)).toHaveLength(1);
    expect(placed).toHaveLength(1);
  });

  it('Leertaste dreht die Vorschau um 90 Grad, M spiegelt; beides geht in die Instanz ein', async () => {
    const s = await setup();
    s.controller.startPlacement({ source: librarySource('Schließer'), device: 'auto' });
    s.controller.pointerMove(px(8000, 8000));
    s.controller.keyDown({ key: ' ', shift: false, ctrl: false });
    s.controller.keyDown({ key: 'm', shift: false, ctrl: false });
    s.controller.pointerDown({ ...px(8000, 8000), button: 0, shift: false });
    const inst = symbols(s)[0];
    expect(inst?.kind === 'symbol' ? inst.rotation : null).toBe(90_000);
    expect(inst?.kind === 'symbol' ? inst.mirrored : null).toBe(true);
  });

  it('Drehen und Spiegeln der Auswahl sind je ein Undo-Schritt', async () => {
    const s = await setup();
    s.controller.startPlacement({ source: librarySource('Schließer'), device: 'auto' });
    s.controller.pointerMove(px(8000, 8000));
    s.controller.pointerDown({ ...px(8000, 8000), button: 0, shift: false });
    s.controller.cancel();
    s.controller.selectAll();
    expect(s.controller.selectionInfo().transformable).toBe(true);
    s.controller.keyDown({ key: 'r', shift: false, ctrl: false });
    const rotated = symbols(s)[0];
    expect(rotated?.kind === 'symbol' ? rotated.rotation : null).toBe(90_000);
    s.controller.undo();
    const back = symbols(s)[0];
    expect(back?.kind === 'symbol' ? back.rotation : null).toBe(0);
  });

  it('Kopieren und Einfügen mit neuem Kennzeichen legt Symbol und Betriebsmittel K2 an', async () => {
    const clipboard = new ClipboardStore();
    const s = await setup({
      clipboard,
      callbacks: { choosePasteMode: () => Promise.resolve('renumber' as const) },
    });
    s.controller.startPlacement({ source: librarySource('Schütz'), device: 'auto' });
    s.controller.pointerMove(px(8000, 8000));
    s.controller.pointerDown({ ...px(8000, 8000), button: 0, shift: false });
    s.controller.cancel();
    s.controller.selectAll();
    expect(s.controller.copy()).toBe(true);
    expect(clipboard.get()).not.toBeNull();
    expect(s.controller.startPaste()).toBe(true);
    s.flushFrames();
    expect(s.controller.getStatus().pasting).toBe(true);
    s.controller.pointerDown({ ...px(16_000, 8000), button: 0, shift: false });
    await tick();
    expect(symbols(s)).toHaveLength(2);
    const codes = [...(s.adapter.state?.devices.values() ?? [])].map((d) => d.productCode).sort();
    expect(codes).toEqual(['K1', 'K2']);
    s.flushFrames();
    expect(s.controller.getStatus().pasting).toBe(false);
  });

  it('nach dem Einfügen meldet onPasted den Zustand davor und die Nutzlast', async () => {
    const clipboard = new ClipboardStore();
    const onPasted = vi.fn<NonNullable<EditorCallbacks['onPasted']>>();
    const s = await setup({ clipboard, callbacks: { onPasted } });
    s.controller.startPlacement({ source: librarySource('Schließer'), device: 'auto' });
    s.controller.pointerMove(px(8000, 8000));
    s.controller.pointerDown({ ...px(8000, 8000), button: 0, shift: false });
    s.controller.cancel();
    s.controller.selectAll();
    s.controller.copy();
    s.controller.startPaste();
    expect(onPasted).not.toHaveBeenCalled();
    s.controller.pointerDown({ ...px(16_000, 8000), button: 0, shift: false });
    await tick();
    expect(onPasted).toHaveBeenCalledTimes(1);
    const [before, payload] = onPasted.mock.calls[0] ?? [];
    expect(payload).toBe(clipboard.get());
    expect(before?.getPageObjectIds(s.pageId)).toHaveLength(1);
    expect(s.count()).toBe(2);
  });

  it('Ausschneiden entfernt die Auswahl und füllt die Zwischenablage', async () => {
    const clipboard = new ClipboardStore();
    const s = await setup({ clipboard });
    s.controller.startPlacement({ source: librarySource('Schließer'), device: 'auto' });
    s.controller.pointerMove(px(8000, 8000));
    s.controller.pointerDown({ ...px(8000, 8000), button: 0, shift: false });
    s.controller.cancel();
    s.controller.selectAll();
    s.controller.cut();
    expect(symbols(s)).toHaveLength(0);
    expect(clipboard.get()?.objects).toHaveLength(1);
  });

  it('revealObject wechselt die Seite, wählt das Objekt aus und zentriert', async () => {
    const s = await setup();
    s.adapter.execute(createPage({ title: 'S2' }));
    s.controller.startPlacement({ source: librarySource('Schließer'), device: 'auto' });
    s.controller.pointerMove(px(8000, 8000));
    s.controller.pointerDown({ ...px(8000, 8000), button: 0, shift: false });
    s.controller.cancel();
    const obj = symbols(s)[0];
    const second = [...(s.adapter.state?.pages.keys() ?? [])][1] ?? '';
    s.controller.setPage(second);
    expect(s.controller.pageId).toBe(second);
    if (obj === undefined) throw new Error('kein Objekt');
    s.controller.revealObject(s.pageId, obj.id);
    expect(s.controller.pageId).toBe(s.pageId);
    expect([...s.controller.selection]).toEqual([obj.id]);
  });
});

describe('EditorController: Leitungen, Verbinder, Netze (M3)', () => {
  const catalog = createSymbolCatalog();
  const source = (query: string) => {
    const hit = catalog.search(query, { language: 'de', limit: 1 })[0];
    if (hit === undefined) throw new Error(`kein Treffer für ${query}`);
    const def = catalog.getSymbol(hit.libraryId, hit.key);
    const lib = catalog.libraries().find((l) => l.libraryId === hit.libraryId);
    if (def === undefined || lib === undefined) throw new Error('Bibliothek fehlt');
    return {
      type: 'library' as const,
      libraryId: hit.libraryId,
      libraryVersion: lib.version,
      connectionGrid: lib.connectionGrid,
      definition: def,
    };
  };
  const place = (s: Setup, x: number, y: number): EntityId => {
    s.controller.startPlacement({ source: source('Schließer'), device: 'auto' });
    s.controller.pointerMove(px(x, y));
    s.controller.pointerDown({ ...px(x, y), button: 0, shift: false });
    s.controller.cancel();
    s.controller.setTool('select');
    const ids = [...(s.adapter.state?.pageObjects.values() ?? [])]
      .filter((o) => o.kind === 'symbol')
      .map((o) => o.id);
    return ids.at(-1) ?? '';
  };
  const anchors = (s: Setup, id: EntityId) => {
    const state = s.adapter.state;
    if (state === null) throw new Error('kein Zustand');
    return getAnchorCandidates(state, id);
  };
  const wires = (s: Setup) =>
    [...(s.adapter.state?.pageObjects.values() ?? [])].filter((o) => o.kind === 'wire');
  const key = (s: Setup, k: string, shift = false) =>
    s.controller.keyDown({ key: k, shift, ctrl: false });

  /** Zwei Schließer untereinander, Leitung vom unteren Anschluss des oberen zum oberen des unteren. */
  async function twoContacts() {
    const s = await setup();
    const a = place(s, 8000, 8000);
    const b = place(s, 8000, 16_000);
    const lowerOfA = anchors(s, a).reduce((m, c) => (c.position.y > m.position.y ? c : m));
    const upperOfB = anchors(s, b).reduce((m, c) => (c.position.y < m.position.y ? c : m));
    return { s, a, b, from: lowerOfA, to: upperOfB };
  }

  it('Taste L wählt das Leitungswerkzeug; Anschlussmarken erscheinen im Overlay', async () => {
    const { s } = await twoContacts();
    expect(key(s, 'l')).toBe(true);
    expect(s.controller.tool).toBe('wire');
    s.controller.pointerMove(px(1000, 1000));
    expect(s.renderer.overlay?.connectionMarkers?.length ?? 0).toBeGreaterThanOrEqual(4);
  });

  it('Klick auf Anschluss, Klick auf Anschluss: eine Leitung (auto), ein Undo-Schritt, Werkzeug bleibt', async () => {
    const { s, a, b, from, to } = await twoContacts();
    s.controller.setTool('wire');
    click(s, from.position.x, from.position.y);
    s.controller.pointerMove(px(to.position.x, to.position.y));
    expect(s.renderer.overlay?.preview.length).toBeGreaterThan(0);
    s.flushFrames();
    expect(s.controller.getStatus().wireDrawing).toBe(true);
    click(s, to.position.x, to.position.y);
    expect(wires(s)).toHaveLength(1);
    const wire = wires(s)[0];
    expect(wire).toMatchObject({
      routing: 'auto',
      from: { type: 'connection', objectId: a },
      to: { type: 'connection', objectId: b },
    });
    expect(s.controller.tool).toBe('wire');
    s.flushFrames();
    expect(s.controller.getStatus().wireDrawing).toBe(false);
    s.controller.undo();
    expect(wires(s)).toHaveLength(0);
  });

  it('Vorschau weicht einem Hindernis orthogonal aus und entspricht der gezeichneten Leitung (G1)', async () => {
    const { s, from, to } = await twoContacts();
    // dritter Schließer genau im geraden Weg zwischen A.14 (8000/9200) und B.13 (8000/16 000)
    const c = place(s, 8000, 12_000);
    const state = s.adapter.state;
    if (state === null) throw new Error('kein Zustand');
    const inst = state.pageObjects.get(c);
    if (inst?.kind !== 'symbol') throw new Error('Hindernis fehlt');
    const ps = state.projectSymbols.get(inst.symbolId);
    if (ps === undefined) throw new Error('Projektsymbol fehlt');
    const box = layoutSymbolInstance(inst, ps, {}, approximateTextMetrics).graphicBounds;
    expect(box.minX <= from.position.x && from.position.x <= box.maxX).toBe(true);

    s.controller.setTool('wire');
    click(s, from.position.x, from.position.y);
    s.controller.pointerMove(px(to.position.x, to.position.y));
    const polylines = (s.renderer.overlay?.preview ?? []).filter((c) => c.op === 'polyline');
    expect(polylines).toHaveLength(1);
    const flat = polylines[0]?.op === 'polyline' ? polylines[0].points : [];
    const pts = Array.from({ length: flat.length / 2 }, (_, i) => ({
      x: flat[2 * i] ?? 0,
      y: flat[2 * i + 1] ?? 0,
    }));
    expect(pts[0]).toEqual(from.position);
    expect(pts.at(-1)).toEqual(to.position);
    expect(pts.length).toBeGreaterThanOrEqual(4); // Umweg statt Gerade
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (a === undefined || b === undefined) continue;
      expect(a.x === b.x || a.y === b.y).toBe(true);
      // kein Segment schneidet die Grafik des Hindernisses (Inneres)
      const crosses =
        Math.max(a.x, b.x) > box.minX &&
        Math.min(a.x, b.x) < box.maxX &&
        Math.max(a.y, b.y) > box.minY &&
        Math.min(a.y, b.y) < box.maxY;
      expect(crosses, JSON.stringify({ a, b, box })).toBe(false);
    }

    click(s, to.position.x, to.position.y);
    const wire = wires(s)[0];
    if (wire?.kind !== 'wire' || s.adapter.state === null) throw new Error('Leitung fehlt');
    expect(wirePoints(s.adapter.state, wire)).toEqual(pts);
  });

  it('Zwischenpunkte machen die Leitung manuell; Doppelklick beendet mit freiem Ende; Esc bricht ab', async () => {
    const s = await setup();
    s.controller.setTool('wire');
    click(s, 2000, 2000);
    click(s, 6000, 2000);
    click(s, 6000, 6000);
    s.controller.doubleClick();
    expect(wires(s)).toHaveLength(1);
    expect(wires(s)[0]).toMatchObject({
      routing: 'manual',
      from: { type: 'free', point: { x: 2000, y: 2000 } },
      to: { type: 'free', point: { x: 6000, y: 6000 } },
    });
    // offene Enden werden markiert
    expect(s.renderer.overlay?.openEndMarkers).toEqual(
      expect.arrayContaining([
        { x: 2000, y: 2000 },
        { x: 6000, y: 6000 },
      ]),
    );
    click(s, 10_000, 2000);
    key(s, 'Escape');
    s.flushFrames();
    expect(s.controller.getStatus().wireDrawing).toBe(false);
    expect(wires(s)).toHaveLength(1);
  });

  it('Rechtsklick beendet mit freiem Ende am Cursor', async () => {
    const { s, from } = await twoContacts();
    s.controller.setTool('wire');
    click(s, from.position.x, from.position.y);
    s.controller.contextMenuAt(px(from.position.x + 4000, from.position.y + 2000), {
      x: 0,
      y: 0,
    });
    expect(wires(s)).toHaveLength(1);
    expect(wires(s)[0]?.to.type).toBe('free');
  });

  it('Klick auf eine bestehende Leitung erzeugt einen Abzweig (Knoten)', async () => {
    const { s, from, to } = await twoContacts();
    s.controller.setTool('wire');
    click(s, from.position.x, from.position.y);
    click(s, to.position.x, to.position.y);
    const midY = Math.round((from.position.y + to.position.y) / 2 / 400) * 400;
    click(s, from.position.x + 6000, midY);
    click(s, from.position.x, midY);
    const junctions = [...(s.adapter.state?.pageObjects.values() ?? [])].filter(
      (o) => o.kind === 'junction',
    );
    expect(junctions).toHaveLength(1);
    expect(wires(s).length).toBeGreaterThanOrEqual(3);
  });

  it('Mehrfachleitung: ungleiche Anzahl meldet wireCountMismatch', async () => {
    const { s, from, to } = await twoContacts();
    s.controller.setTool('wire');
    s.controller.pointerDown({ ...px(from.position.x, from.position.y), button: 0, shift: true });
    s.controller.pointerUp({ ...px(from.position.x, from.position.y), button: 0 });
    s.controller.pointerDown({ ...px(1000, 1000), button: 0, shift: true });
    s.controller.pointerUp({ ...px(1000, 1000), button: 0 });
    expect(s.errors.at(-1)?.params).toMatchObject({ reason: 'wireCountMismatch' });
    // gleiche Anzahl: eine Leitung
    s.controller.pointerDown({ ...px(from.position.x, from.position.y), button: 0, shift: true });
    s.controller.pointerUp({ ...px(from.position.x, from.position.y), button: 0 });
    s.controller.pointerDown({ ...px(to.position.x, to.position.y), button: 0, shift: true });
    s.controller.pointerUp({ ...px(to.position.x, to.position.y), button: 0 });
    expect(wires(s)).toHaveLength(1);
  });

  it('Segment einer ausgewählten Leitung ziehen: moveWireSegment, Leitung wird manuell', async () => {
    const s = await setup();
    s.controller.setTool('wire');
    click(s, 2000, 4000);
    click(s, 10_000, 4000);
    s.controller.doubleClick();
    s.controller.setTool('select');
    const wire = wires(s)[0];
    if (wire === undefined) throw new Error('Leitung fehlt');
    s.controller.select([wire.id]);
    s.controller.pointerDown({ ...px(6000, 4000), button: 0, shift: false });
    s.controller.pointerMove(px(6000, 4800));
    expect(s.renderer.overlay?.preview.length).toBeGreaterThan(0);
    s.controller.pointerUp({ ...px(6000, 4800), button: 0 });
    const moved = wires(s)[0];
    expect(moved?.routing).toBe('manual');
    expect(moved?.vertices.some((v) => v.y === 4800)).toBe(true);
    s.controller.undo();
    expect(wires(s)[0]?.vertices).toEqual(wire.vertices);
  });

  it('Potenzialverbinder: neues Potenzial beim ersten Setzen, danach dasselbe; Leertaste dreht', async () => {
    const s = await setup();
    expect(
      s.controller.startPotentialConnector({
        type: 'new',
        definition: {
          name: 'L1',
          type: 'L',
          voltage: '400 V',
          description: '',
          defaultColor: null,
          defaultCrossSection: null,
        },
      }),
    ).toBe(true);
    s.controller.pointerMove(px(4000, 4000));
    expect(s.renderer.overlay?.preview.length).toBeGreaterThan(0);
    key(s, ' ');
    click(s, 4000, 4000);
    click(s, 8000, 4000);
    const connectors = [...(s.adapter.state?.pageObjects.values() ?? [])].filter(
      (o) => o.kind === 'potentialConnector',
    );
    expect(connectors).toHaveLength(2);
    expect(s.adapter.state?.potentials.size).toBe(1);
    expect(connectors[0]).toMatchObject({ direction: 'left' });
    key(s, 'Escape');
    expect(s.controller.tool).toBe('select');
  });

  it('Unterbrechungsstelle mit Bezeichnung', async () => {
    const s = await setup();
    s.controller.startContinuation('X1');
    click(s, 4000, 4000);
    const objects = [...(s.adapter.state?.pageObjects.values() ?? [])];
    expect(objects.find((o) => o.kind === 'continuation')).toMatchObject({ name: 'X1' });
  });

  it('Netz hervorheben: Leitung und Symbole im Overlay, Netzname im Status, Esc entfernt', async () => {
    const { s, a, b, from, to } = await twoContacts();
    s.controller.setTool('wire');
    click(s, from.position.x, from.position.y);
    click(s, to.position.x, to.position.y);
    s.controller.setTool('net');
    click(s, from.position.x, from.position.y);
    const net = s.renderer.overlay?.netHighlight;
    const wireId = wires(s)[0]?.id ?? '';
    expect(net?.objectIds.has(wireId)).toBe(true);
    expect(net?.objectIds.has(a) && net.objectIds.has(b)).toBe(true);
    expect(net?.points.length).toBe(2);
    s.flushFrames();
    expect(s.controller.getStatus().netName).not.toBeNull();
    s.controller.setTool('select');
    key(s, 'Escape');
    expect(s.renderer.overlay?.netHighlight).toBeUndefined();
    // über die Auswahl
    s.controller.select([wireId]);
    expect(s.controller.highlightNetOfSelection()).toBe(true);
    expect(s.renderer.overlay?.netHighlight?.objectIds.has(wireId)).toBe(true);
  });

  it('Leitungen in Aderfarbe: Neuaufbau und Status; Neu routen der Auswahl ist ein Undo-Schritt', async () => {
    const { s, from, to } = await twoContacts();
    s.controller.setTool('wire');
    click(s, from.position.x, from.position.y);
    click(s, to.position.x, to.position.y);
    const lists = s.renderer.lists.length;
    s.controller.toggleWireColors();
    expect(s.renderer.lists.length).toBe(lists + 1);
    s.flushFrames();
    expect(s.controller.getStatus().wireColors).toBe(true);
    s.controller.setTool('select');
    s.controller.select([wires(s)[0]?.id ?? '']);
    expect(s.controller.selectionInfo().wireIds).toHaveLength(1);
    const before = s.adapter.editor?.canUndo();
    s.controller.rerouteSelection();
    expect(before).toBe(true);
    expect(s.errors).toHaveLength(0);
  });

  it('Nummerierungsdialog-Logik: Bereich, abweichende Vorlage, Vorschau und Ausführung', async () => {
    const s = await setup();
    s.controller.setTool('wire');
    for (const x of [2000, 6000, 10_000]) {
      click(s, x, 2000);
      click(s, x, 6000);
      s.controller.doubleClick();
    }
    const state = s.adapter.state;
    if (state === null) throw new Error('kein Zustand');
    const ids = wires(s).map((w) => w.id);
    expect(ids).toHaveLength(3);
    const context = { pageId: s.pageId, selectedWireIds: [] as string[] };
    expect(scopeOf('selection', context)).toBeNull();
    expect(scopeOf('page', context)).toEqual({ type: 'pages', pageIds: [s.pageId] });
    const base = state.settings.wires.numbering;
    const same = buildNumberingRequest(
      base,
      { scope: 'project', overwrite: 'auto', template: base.template },
      context,
    );
    expect(same).toEqual({ scope: { type: 'project' }, overwrite: 'auto' });
    const custom = buildNumberingRequest(
      base,
      { scope: 'project', overwrite: 'auto', template: 'W{counter}' },
      context,
    );
    if (custom === null) throw new Error('Auftrag erwartet');
    expect(custom.settings?.template).toBe('W{counter}');
    expect(previewNumbering(state, custom)).toEqual({
      ok: true,
      count: 3,
      samples: ['W1', 'W2', 'W3'],
    });
    const invalid = buildNumberingRequest(
      base,
      { scope: 'project', overwrite: 'auto', template: 'W' },
      context,
    );
    if (invalid === null) throw new Error('Auftrag erwartet');
    const bad = previewNumbering(state, invalid);
    expect(bad.ok).toBe(false);
    // Ausführen, danach ist nichts mehr zu tun (leeres ChangeSet)
    expect(s.controller.run(numberWires(custom)).ok).toBe(true);
    const after = s.adapter.state;
    if (after === null) throw new Error('kein Zustand');
    expect(previewNumbering(after, custom)).toMatchObject({ ok: true, count: 0 });
    expect(
      wires(s)
        .map((w) => w.attributes.number)
        .sort(),
    ).toEqual(['W1', 'W2', 'W3']);
    s.controller.select([ids[0] ?? '']);
    s.controller.removeWireNumbersOfSelection();
    expect(wires(s).filter((w) => w.attributes.number === '')).toHaveLength(1);
  });
});

describe('EditorController: Meldungsfenster der Regelprüfung (M3 T9)', () => {
  it('offene Enden: Statuszähler = Ziele von wire.openEnd; Sprung zentriert, markiert, Seitenwechsel blendet aus', async () => {
    const s = await setup();
    s.controller.setTool('wire');
    click(s, 2000, 2000);
    click(s, 6000, 2000);
    click(s, 6000, 6000);
    s.controller.doubleClick();
    s.controller.setTool('select');
    s.flushFrames();
    const state = s.adapter.state;
    const model = s.adapter.connectivity;
    if (state === null || model === null) throw new Error('kein Zustand');
    // Regelprüfung auf dem Verbindungsmodell des Adapters
    const { report } = checkProject(state, model);
    const open = report.messages.filter((m) => m.code === 'wire.openEnd');
    expect(open).toHaveLength(1);
    expect(report.counts.error).toBe(1);
    const message = open[0];
    if (message === undefined) throw new Error('Meldung fehlt');
    expect(message.targets).toHaveLength(2);
    expect(s.controller.getStatus().openEnds).toBe(message.targets.length);

    // zweites Ziel (zweites freies Ende) anspringen
    const jump = resolveJump(state, message, 1);
    if (jump?.type !== 'object') throw new Error('Objektziel erwartet');
    expect(jump.point).toEqual({ x: 6000, y: 6000 });
    expect(jump.highlightNet).toBe(false);
    const center = s.controller.revealObject(jump.pageId, jump.objectId, jump.point);
    expect(center).toEqual({ x: 6000, y: 6000 });
    expect(s.renderer.camera.center).toEqual({ x: 6000, y: 6000 });
    expect([...s.controller.selection]).toEqual([jump.objectId]);
    s.controller.setRuleMarker({
      pageId: jump.pageId,
      point: center ?? jump.point ?? { x: 0, y: 0 },
      severity: message.severity,
    });
    expect(s.renderer.overlay?.ruleMarker).toEqual({
      point: { x: 6000, y: 6000 },
      severity: 'error',
    });
    s.flushFrames();
    expect(s.controller.getStatus().ruleMarker).toBe('error');

    // andere Seite: Markierung nicht sichtbar; zurück: wieder sichtbar
    s.adapter.execute(createPage({ title: 'S2' }));
    const second = [...(s.adapter.state?.pages.keys() ?? [])].find((id) => id !== s.pageId) ?? '';
    s.controller.setPage(second);
    expect(s.renderer.overlay?.ruleMarker).toBeUndefined();
    s.flushFrames();
    expect(s.controller.getStatus().ruleMarker).toBeNull();
    s.controller.setPage(s.pageId);
    expect(s.renderer.overlay?.ruleMarker?.severity).toBe('error');
    s.controller.setRuleMarker(null);
    expect(s.renderer.overlay?.ruleMarker).toBeUndefined();
    expect(s.controller.ruleMarker).toBeNull();
  });

  it('revealObject ohne Stelle zentriert auf die Objektmitte; unbekanntes Objekt → null', async () => {
    const s = await setup();
    drawLine(s, [2000, 2000], [6000, 2000]);
    const line = [...(s.adapter.state?.pageObjects.values() ?? [])][0];
    if (line === undefined) throw new Error('keine Linie');
    expect(s.controller.revealObject(s.pageId, line.id)).toEqual({ x: 4000, y: 2000 });
    expect(s.controller.revealObject(s.pageId, 'gibt-es-nicht')).toBeNull();
  });
});

describe('Änderungsliste im Schriftfeld (M10 T8)', () => {
  it('zeichnet das Schriftfeld neu, wenn sich eine Revision ändert', async () => {
    const s = await setup();
    const added = s.adapter.execute(addRevisionTitleBlockTemplate('Mit Änderungsliste'));
    const templateId = added.ok ? added.value.changes[0]?.id : undefined;
    if (templateId === undefined) throw new Error('Vorlage');
    s.adapter.execute(updatePage(s.pageId, { templateId }));
    const drawn = (): string => JSON.stringify(s.renderer.lists.at(-1));
    expect(drawn()).not.toContain('Umbau Antrieb');

    s.adapter.execute(
      revisionCommands.openRevision({
        label: 'B',
        description: 'Umbau Antrieb',
        createdBy: 'LP',
        createdOn: '2026-12-23',
      }),
    );
    const id = s.adapter.state?.getRevisionIds()[0] ?? '';
    // Die Seite nennt die Revision erst mit ihrer Seitenliste.
    s.adapter.execute(
      revisionCommands.updateRevision(id, {
        pages: [{ pageId: s.pageId, designation: '/1', title: 'S1', change: 'changed', note: '' }],
      }),
    );
    expect(drawn()).toContain('Umbau Antrieb');

    s.adapter.execute(revisionCommands.updateRevision(id, { description: 'Neuer Anlass' }));
    expect(drawn()).toContain('Neuer Anlass');
    s.adapter.editor?.undo();
    expect(drawn()).toContain('Umbau Antrieb');
  });
});
