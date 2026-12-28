import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  DisplayItem,
  DocumentSnapshot,
  DocumentState,
  EntityId,
  Layer,
  OverlayState,
  PageDisplayList,
} from '@ecad/core';
import {
  BuiltinIds,
  approximateTextMetrics,
  computeCrossReferences,
  createCrossReferenceEngine,
  createDocumentEditor,
  deleteObjects,
  getObjectBounds,
  layoutCrossReferences,
  moveObjects,
} from '@ecad/core';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import {
  CrossReferenceLayerId,
  OverlayColors,
  buildAffectedItems,
  buildPageDisplayList,
  createPageRenderer,
  crossReferenceItemId,
  displayItemKey,
  displayListToJson,
  displayListToSvg,
  drawOverlay,
  drawScene,
  isCrossReferenceItem,
  type CanvasLike,
  type RendererEnvironment,
} from '../src/index';
import { RecordingContext, nonIntegerNumbers, sceneContext, stateOf } from './helpers';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'golden');
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';

function expectGolden(name: string, actual: string): void {
  const file = join(dir, name);
  if (update) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, actual, 'utf8');
    return;
  }
  expect(existsSync(file), `Golden-Datei fehlt: ${name} (ECAD_UPDATE_GOLDEN=1)`).toBe(true);
  expect(actual).toBe(readFileSync(file, 'utf8'));
}

function must<T>(v: T | undefined | null): T {
  if (v === undefined || v === null) throw new Error('missing');
  return v;
}

const golden = buildGoldenCrossReferenceDocument();
const state = stateOf(golden);

function pageByNumber(s: DocumentState, n: number, fn = 'A1'): EntityId {
  return must(
    [...s.pages.values()].find(
      (p) => p.number === n && s.structureNodes.get(p.functionNodeId ?? '')?.code === fn,
    ),
  ).id;
}

function instanceByKey(s: DocumentState, key: string, page: number): EntityId {
  const pageId = pageByNumber(s, page);
  return must(
    [...s.pageObjects.values()].find(
      (o) =>
        o.kind === 'symbol' &&
        o.pageId === pageId &&
        s.projectSymbols.get(o.symbolId)?.definition.key === key,
    ),
  ).id;
}

const page3 = pageByNumber(state, 3);
const page5 = pageByNumber(state, 5);
const page7 = pageByNumber(state, 7);
const coil = instanceByKey(state, 'test.xref.coil', 3);
const no5 = instanceByKey(state, 'test.xref.contact.no', 5);

const xrefItems = (list: PageDisplayList): DisplayItem[] => list.items.filter(isCrossReferenceItem);
const objectItems = (list: PageDisplayList): DisplayItem[] =>
  list.items.filter((i) => i.source.type === 'object' && !isCrossReferenceItem(i));
const texts = (items: readonly DisplayItem[]): string[] =>
  items.flatMap((i) => i.commands.flatMap((c) => (c.op === 'text' ? [c.text] : [])));
const objectIdOf = (i: DisplayItem): EntityId =>
  i.source.type === 'object' ? i.source.objectId : '';

function withXrefLayer(snapshot: DocumentSnapshot, patch: Partial<Layer>): DocumentSnapshot {
  return {
    ...snapshot,
    layers: snapshot.layers.map((l) => (l.id === CrossReferenceLayerId ? { ...l, ...patch } : l)),
  };
}

