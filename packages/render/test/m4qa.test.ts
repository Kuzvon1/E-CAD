import { describe, expect, it } from 'vitest';
import type { DisplayItem, DocumentState, EntityId } from '@ecad/core';
import {
  BuiltinIds,
  changeLayer,
  computeCrossReferences,
  createDocumentEditor,
  moveObjects,
} from '@ecad/core';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import {
  buildAffectedItems,
  buildPageDisplayList,
  createPageRenderer,
  crossReferenceItemId,
  displayItemKey,
  displayListToSvg,
  isCrossReferenceItem,
  type CanvasLike,
  type RendererEnvironment,
} from '../src/index';
import { RecordingContext, sceneContext, stateOf } from './helpers';

/**
 * M4 T8 (QA): Objekte, die selbst auf dem Layer `crossReferences` liegen. Die UI bietet den Layer nicht
 * an (Eigenschaftenfenster filtert ihn), Commands (`changeLayer`, `addObjects`, `updateObject`, Einfügen
 * aus der Zwischenablage mit Quell-Layer) lassen es aber zu, und vorhandene Dateien können es enthalten.
 * Vorher galt jedes Objekt-Item dieses Layers als Querverweis-Item: gleicher Schlüssel wie das echte
 * Querverweis-Item → inkrementelle Updates ersetzten das falsche Item, Auswahl/Hover fanden das Objekt
 * nicht.
 */

function must<T>(v: T | undefined | null): T {
  if (v === undefined || v === null) throw new Error('missing');
  return v;
}

function pageByNumber(s: DocumentState, n: number): EntityId {
  return must(
    [...s.pages.values()].find(
      (p) => p.number === n && s.structureNodes.get(p.functionNodeId ?? '')?.code === 'A1',
    ),
  ).id;
}

function coilOf(s: DocumentState, pageId: EntityId): EntityId {
  return must(
    [...s.pageObjects.values()].find(
      (o) =>
        o.kind === 'symbol' &&
        o.pageId === pageId &&
        s.projectSymbols.get(o.symbolId)?.definition.key === 'test.xref.coil',
    ),
  ).id;
}

function setup() {
  const editor = createDocumentEditor(stateOf(buildGoldenCrossReferenceDocument()), {
    generateId: createSequentialIdGenerator('render-m4qa'),
    now: () => 0,
  });
  const page3 = pageByNumber(editor.getState(), 3);
  const coil = coilOf(editor.getState(), page3);
  const r = editor.execute(changeLayer([coil], BuiltinIds.layers.crossReferences));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return { editor, page3, coil };
}

const idOf = (i: DisplayItem): EntityId => (i.source.type === 'object' ? i.source.objectId : '');

function fakeCanvas(): CanvasLike & { ctx: RecordingContext } {
  const ctx = new RecordingContext();
  return { width: 0, height: 0, ctx, getContext: () => ctx };
}

function manualEnv(): RendererEnvironment & { flush(): void } {
  let cb: (() => void) | null = null;
  return {
    requestFrame: (c) => {
      cb = c;
      return 1;
    },
    cancelFrame: () => {
      cb = null;
    },
    createCanvas: fakeCanvas,
    now: () => 0,
    flush() {
      const c = cb;
      cb = null;
      c?.();
    },
  };
}

