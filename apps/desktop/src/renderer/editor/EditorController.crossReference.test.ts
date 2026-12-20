import {
  approximateTextMetrics,
  computeCrossReferences,
  deleteObjects,
  layoutCrossReferences,
  moveObjects,
  ok,
  updateLayer,
} from '@ecad/core';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import {
  BuiltinIds,
  type Camera,
  type CrossReferenceHitRegion,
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
import { crossReferenceItemId, displayItemKey } from '@ecad/render';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { EditorController, JumpMarkerMs } from './EditorController';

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
  const api = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(buildGoldenCrossReferenceDocument())),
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
  const controller = new EditorController({
    adapter,
    renderer,
    getContext: () => ({ projectInfo: info, translate: (k) => k, language: 'de' }),
    callbacks: { promptText: () => Promise.resolve(null), onError: () => undefined },
    requestFrame: (cb) => frames.push(cb),
  });
  controller.attach();
  controller.setViewport(ViewW, ViewH, 1);
  const state = adapter.state;
  const model = adapter.crossReferences;
  if (state === null || model === null) throw new Error('kein Projekt');
  const coil = [...state.pageObjects.values()].find(
    (o) =>
      model.getObjectReferences(o.id)?.contactMirror !== null &&
      model.getObjectReferences(o.id) !== null,
  );
  if (coil?.kind !== 'symbol') throw new Error('Spule fehlt');
  const contacts = [...state.pageObjects.values()].filter(
    (o): o is Extract<PageObject, { kind: 'symbol' }> =>
      o.kind === 'symbol' && o.deviceId === coil.deviceId && o.pageId !== coil.pageId,
  );
  return {
    adapter,
    renderer,
    controller,
    coil,
    contacts,
    flushFrames: () => {
      for (const cb of frames.splice(0)) cb();
    },
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** Klickbereich des Spiegels der Spule, der auf `targetId` zeigt. */
function mirrorRegion(s: Setup, targetId: EntityId): CrossReferenceHitRegion {
  // Nah heranzoomen: Trefferradius (Pixel) kleiner als der Zeilenabstand des Spiegels.
  s.renderer.camera = { center: s.coil.position, scale: 0.2 };
  const state = s.adapter.state;
  const model = s.adapter.crossReferences;
  if (state === null || model === null) throw new Error('kein Modell');
  const layout = layoutCrossReferences(state, model, s.coil.id, approximateTextMetrics);
  const region = layout?.hitRegions.find((r) => r.target.objectId === targetId);
  if (region === undefined) throw new Error('kein Klickbereich');
  return region;
}

const centerOf = (box: { minX: number; minY: number; maxX: number; maxY: number }): Vec2 => ({
  x: (box.minX + box.maxX) / 2,
  y: (box.minY + box.maxY) / 2,
});

afterEach(() => {
  vi.useRealTimers();
});

describe('EditorController: Querverweise (M4 T7)', () => {
  it('Vollaufbau zeichnet Querverweis-Items mit dem Modell der Engine', async () => {
    const s = await setup();
    s.controller.setPage(s.coil.pageId);
    const list = s.renderer.lists.at(-1);
    expect(list?.items.some((i) => displayItemKey(i) === crossReferenceItemId(s.coil.id))).toBe(
      true,
    );
  });

  it('Hover über einem Spiegeleintrag: Overlay-Rahmen und Statushinweis, kein React-Zustand', async () => {
    const s = await setup();
    s.controller.setPage(s.coil.pageId);
    const contact = s.contacts[0];
    if (contact === undefined) throw new Error('Kontakt fehlt');
    const region = mirrorRegion(s, contact.id);
    s.controller.pointerMove(s.renderer.pageToScreen(centerOf(region.box)));
    expect(s.renderer.overlay?.crossReferenceHover).toEqual(region.box);
    s.flushFrames();
    expect(s.controller.getStatus().crossReferenceHint).toBe(region.target.text);
    s.controller.pointerLeave();
    expect(s.renderer.overlay?.crossReferenceHover).toBeUndefined();
    s.flushFrames();
    expect(s.controller.getStatus().crossReferenceHint).toBeNull();
  });

  it('Doppelklick auf Spiegeleintrag springt (Seite, Auswahl, Sprungmarke ≈ 1 s); Alt+← zurück, Alt+→ vor', async () => {
    vi.useFakeTimers();
    const s = await setup();
    s.controller.setPage(s.coil.pageId);
    const contact = s.contacts[0];
    if (contact === undefined) throw new Error('Kontakt fehlt');
    const region = mirrorRegion(s, contact.id);
    const screen = s.renderer.pageToScreen(centerOf(region.box));
    const cameraBefore = s.renderer.camera;
    expect(s.controller.canNavigateBack).toBe(false);
    expect(s.controller.doubleClick(screen)).toBe(true);
    expect(s.controller.pageId).toBe(contact.pageId);
    expect([...s.controller.selection]).toEqual([contact.id]);
    expect(s.renderer.overlay?.jumpMarker).toBeDefined();
    vi.advanceTimersByTime(JumpMarkerMs + 10);
    expect(s.renderer.overlay?.jumpMarker).toBeUndefined();
    expect(s.controller.canNavigateBack).toBe(true);
    expect(s.controller.navigateBack()).toBe(true);
    expect(s.controller.pageId).toBe(s.coil.pageId);
    expect(s.renderer.camera).toEqual(cameraBefore);
    expect(s.controller.canNavigateForward).toBe(true);
    expect(s.controller.navigateForward()).toBe(true);
    expect(s.controller.pageId).toBe(contact.pageId);
    expect([...s.controller.selection]).toEqual([contact.id]);
    expect(s.controller.navigateForward()).toBe(false);
  });

  it('Doppelklick neben den Querverweisen und in anderen Werkzeugen springt nicht', async () => {
    const s = await setup();
    s.controller.setPage(s.coil.pageId);
    expect(s.controller.doubleClick(s.renderer.pageToScreen({ x: 41_000, y: 28_000 }))).toBe(false);
    const contact = s.contacts[0];
    if (contact === undefined) throw new Error('Kontakt fehlt');
    const screen = s.renderer.pageToScreen(centerOf(mirrorRegion(s, contact.id).box));
    s.controller.setTool('line');
    expect(s.controller.doubleClick(screen)).toBe(false);
    expect(s.controller.pageId).toBe(s.coil.pageId);
    s.controller.setTool('select');
    s.controller.setTool('wire');
    expect(s.controller.doubleClick(screen)).toBe(false);
  });

  it('Querverweis folgen über die Auswahl: Ziele der Spule; Navigator-Sprung (revealObject) landet im Verlauf', async () => {
    const s = await setup();
    s.controller.revealObject(s.coil.pageId, s.coil.id);
    const targets = s.controller.selectionInfo().crossReferenceTargets;
    expect(new Set(targets.map((t) => t.objectId))).toEqual(
      new Set(
        [...(s.adapter.state?.pageObjects.values() ?? [])]
          .filter(
            (o) => o.kind === 'symbol' && o.deviceId === s.coil.deviceId && o.id !== s.coil.id,
          )
          .map((o) => o.id),
      ),
    );
    const first = targets[0];
    if (first === undefined) throw new Error('kein Ziel');
    expect(s.controller.followCrossReference(first)).toBe(true);
    expect([...s.controller.selection]).toEqual([first.objectId]);
    expect(s.controller.navigateBack()).toBe(true);
    expect([...s.controller.selection]).toEqual([s.coil.id]);
    // Mehrfachauswahl → keine Ziele
    s.controller.select([s.coil.id, ...s.contacts.map((c) => c.id)]);
    expect(s.controller.selectionInfo().crossReferenceTargets).toEqual([]);
  });

  it('Kontakt auf anderer Seite verschieben: Spiegel der Spule (aktuelle Seite) wird inkrementell neu aufgebaut', async () => {
    const s = await setup();
    s.controller.setPage(s.coil.pageId);
    const contact = s.contacts[0];
    if (contact === undefined) throw new Error('Kontakt fehlt');
    const lists = s.renderer.lists.length;
    s.renderer.updates = [];
    expect(s.adapter.execute(moveObjects([contact.id], 9_600, 0)).ok).toBe(true);
    expect(s.renderer.lists.length).toBe(lists);
    const changed = s.renderer.updates.flatMap((u) => u.changed.map((i) => displayItemKey(i)));
    expect(changed).toContain(crossReferenceItemId(s.coil.id));
    // Löschen, Undo: wieder neu aufgebaut
    s.renderer.updates = [];
    expect(s.adapter.execute(deleteObjects([contact.id])).ok).toBe(true);
    expect(s.renderer.updates.flatMap((u) => u.changed.map((i) => displayItemKey(i)))).toContain(
      crossReferenceItemId(s.coil.id),
    );
    s.controller.undo();
    const state = s.adapter.state;
    const model = s.adapter.crossReferences;
    if (state === null || model === null) throw new Error('kein Modell');
    expect(model.getObjectReferences(s.coil.id)).toEqual(
      computeCrossReferences(state).getObjectReferences(s.coil.id),
    );
  });

  it('Ziehen der Spule: Querverweise erst beim Loslassen (onCrossReferencesFlushed) aktualisiert', async () => {
    const s = await setup();
    s.controller.setPage(s.coil.pageId);
    const start = s.renderer.pageToScreen(s.coil.position);
    s.controller.pointerDown({ ...start, button: 0, shift: false });
    s.controller.pointerMove({ x: start.x + 48, y: start.y });
    s.controller.pointerMove({ x: start.x + 96, y: start.y });
    const modelDuring = s.adapter.crossReferences;
    s.renderer.updates = [];
    s.controller.pointerUp({ x: start.x + 96, y: start.y, button: 0 });
    expect(s.adapter.crossReferences).not.toBe(modelDuring);
    // Kontakte auf anderen Seiten zeigen den neuen Pfad; die aktuelle Seite hat ihre Items nachgezogen
    const state = s.adapter.state;
    const model = s.adapter.crossReferences;
    if (state === null || model === null) throw new Error('kein Modell');
    for (const c of s.contacts) {
      expect(model.getObjectReferences(c.id)).toEqual(
        computeCrossReferences(state).getObjectReferences(c.id),
      );
    }
    expect(s.renderer.updates.length).toBeGreaterThan(0);
  });

  it('Layer crossReferences ausblenden: Neuaufbau ohne Querverweis-Items, kein Hover', async () => {
    const s = await setup();
    s.controller.setPage(s.coil.pageId);
    const contact = s.contacts[0];
    if (contact === undefined) throw new Error('Kontakt fehlt');
    const region = mirrorRegion(s, contact.id);
    expect(
      s.adapter.execute(updateLayer(BuiltinIds.layers.crossReferences, { visible: false })).ok,
    ).toBe(true);
    const list = s.renderer.lists.at(-1);
    expect(list?.items.some((i) => displayItemKey(i) === crossReferenceItemId(s.coil.id))).toBe(
      false,
    );
    expect(list?.items.some((i) => displayItemKey(i) === s.coil.id)).toBe(true);
    s.controller.pointerMove(s.renderer.pageToScreen(centerOf(region.box)));
    expect(s.renderer.overlay?.crossReferenceHover).toBeUndefined();
    expect(s.controller.doubleClick(s.renderer.pageToScreen(centerOf(region.box)))).toBe(false);
  });

  it('Seite löschen entfernt sie aus dem Verlauf', async () => {
    const s = await setup();
    const contact = s.contacts[0];
    if (contact === undefined) throw new Error('Kontakt fehlt');
    s.controller.setPage(contact.pageId);
    s.controller.revealObject(s.coil.pageId, s.coil.id);
    expect(s.controller.canNavigateBack).toBe(true);
    const page = s.adapter.state?.pages.get(contact.pageId);
    if (page === undefined) throw new Error('Seite fehlt');
    const { deletePage } = await import('@ecad/core');
    expect(s.adapter.execute(deletePage(page.id)).ok).toBe(true);
    expect(s.controller.canNavigateBack).toBe(false);
  });
});