describe('Querverweise in der Display-Liste (M4 T6)', () => {
  it('T6-1 Golden page-xref-3/5/7 (JSON + SVG), ganzzahlig, deterministisch', () => {
    const pages: [number, EntityId][] = [
      [3, page3],
      [5, page5],
      [7, page7],
    ];
    for (const [n, id] of pages) {
      const list = buildPageDisplayList(id, sceneContext(state));
      expect(nonIntegerNumbers(list)).toEqual([]);
      expect(xrefItems(list).length).toBeGreaterThan(0);
      const again = buildPageDisplayList(
        id,
        sceneContext(stateOf(buildGoldenCrossReferenceDocument())),
      );
      expect(displayListToJson(again)).toBe(displayListToJson(list));
      expectGolden(`page-xref-${String(n)}.displaylist.json`, displayListToJson(list));
      expectGolden(`page-xref-${String(n)}.svg`, displayListToSvg(list));
    }
  });

  it('Modell aus SceneContext.crossReferences ergibt dieselbe Liste wie die Eigenberechnung', () => {
    const model = createCrossReferenceEngine(state).get();
    for (const id of [page3, page5, page7]) {
      const own = buildPageDisplayList(id, sceneContext(state));
      const given = buildPageDisplayList(id, { ...sceneContext(state), crossReferences: model });
      expect(displayListToJson(given)).toBe(displayListToJson(own));
    }
  });

  it('Spule Seite 3: Kontaktspiegel mit Linien und Texten /5.3, /7.1, =A2/1.2', () => {
    const list = buildPageDisplayList(page3, sceneContext(state));
    const item = must(xrefItems(list).find((i) => objectIdOf(i) === coil));
    expect(item.commands.some((c) => c.op === 'line')).toBe(true);
    const t = texts([item]);
    expect(t.some((x) => x.includes('/5.3'))).toBe(true);
    expect(t.some((x) => x.includes('/7.1'))).toBe(true);
    expect(t.some((x) => x.includes('=A2/1.2'))).toBe(true);
    // Farbe/Linienstil vom Layer crossReferences
    const layer = must(state.layers.get(CrossReferenceLayerId));
    for (const c of item.commands) {
      if (c.op === 'text') expect(c.color).toBe(layer.color);
      if (c.op === 'line') expect(c.stroke.color).toBe(layer.color);
    }
    const contact = buildPageDisplayList(page5, sceneContext(state));
    expect(texts(xrefItems(contact).filter((i) => objectIdOf(i) === no5))).toEqual(['/3.2']);
  });

  it('Querverweis-Item direkt nach dem Objekt-Item, Hüllkörper = Layout, Objekt-Hüllkörper unverändert', () => {
    const model = computeCrossReferences(state);
    for (const pageId of [page3, page5, page7]) {
      const list = buildPageDisplayList(pageId, sceneContext(state));
      const hidden = buildPageDisplayList(
        pageId,
        sceneContext(stateOf(withXrefLayer(golden, { visible: false }))),
      );
      // Objekt-Items bytegleich mit und ohne Querverweise (Symbol-Hüllkörper wächst nicht)
      expect(JSON.stringify(objectItems(list))).toBe(JSON.stringify(objectItems(hidden)));
      expect(xrefItems(hidden)).toEqual([]);
      list.items.forEach((it, i) => {
        if (!isCrossReferenceItem(it)) return;
        const prev = must(list.items[i - 1]);
        expect(isCrossReferenceItem(prev)).toBe(false);
        expect(objectIdOf(prev)).toBe(objectIdOf(it));
        const layout = must(
          layoutCrossReferences(state, model, objectIdOf(it), approximateTextMetrics),
        );
        expect(it.bounds).toEqual(layout.bounds);
        expect(it.layerId).toBe(BuiltinIds.layers.crossReferences);
      });
      // Objekt-Hüllkörper wie core (ohne Querverweise)
      for (const it of objectItems(list)) {
        const o = must(state.pageObjects.get(objectIdOf(it)));
        if (o.kind !== 'line' && o.kind !== 'text') continue;
        expect(it.bounds).toEqual(getObjectBounds(o, approximateTextMetrics));
      }
    }
  });

  it('T6-2 Layer unsichtbar → keine Querverweis-Items (screen); printable false → keine im Druck', () => {
    const invisible = stateOf(withXrefLayer(golden, { visible: false }));
    expect(xrefItems(buildPageDisplayList(page3, sceneContext(invisible, 'screen')))).toEqual([]);
    expect(
      xrefItems(buildPageDisplayList(page3, sceneContext(invisible, 'print'))).length,
    ).toBeGreaterThan(0);
    const noPrint = stateOf(withXrefLayer(golden, { printable: false }));
    expect(xrefItems(buildPageDisplayList(page3, sceneContext(noPrint, 'print')))).toEqual([]);
    expect(
      xrefItems(buildPageDisplayList(page3, sceneContext(noPrint, 'screen'))).length,
    ).toBeGreaterThan(0);
  });

  it('Quellobjekt-Layer unsichtbar → auch kein Querverweis-Item', () => {
    const snap: DocumentSnapshot = {
      ...golden,
      layers: golden.layers.map((l) =>
        l.id === BuiltinIds.layers.symbols ? { ...l, visible: false } : l,
      ),
    };
    const list = buildPageDisplayList(page3, sceneContext(stateOf(snap)));
    for (const it of xrefItems(list)) {
      const o = must(state.pageObjects.get(objectIdOf(it)));
      expect(o.layerId).not.toBe(BuiltinIds.layers.symbols);
    }
    expect(xrefItems(list).some((i) => objectIdOf(i) === coil)).toBe(false);
  });
});