describe('Objekt auf dem Layer crossReferences (M4 T8, Befund 3)', () => {
  it('Display-Liste: Objekt-Item und Querverweis-Item haben verschiedene Schlüssel', () => {
    const { editor, page3, coil } = setup();
    const s = editor.getState();
    const list = buildPageDisplayList(page3, sceneContext(s));
    const own = list.items.filter((i) => idOf(i) === coil);
    expect(own).toHaveLength(2);
    expect(own.map((i) => i.layerId)).toEqual([
      BuiltinIds.layers.crossReferences,
      BuiltinIds.layers.crossReferences,
    ]);
    expect(own.map((i) => displayItemKey(i))).toEqual([coil, crossReferenceItemId(coil)]);
    expect(own.map((i) => isCrossReferenceItem(i))).toEqual([false, true]);
    // SVG: nur das Querverweis-Item trägt data-layer="crossReferences"
    const svg = displayListToSvg(list);
    expect(
      svg.match(new RegExp(`data-object="${coil}" data-layer="crossReferences"`, 'g')),
    ).toEqual([`data-object="${coil}" data-layer="crossReferences"`]);
  });

  it('M5 N1: Rolle `crossReference` statt WeakSet – übersteht Kopie und JSON-Roundtrip', () => {
    const { editor, page3, coil } = setup();
    const list = buildPageDisplayList(page3, sceneContext(editor.getState()));
    const copy = JSON.parse(JSON.stringify(list)) as typeof list;
    const own = copy.items.filter((i) => idOf(i) === coil);
    expect(own.map((i) => i.role)).toEqual([undefined, 'crossReference']);
    expect(own.map((i) => displayItemKey(i))).toEqual([coil, crossReferenceItemId(coil)]);
    expect(own.map((i) => isCrossReferenceItem({ ...i }))).toEqual([false, true]);
    // nur Querverweis-Items tragen eine Rolle
    for (const it of list.items) {
      if (it.role !== undefined) expect(it.layerId).toBe(BuiltinIds.layers.crossReferences);
    }
  });

  it('buildAffectedItems nach Verschieben: Objekt-Item vor Querverweis-Item, Schlüssel wie Neuaufbau', () => {
    const { editor, page3, coil } = setup();
    const before = editor.getState();
    const r = editor.execute(moveObjects([coil], 4_800, 0));
    expect(r.ok).toBe(true);
    const s = editor.getState();
    const model = computeCrossReferences(s);
    const res = buildAffectedItems(
      s,
      { language: 'de', purpose: 'screen', crossReferences: model },
      { objectIds: [coil], previous: before, crossReferenceObjectIds: [coil] },
      { pageId: page3 },
    );
    expect(res.changed.map((i) => displayItemKey(i))).toEqual([coil, crossReferenceItemId(coil)]);
    const full = buildPageDisplayList(page3, { ...sceneContext(s), crossReferences: model });
    for (const it of res.changed) {
      const same = must(full.items.find((f) => displayItemKey(f) === displayItemKey(it)));
      expect(JSON.stringify(it)).toBe(JSON.stringify(same));
    }
  });

  it('PageRenderer: Querverweis-Update ersetzt nicht das Objekt-Item; Auswahl zeichnet das Objekt', () => {
    const { editor, page3, coil } = setup();
    const s = editor.getState();
    const list = buildPageDisplayList(page3, sceneContext(s));
    const objectItem = must(list.items.find((i) => idOf(i) === coil && !isCrossReferenceItem(i)));
    const xrefItem = must(list.items.find((i) => idOf(i) === coil && isCrossReferenceItem(i)));
    const scene = fakeCanvas();
    const overlay = fakeCanvas();
    const env = manualEnv();
    const r = createPageRenderer(scene, overlay, env);
    r.setViewport({ width: 1280, height: 900, devicePixelRatio: 1 });
    r.setCamera({ center: { x: 21_000, y: 14_850 }, scale: 0.03 });
    r.setLayers([...s.layers.values()]);
    r.setDisplayList(list);
    env.flush();
    const drawn = r.getStats().drawnItems;
    // nur das Querverweis-Item entfernen → das Objekt bleibt
    r.updateItems([], [crossReferenceItemId(coil)]);
    env.flush();
    expect(r.getStats().drawnItems).toBe(drawn - 1);
    // wieder einfügen und beide ersetzen: Anzahl unverändert (kein Duplikat, kein Verlust)
    r.updateItems([xrefItem], []);
    env.flush();
    expect(r.getStats().drawnItems).toBe(drawn);
    r.updateItems([objectItem, xrefItem], []);
    r.updateItems([xrefItem], []);
    env.flush();
    expect(r.getStats().drawnItems).toBe(drawn);
    // Auswahl im Overlay: das Objekt-Item wird hervorgehoben (vorher: kein Objekt-Item bekannt)
    const base = {
      hoverId: null,
      preview: [],
      selectionBox: null,
      snapMarker: null,
    };
    r.setOverlay({ ...base, selectedIds: new Set<EntityId>() });
    env.flush();
    const idle = overlay.ctx.calls.length;
    overlay.ctx.calls = [];
    r.setOverlay({ ...base, selectedIds: new Set([coil]) });
    env.flush();
    expect(overlay.ctx.calls.length).toBeGreaterThan(idle);
    r.updateItems([], [coil]);
    env.flush();
    expect(r.getStats().drawnItems).toBe(drawn - 2);
  });
});
