import {
  BuiltinIds,
  createObjects,
  createPage,
  deleteObjects,
  ecadError,
  err,
  ok,
  updateLayer,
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
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { EditorController, ScaleAt100Percent } from './EditorController';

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
  options: { gridVisible: boolean; snapEnabled: boolean } | null = null;
  disposed = false;

  setDisplayList(list: PageDisplayList): void {
    this.lists.push(list);
  }
  updateItems(changed: readonly DisplayItem[], removed: readonly EntityId[]): void {
    this.updates.push({ changed, removed });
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

async function setup(options: { withPage?: boolean } = {}): Promise<Setup> {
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
    callbacks: { promptText, onError: (e) => errors.push(e) },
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

  it('Interaktions-LOD: bei vielen Objekten halbe Auflösung während der Geste, danach volles Bild', async () => {
    vi.useFakeTimers();
    const s = await setup();
    const inputs = Array.from({ length: 4000 }, (_, i) => ({
      kind: 'line' as const,
      pageId: s.pageId,
      start: { x: (i % 100) * 400, y: Math.floor(i / 100) * 400 },
      end: { x: (i % 100) * 400 + 200, y: Math.floor(i / 100) * 400 },
      stroke: { color: null, width: null, lineType: null },
    }));
    s.adapter.execute(createObjects(inputs));
    s.renderer.viewportCalls.length = 0;
    s.controller.wheel({ x: 500, y: 400, deltaY: -100 });
    expect(s.renderer.viewportCalls.at(-1)?.devicePixelRatio).toBe(0.5);
    s.controller.wheel({ x: 500, y: 400, deltaY: -100 });
    vi.advanceTimersByTime(200);
    expect(s.renderer.viewportCalls.at(-1)?.devicePixelRatio).toBe(1);
    expect(s.renderer.lists.at(-1)?.items.length).toBeGreaterThan(4000);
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