/** Editor mit mitlaufender Engine (wie DocumentAdapter/EditorController in T7). */
function harness() {
  const editor = createDocumentEditor(stateOf(golden), {
    generateId: createSequentialIdGenerator('render-xref'),
    now: () => 0,
  });
  const engine = createCrossReferenceEngine(editor.getState());
  let last: { delta: ChangeSet | null; previous: DocumentState } | null = null;
  let previous = editor.getState();
  let upd = { all: false, changedObjectIds: new Set<EntityId>() as ReadonlySet<EntityId> };
  editor.onStateChanged((e) => {
    upd = engine.update(e.state, e.origin === 'reset' ? null : e.delta);
    last = { delta: e.origin === 'reset' ? null : e.delta, previous };
    previous = e.state;
  });
  return { editor, engine, update: () => upd, last: () => must(last) };
}

/** Objekt-IDs einer Seite aus einem ChangeSet (wie EditorController). */
function objectIdsOn(delta: ChangeSet, pageId: EntityId): EntityId[] {
  const out: EntityId[] = [];
  for (const c of delta.changes) {
    if (c.kind !== 'pageObject') continue;
    if ((c.after ?? c.before)?.pageId === pageId) out.push(c.id);
  }
  return out;
}

describe('Inkrementelle Aktualisierung der Querverweise (M4 T6-3)', () => {
  it('Kontakt Seite 5 verschieben → Seite 3: genau 1 Item (Spiegel der Spule); Seite 5: Kontakt + Querverweis', () => {
    const h = harness();
    must(h.editor.execute(moveObjects([no5], 3 * 4_800, 0)).ok ? true : null);
    const s = h.editor.getState();
    const u = h.update();
    expect(u.all).toBe(false);
    const { delta, previous } = h.last();
    const ctx = {
      language: 'de' as const,
      purpose: 'screen' as const,
      crossReferences: h.engine.get(),
    };
    const change = (pageId: EntityId) => ({
      objectIds: objectIdsOn(must(delta), pageId),
      previous,
      crossReferenceObjectIds: u.changedObjectIds,
    });

    const p3 = buildAffectedItems(s, ctx, change(page3), { pageId: page3 });
    expect(p3.changed).toHaveLength(1);
    expect(p3.removedObjectIds).toEqual([]);
    const coilItem = must(p3.changed[0]);
    expect(isCrossReferenceItem(coilItem)).toBe(true);
    expect(objectIdOf(coilItem)).toBe(coil);
    expect(texts([coilItem]).some((t) => t.includes('/5.6'))).toBe(true);

    const p5 = buildAffectedItems(s, ctx, change(page5), { pageId: page5 });
    expect(p5.changed.map((i) => displayItemKey(i))).toEqual([no5, crossReferenceItemId(no5)]);

    // inkrementell = Neuaufbau (je Schlüssel)
    for (const [pageId, res] of [
      [page3, p3],
      [page5, p5],
    ] as const) {
      const full = buildPageDisplayList(pageId, {
        ...sceneContext(s),
        crossReferences: h.engine.get(),
      });
      for (const it of res.changed) {
        const same = must(full.items.find((f) => displayItemKey(f) === displayItemKey(it)));
        expect(JSON.stringify(it)).toBe(JSON.stringify(same));
      }
    }
  });

  it('Kontakt löschen → Seite 5: Objekt entfernt; Seite 3: Spiegel der Spule neu', () => {
    const h = harness();
    must(h.editor.execute(deleteObjects([no5])).ok ? true : null);
    const s = h.editor.getState();
    const u = h.update();
    const { delta, previous } = h.last();
    const ctx = {
      language: 'de' as const,
      purpose: 'screen' as const,
      crossReferences: h.engine.get(),
    };
    const p5 = buildAffectedItems(
      s,
      ctx,
      {
        objectIds: objectIdsOn(must(delta), page5),
        previous,
        crossReferenceObjectIds: u.changedObjectIds,
      },
      { pageId: page5 },
    );
    expect(p5.removedObjectIds).toContain(no5);
    expect(p5.changed.some((i) => objectIdOf(i) === no5)).toBe(false);
    const p3 = buildAffectedItems(
      s,
      ctx,
      { objectIds: [], previous, crossReferenceObjectIds: u.changedObjectIds },
      { pageId: page3 },
    );
    const coilItem = must(p3.changed.find((i) => objectIdOf(i) === coil));
    expect(texts([coilItem]).some((t) => t.includes('/5.3'))).toBe(false);
  });

  it('Anzeige entfällt (Layer crossReferences unsichtbar) → nur Querverweis-Schlüssel entfernt', () => {
    const s = stateOf(withXrefLayer(golden, { visible: false }));
    const res = buildAffectedItems(
      s,
      { language: 'de', purpose: 'screen' },
      { crossReferenceObjectIds: [coil] },
      { pageId: page3 },
    );
    expect(res.changed).toEqual([]);
    expect(res.removedObjectIds).toEqual([crossReferenceItemId(coil)]);
  });

  it('crossReferencesAll → alle Querverweis-Items der Seite (wie Neuaufbau)', () => {
    const res = buildAffectedItems(
      state,
      { language: 'de', purpose: 'screen' },
      { crossReferencesAll: true },
      { pageId: page3 },
    );
    const full = xrefItems(buildPageDisplayList(page3, sceneContext(state)));
    expect(JSON.stringify(res.changed)).toBe(JSON.stringify(full));
  });

  it('ohne Modell und ohne Querverweis-Angaben: Verhalten wie M3 (keine Querverweis-Items)', () => {
    const res = buildAffectedItems(
      state,
      { language: 'de', purpose: 'screen' },
      { objectIds: [coil] },
    );
    expect(res.changed.some(isCrossReferenceItem)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Bildschirm-Renderer
// ---------------------------------------------------------------------------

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

describe('PageRenderer mit Querverweis-Items', () => {
  const list = buildPageDisplayList(page3, sceneContext(state));
  const coilObjectItem = must(
    list.items.find((i) => objectIdOf(i) === coil && !isCrossReferenceItem(i)),
  );
  const coilXref = must(list.items.find((i) => objectIdOf(i) === coil && isCrossReferenceItem(i)));
  const view = {
    camera: { center: { x: 21_000, y: 14_850 }, scale: 0.03 },
    viewport: { width: 1280, height: 900, devicePixelRatio: 1 },
    visible: { minX: 0, minY: 0, maxX: 42_000, maxY: 29_700 },
  };

  it('Querverweis-Schlüssel entfernt nur das Querverweis-Item; Objekt-ID entfernt beide', () => {
    const scene = fakeCanvas();
    const env = manualEnv();
    const r = createPageRenderer(scene, fakeCanvas(), env);
    r.setViewport(view.viewport);
    r.setCamera(view.camera);
    r.setLayers([...state.layers.values()]);
    r.setDisplayList(list);
    env.flush();
    const drawn = r.getStats().drawnItems;
    r.updateItems([], [crossReferenceItemId(coil)]);
    env.flush();
    expect(r.getStats().drawnItems).toBe(drawn - 1);
    // wieder einfügen: direkt hinter das Objekt-Item
    r.updateItems([coilXref], []);
    env.flush();
    expect(r.getStats().drawnItems).toBe(drawn);
    // Ersetzen per Schlüssel ändert die Anzahl nicht
    r.updateItems([coilObjectItem, coilXref], []);
    env.flush();
    expect(r.getStats().drawnItems).toBe(drawn);
    r.updateItems([], [coil]);
    env.flush();
    expect(r.getStats().drawnItems).toBe(drawn - 2);
  });

  it('drawScene: Querverweis-Item entfällt mit ausgeblendetem Quellobjekt-Layer und mit Layer crossReferences', () => {
    const layers = new Map(state.layers);
    const base = drawScene(new RecordingContext(), list, { ...view, layers, grid: null });
    const xrefCount = xrefItems(list).length;
    const symbolsLayer = must(layers.get(BuiltinIds.layers.symbols));
    const hiddenSym = new Map(layers).set(symbolsLayer.id, { ...symbolsLayer, visible: false });
    const symbolXrefs = xrefItems(list).filter(
      (i) => state.pageObjects.get(objectIdOf(i))?.layerId === symbolsLayer.id,
    ).length;
    const symbolObjects = objectItems(list).filter((i) => i.layerId === symbolsLayer.id).length;
    const res = drawScene(new RecordingContext(), list, { ...view, layers: hiddenSym, grid: null });
    expect(res.drawnItems).toBe(base.drawnItems - symbolObjects - symbolXrefs);
    const xl = must(layers.get(CrossReferenceLayerId));
    const hiddenX = new Map(layers).set(xl.id, { ...xl, visible: false });
    const res2 = drawScene(new RecordingContext(), list, { ...view, layers: hiddenX, grid: null });
    expect(res2.drawnItems).toBe(base.drawnItems - xrefCount);
  });

  it('Auswahl im Overlay zeichnet das Objekt-Item, nicht das Querverweis-Item', () => {
    const scene = fakeCanvas();
    const overlay = fakeCanvas();
    const env = manualEnv();
    const r = createPageRenderer(scene, overlay, env);
    r.setViewport(view.viewport);
    r.setCamera(view.camera);
    r.setDisplayList(list);
    r.setOverlay({
      selectedIds: new Set([coil]),
      hoverId: null,
      preview: [],
      selectionBox: null,
      snapMarker: null,
    });
    env.flush();
    const textsDrawn = overlay.ctx.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0]);
    for (const t of texts([coilXref])) expect(textsDrawn).not.toContain(t);
  });

  it('Overlay: crossReferenceHover (Rahmen + Unterstreichung) und jumpMarker (Rahmen)', () => {
    const base: OverlayState = {
      selectedIds: new Set(),
      hoverId: null,
      preview: [],
      selectionBox: null,
      snapMarker: null,
    };
    const box = { minX: 1000, minY: 2000, maxX: 3000, maxY: 2500 };
    const empty = new RecordingContext();
    drawOverlay(empty, base, new Map(), view);
    const hover = new RecordingContext();
    drawOverlay(hover, { ...base, crossReferenceHover: box }, new Map(), view);
    expect(hover.count('rect') - empty.count('rect')).toBe(1);
    expect(hover.count('lineTo') - empty.count('lineTo')).toBe(1);
    expect(
      hover.calls.filter(
        (c) => c.name === 'stroke' && c.args[0] === OverlayColors.crossReferenceHover,
      ).length,
    ).toBe(2);
    const jump = new RecordingContext();
    drawOverlay(jump, { ...base, jumpMarker: box }, new Map(), view);
    expect(jump.count('rect') - empty.count('rect')).toBe(1);
    const rect = must(jump.calls.find((c) => c.name === 'rect'));
    const [x, y, w, h] = rect.args as number[];
    expect(must(x)).toBeLessThan(box.minX);
    expect(must(y)).toBeLessThan(box.minY);
    expect(must(w)).toBeGreaterThan(box.maxX - box.minX);
    expect(must(h)).toBeGreaterThan(box.maxY - box.minY);
    expect(
      jump.calls.some((c) => c.name === 'stroke' && c.args[0] === OverlayColors.jumpMarker),
    ).toBe(true);
  });
});
