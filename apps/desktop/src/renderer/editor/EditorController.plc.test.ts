import { updateChannels } from '@ecad/core';
import { ok, createPage } from '@ecad/core';
import { buildGoldenPlc, createSequentialIdGenerator } from '@ecad/core/test-support';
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
import { describe, expect, it } from 'vitest';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { EditorController } from './EditorController';

/**
 * M7 T8: SPS-Kanalsymbole in der Zeichenfläche – Platzieren mit Baugruppe (nächster freier Kanal je Klick)
 * und inkrementelles Neuzeichnen bei Kanaländerungen.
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
  const frames: (() => void)[] = [];
  const controller = new EditorController({
    adapter,
    renderer,
    getContext: () => ({ projectInfo: info, translate: (k) => k, language: 'de' }),
    callbacks: {
      promptText: () => Promise.resolve(null),
      onError: (e) => errors.push(e),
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

/** Objekt-IDs, die die letzte inkrementelle Aktualisierung neu gebaut hat. */
function lastUpdated(s: Setup): Set<EntityId> {
  return new Set(
    (s.renderer.updates.at(-1)?.changed ?? []).map((i) =>
      i.source.type === 'object' ? i.source.objectId : '',
    ),
  );
}

describe('EditorController M7: SPS-Kanäle', () => {
  it('Kanaländerung zeichnet nur die Darstellungen des Kanals neu', async () => {
    const { snapshot, ids } = buildGoldenPlc();
    const s = await setup(snapshot);
    s.controller.setPage(ids.page);
    const channelId = ids.channels['A2:0'] ?? '';
    const [usage] = state(s).getPlcChannelUsage(channelId);
    const lists = s.renderer.lists.length;
    expect(
      s.adapter.execute(updateChannels([{ id: channelId, patch: { tagName: 'Neu' } }])).ok,
    ).toBe(true);
    expect(s.renderer.lists.length).toBe(lists);
    expect(lastUpdated(s).has(usage?.objectId ?? '')).toBe(true);
  });

  it('jeder Klick belegt den nächsten freien Kanal; ein Undo-Schritt je Klick', async () => {
    const { snapshot, ids } = buildGoldenPlc();
    const s = await setup(snapshot);
    s.controller.setPage(ids.page);
    const di = [...state(s).projectSymbols.values()].find((p) => p.definition.key === 'plc.di');
    const used = (name: string): number =>
      state(s).getPlcChannelUsage(ids.channels[name] ?? '').length;
    s.controller.startPlacement({
      source: { type: 'project', projectSymbolId: di?.id ?? '' },
      device: 'auto',
      plc: { moduleId: ids.modules['A2'] ?? '', channels: 'nextFree' },
    });
    move(s, 5_000, 22_000);
    click(s, 5_000, 22_000);
    move(s, 9_000, 22_000);
    click(s, 9_000, 22_000);
    expect(s.errors).toEqual([]);
    expect([used('A2:2'), used('A2:3'), used('A2:4')]).toEqual([1, 1, 0]);
    s.controller.cancel();
    s.controller.undo();
    expect([used('A2:2'), used('A2:3')]).toEqual([1, 0]);
  });
});
