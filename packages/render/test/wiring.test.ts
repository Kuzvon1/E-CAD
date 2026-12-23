import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  DisplayItem,
  DocumentSnapshot,
  DrawCommand,
  JunctionObject,
  Layer,
  PageObject,
  SymbolInstanceObject,
  WireObject,
} from '@ecad/core';
import {
  BuiltinIds,
  JunctionLimits,
  WireColorDisplayValues,
  approximateTextMetrics,
  createPageQueries,
  layoutWire,
} from '@ecad/core';
import { buildGoldenWiringDocument } from '@ecad/core/test-support';
import {
  OverlayColors,
  buildAffectedItems,
  buildObjectItems,
  buildPageDisplayList,
  collectAffectedObjectIds,
  displayListToJson,
  displayListToSvg,
  drawOverlay,
  wireDisplayColor,
} from '../src/index';
import {
  RecordingContext,
  nonIntegerNumbers,
  sceneContext,
  stateOf,
  withoutCrossReferences,
} from './helpers';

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

// M2/M3-Golden ohne Querverweise (M4: eigene Golden page-xref-*)
const golden = withoutCrossReferences(buildGoldenWiringDocument());
const state = stateOf(golden);
const pageIds = [...golden.pages].sort((a, b) => a.number - b.number).map((p) => p.id);
const page1 = must(pageIds[0]);

const objectsOf = (snapshot: DocumentSnapshot, kind: PageObject['kind'], pageId?: string) =>
  snapshot.pageObjects.filter(
    (o) => o.kind === kind && (pageId === undefined || o.pageId === pageId),
  );
const wiresOf = (snapshot: DocumentSnapshot): WireObject[] =>
  objectsOf(snapshot, 'wire') as WireObject[];
const itemOf = (items: readonly DisplayItem[], id: string): DisplayItem =>
  must(items.find((i) => i.source.type === 'object' && i.source.objectId === id));
const texts = (items: readonly DisplayItem[]): string[] =>
  items.flatMap((i) => i.commands.flatMap((c) => (c.op === 'text' ? [c.text] : [])));
const polylineOf = (item: DisplayItem): Extract<DrawCommand, { op: 'polyline' }> =>
  must(
    item.commands.find((c): c is Extract<DrawCommand, { op: 'polyline' }> => c.op === 'polyline'),
  );

function withLayer(
  snapshot: DocumentSnapshot,
  layerId: string,
  patch: Partial<Layer>,
): DocumentSnapshot {
  return {
    ...snapshot,
    layers: snapshot.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l)),
  };
}

describe('Leitungen, Knoten, Verbinder in der Display-Liste (T7)', () => {
  it('Golden page-wiring-1/2 (JSON + SVG), ganzzahlig, deterministisch', () => {
    pageIds.forEach((id, i) => {
      const list = buildPageDisplayList(id, sceneContext(state));
      expect(nonIntegerNumbers(list)).toEqual([]);
      const again = buildPageDisplayList(
        id,
        sceneContext(stateOf(withoutCrossReferences(buildGoldenWiringDocument()))),
      );
      expect(displayListToJson(again)).toBe(displayListToJson(list));
      expectGolden(`page-wiring-${String(i + 1)}.displaylist.json`, displayListToJson(list));
      expectGolden(`page-wiring-${String(i + 1)}.svg`, displayListToSvg(list));
    });
  });

  it('ein Item je Objekt, Hüllkörper = PageQueries.getBounds', () => {
    const queries = createPageQueries(state, approximateTextMetrics);
    for (const id of pageIds) {
      const list = buildPageDisplayList(id, sceneContext(state));
      const objects = golden.pageObjects.filter((o) => o.pageId === id);
      const items = list.items.filter((i) => i.source.type === 'object');
      expect(items).toHaveLength(objects.length);
      for (const o of objects) expect(itemOf(items, o.id).bounds).toEqual(queries.getBounds(o));
    }
  });

  it('ausgeschaltete Leitungsnummern lassen Linienbeschriftungen nicht elektrischer Seiten stehen', () => {
    const numbered = wiresOf(golden).filter(
      (w) => w.pageId === page1 && w.attributes.number !== '',
    );
    const labels = (kind: 'schematic' | 'singleLine'): string[] => {
      const snapshot: DocumentSnapshot = {
        ...golden,
        settings: {
          ...golden.settings,
          wires: { ...golden.settings.wires, showWireNumbers: false },
        },
        // Nur Leitungen: Symbole und Verbinder der Vorlage gehören nicht auf jede Seitenart.
        pages: golden.pages.map((p) => (p.id === page1 ? { ...p, kind } : p)),
        pageObjects: golden.pageObjects.flatMap((o) => {
          if (o.pageId !== page1) return [o];
          if (o.kind !== 'wire') return [];
          const free = (x: number) => ({ type: 'free' as const, point: { x, y: 2000 } });
          return [{ ...o, from: free(2000), to: free(8000), vertices: [] }];
        }),
      };
      const list = buildPageDisplayList(page1, sceneContext(stateOf(snapshot)));
      return numbered.flatMap((w) => texts([itemOf(list.items, w.id)]));
    };
    expect(numbered.length).toBeGreaterThan(0);
    expect(labels('schematic')).toEqual([]);
    expect(labels('singleLine').length).toBeGreaterThan(0);
  });

  it('Leitung: Linienzug aus layoutWire, Layerstil, Nummer nur wenn sichtbar', () => {
    const list = buildPageDisplayList(page1, sceneContext(state));
    const wiresLayer = must(state.layers.get(BuiltinIds.layers.wires));
    for (const w of wiresOf(golden).filter((x) => x.pageId === page1)) {
      const item = itemOf(list.items, w.id);
      expect(item.layerId).toBe(w.layerId);
      const pl = polylineOf(item);
      expect(pl.points).toEqual(layoutWire(state, w).points.flatMap((p) => [p.x, p.y]));
      expect(pl.closed).toBe(false);
      expect(pl.stroke?.color).toBe(wiresLayer.color);
      expect(pl.stroke?.width).toBe(w.stroke.width ?? wiresLayer.lineWidth);
      const visible = w.attributes.number !== '' && w.label?.visible !== false;
      expect(texts([item])).toEqual(visible ? [w.attributes.number] : []);
    }
  });

  it('Knoten: Punkt bei auto ab 3 Leitungen und bei dot, nie bei plain', () => {
    const lists = pageIds.map((id) => buildPageDisplayList(id, sceneContext(state)));
    const all = lists.flatMap((l) => l.items);
    for (const j of objectsOf(golden, 'junction') as JunctionObject[]) {
      const n = state.getAttachedWireIds(j.id).length;
      const dot = j.style === 'dot' || (j.style === 'auto' && n >= 3);
      const item = itemOf(all, j.id);
      if (dot) {
        expect(item.commands).toEqual([
          {
            op: 'circle',
            cx: j.position.x,
            cy: j.position.y,
            r: JunctionLimits.dotRadius,
            stroke: null,
            fill: must(state.layers.get(j.layerId)).color,
          },
        ]);
      } else expect(item.commands).toEqual([]);
    }
    // Golden enthält jede Variante
    const styles = (objectsOf(golden, 'junction') as JunctionObject[]).map(
      (j) => `${j.style}:${String(state.getAttachedWireIds(j.id).length)}`,
    );
    expect(styles).toEqual(
      expect.arrayContaining(['auto:3', 'auto:4', 'auto:2', 'dot:2', 'plain:2']),
    );
  });

  it('Verbinder: Grafik + Beschriftung (Potenzialname, Bezeichnung)', () => {
    const list = buildPageDisplayList(page1, sceneContext(state));
    const names = ['L1', 'N', 'PE', 'X1'];
    const connectors = golden.pageObjects.filter(
      (o) => o.pageId === page1 && (o.kind === 'potentialConnector' || o.kind === 'continuation'),
    );
    expect(texts(connectors.map((c) => itemOf(list.items, c.id))).sort()).toEqual(names.sort());
    for (const c of connectors) {
      const item = itemOf(list.items, c.id);
      expect(item.commands.filter((x) => x.op !== 'text').length).toBeGreaterThan(1);
    }
  });

  it('Layer wireLabels unsichtbar → keine Nummern (screen), Linien unverändert; Druck nach printable', () => {
    const hidden = stateOf(withLayer(golden, BuiltinIds.layers.wireLabels, { visible: false }));
    const a = buildPageDisplayList(page1, sceneContext(state));
    const b = buildPageDisplayList(page1, sceneContext(hidden));
    const wireIds = wiresOf(golden)
      .filter((w) => w.pageId === page1)
      .map((w) => w.id);
    expect(texts(wireIds.map((id) => itemOf(a.items, id))).length).toBeGreaterThan(0);
    expect(texts(wireIds.map((id) => itemOf(b.items, id)))).toEqual([]);
    for (const id of wireIds)
      expect(polylineOf(itemOf(b.items, id))).toEqual(polylineOf(itemOf(a.items, id)));
    // Druck: sichtbar egal, nur printable
    const printed = buildPageDisplayList(page1, sceneContext(hidden, 'print'));
    expect(texts(wireIds.map((id) => itemOf(printed.items, id))).length).toBeGreaterThan(0);
    const noPrint = stateOf(withLayer(golden, BuiltinIds.layers.wireLabels, { printable: false }));
    const printed2 = buildPageDisplayList(page1, sceneContext(noPrint, 'print'));
    expect(texts(wireIds.map((id) => itemOf(printed2.items, id)))).toEqual([]);
  });

  it('settings.wires.showWireNumbers = false → keine Nummern', () => {
    const off = stateOf({
      ...golden,
      settings: { ...golden.settings, wires: { ...golden.settings.wires, showWireNumbers: false } },
    });
    const list = buildPageDisplayList(page1, sceneContext(off));
    const wireItems = wiresOf(golden)
      .filter((w) => w.pageId === page1)
      .map((w) => itemOf(list.items, w.id));
    expect(texts(wireItems)).toEqual([]);
  });

  it('Layer wires unsichtbar → Leitungen und Knoten fehlen (screen)', () => {
    const hidden = stateOf(withLayer(golden, BuiltinIds.layers.wires, { visible: false }));
    const list = buildPageDisplayList(page1, sceneContext(hidden));
    const ids = new Set(
      list.items.flatMap((i) => (i.source.type === 'object' ? [i.source.objectId] : [])),
    );
    for (const o of golden.pageObjects.filter((x) => x.pageId === page1)) {
      expect(ids.has(o.id)).toBe(o.kind !== 'wire' && o.kind !== 'junction');
    }
  });

  it('wireColors: true → Leitungsfarbe nach erstem Kürzel, ohne Farbe Layerfarbe', () => {
    const ctx = { ...sceneContext(state), wireColors: true };
    const lists = pageIds.map((id) => buildPageDisplayList(id, ctx));
    const plain = pageIds.map((id) => buildPageDisplayList(id, sceneContext(state)));
    const layerColor = must(state.layers.get(BuiltinIds.layers.wires)).color;
    let colored = 0;
    for (const w of wiresOf(golden)) {
      const items = lists.flatMap((l) => l.items);
      const pl = polylineOf(itemOf(items, w.id));
      const expected =
        w.attributes.color === null
          ? layerColor
          : WireColorDisplayValues[w.attributes.color.slice(0, 2) as 'BK'];
      if (w.attributes.color !== null) colored++;
      expect(pl.stroke?.color).toBe(expected);
      // Breite und Linienart unverändert
      const before = polylineOf(
        itemOf(
          plain.flatMap((l) => l.items),
          w.id,
        ),
      );
      expect(pl.stroke?.width).toBe(before.stroke?.width);
      expect(pl.stroke?.lineType).toBe(before.stroke?.lineType);
    }
    expect(colored).toBeGreaterThanOrEqual(4);
    expect(wireDisplayColor('GNYE')).toBe(WireColorDisplayValues.GN);
    expect(wireDisplayColor('WH')).toBe('#5a5a5a');
    expect(wireDisplayColor(null)).toBeNull();
    expect(wireDisplayColor('XX')).toBeNull();
  });

  it('ohne Zustand im Objektkontext: leere Befehlsliste statt Absturz', () => {
    const w = must(wiresOf(golden)[0]);
    const [item] = buildObjectItems(w, {
      layers: state.layers,
      metrics: approximateTextMetrics,
      language: 'de',
    });
    expect(must(item).commands).toEqual([]);
  });
});

describe('Inkrementelle Aktualisierung (T7)', () => {
  /** Golden-Dokument plus dritte Leitung an der Spule `-K1` (Doppelanschluss an c1). */
  function withThirdWire(): { snapshot: DocumentSnapshot; coil: SymbolInstanceObject } {
    const coil = must(
      golden.pageObjects.find(
        (o): o is SymbolInstanceObject =>
          o.kind === 'symbol' && o.pageId === page1 && state.getAttachedWireIds(o.id).length === 2,
      ),
    );
    const extra: WireObject = {
      ...must(wiresOf(golden)[0]),
      id: '00000000-0000-4000-8000-00000000ffff',
      z: 999,
      from: { type: 'connection', objectId: coil.id, connectionId: 'c1' },
      to: { type: 'free', point: { x: 1200, y: 1200 } },
      vertices: [],
      label: null,
    };
    return {
      snapshot: { ...golden, pageObjects: [...golden.pageObjects, extra] },
      coil,
    };
  }

  it('Verschieben eines Symbols mit 3 Leitungen → genau 4 Items, gleich dem Neuaufbau', () => {
    const { snapshot, coil } = withThirdWire();
    const before = stateOf(snapshot);
    expect(before.getAttachedWireIds(coil.id)).toHaveLength(3);
    const moved: SymbolInstanceObject = {
      ...coil,
      position: { x: coil.position.x + 2000, y: coil.position.y + 800 },
    };
    const after = stateOf({
      ...snapshot,
      pageObjects: snapshot.pageObjects.map((o) => (o.id === coil.id ? moved : o)),
    });
    const ctx = { language: 'de' as const, purpose: 'screen' as const };
    for (const previous of [before, undefined]) {
      const res = buildAffectedItems(after, ctx, { objectIds: [coil.id], previous });
      expect(res.removedObjectIds).toEqual([]);
      expect(res.changed).toHaveLength(4);
      const full = buildPageDisplayList(page1, sceneContext(after));
      for (const it of res.changed) {
        if (it.source.type !== 'object') throw new Error('object item expected');
        expect(it).toEqual(itemOf(full.items, it.source.objectId));
      }
      const ids = res.changed.map((i) => (i.source.type === 'object' ? i.source.objectId : ''));
      expect(new Set(ids)).toEqual(new Set([coil.id, ...before.getAttachedWireIds(coil.id)]));
    }
  });

  it('Knoten verschieben → Knoten + angehängte Leitungen', () => {
    const j = must(
      (objectsOf(golden, 'junction', page1) as JunctionObject[]).find(
        (x) => state.getAttachedWireIds(x.id).length === 4,
      ),
    );
    const ids = collectAffectedObjectIds(state, { objectIds: [j.id], previous: state });
    expect(ids).toEqual([j.id, ...state.getAttachedWireIds(j.id)]);
  });

  it('Leitung gelöscht (mit previous) → Knoten neu, Punkt fällt bei T → Ecke weg', () => {
    const tee = must(
      (objectsOf(golden, 'junction', page1) as JunctionObject[]).find(
        (x) => x.style === 'auto' && state.getAttachedWireIds(x.id).length === 3,
      ),
    );
    const victim = must(state.getAttachedWireIds(tee.id)[0]);
    const after = stateOf({
      ...golden,
      pageObjects: golden.pageObjects.filter((o) => o.id !== victim),
    });
    const ctx = { language: 'de' as const, purpose: 'screen' as const };
    const res = buildAffectedItems(after, ctx, { objectIds: [victim], previous: state });
    expect(res.removedObjectIds).toEqual([victim]);
    const teeItem = itemOf(res.changed, tee.id);
    expect(teeItem.commands).toEqual([]);
    // Unveränderte Leitung (gleiche Anker) mit previous → Knoten nicht neu
    const other = must(state.getAttachedWireIds(tee.id)[1]);
    expect(collectAffectedObjectIds(state, { objectIds: [other], previous: state })).toEqual([
      other,
    ]);
    // ohne previous: vorsichtshalber die Knoten-Anker
    expect(collectAffectedObjectIds(state, { objectIds: [other] })).toContain(tee.id);
  });

  it('Potenzialdefinition umbenannt → ihre Verbinder', () => {
    const pL1 = must(golden.potentials.find((p) => p.name === 'L1'));
    const renamed = stateOf({
      ...golden,
      potentials: golden.potentials.map((p) => (p.id === pL1.id ? { ...p, name: 'L1.0' } : p)),
    });
    const ctx = { language: 'de' as const, purpose: 'screen' as const };
    const res = buildAffectedItems(renamed, ctx, { potentialIds: [pL1.id] });
    expect(res.changed.map((i) => (i.source.type === 'object' ? i.source.objectId : ''))).toEqual(
      renamed.getPotentialConnectorIds(pL1.id),
    );
    expect(texts(res.changed)).toEqual(['L1.0']);
  });

  it('wireColors wirkt auch inkrementell', () => {
    const w = must(wiresOf(golden).find((x) => x.attributes.color === 'BU'));
    const res = buildAffectedItems(
      state,
      { language: 'de', purpose: 'screen', wireColors: true },
      { objectIds: [w.id], previous: state },
    );
    expect(polylineOf(itemOf(res.changed, w.id)).stroke?.color).toBe(WireColorDisplayValues.BU);
  });
});

describe('Overlay M3 (T7)', () => {
  const camera = { center: { x: 21_000, y: 14_850 }, scale: 0.03 };
  const viewport = { width: 1280, height: 900, devicePixelRatio: 1 };
  const visible = { minX: 0, minY: 0, maxX: 42_000, maxY: 29_700 };
  const base = {
    selectedIds: new Set<string>(),
    hoverId: null,
    preview: [] as DrawCommand[],
    selectionBox: null,
    snapMarker: null,
  };
  const list = buildPageDisplayList(page1, sceneContext(state));
  const byObject = new Map(
    list.items.flatMap((i) =>
      i.source.type === 'object' ? [[i.source.objectId, i] as const] : [],
    ),
  );

  it('netHighlight zeichnet Objekte in Hervorhebungsfarbe und markiert Punkte', () => {
    const wires = wiresOf(golden)
      .filter((w) => w.pageId === page1)
      .slice(0, 3);
    const rc = new RecordingContext();
    drawOverlay(
      rc,
      {
        ...base,
        netHighlight: {
          objectIds: new Set(wires.map((w) => w.id)),
          points: [
            { x: 4000, y: 2000 },
            { x: 4000, y: 3600 },
          ],
        },
      },
      byObject,
      { camera, viewport, visible },
    );
    const strokes = rc.calls.filter((c) => c.name === 'stroke');
    expect(strokes.some((c) => c.args[0] === OverlayColors.netHighlight)).toBe(true);
    const fills = rc.calls.filter((c) => c.name === 'fill');
    expect(fills.some((c) => c.args[0] === OverlayColors.netHighlight)).toBe(true);
    expect(rc.count('arc')).toBeGreaterThanOrEqual(2);
  });

  it('openEndMarkers: Kreuz je Punkt; ruleMarker: Ring in Farbe der Schwere', () => {
    const rc = new RecordingContext();
    drawOverlay(
      rc,
      {
        ...base,
        openEndMarkers: [
          { x: 6000, y: 10_000 },
          { x: 24_000, y: 11_000 },
        ],
        ruleMarker: { point: { x: 6000, y: 8000 }, severity: 'warning' },
      },
      byObject,
      { camera, viewport, visible },
    );
    expect(rc.count('lineTo')).toBe(4);
    const strokes = rc.calls.filter((c) => c.name === 'stroke').map((c) => c.args[0]);
    expect(strokes).toContain(OverlayColors.openEnd);
    expect(strokes).toContain(OverlayColors.ruleWarning);
    expect(rc.count('arc')).toBe(2);
  });

  it('Routing-Vorschau läuft über preview (Linienzug in Vorschaufarbe)', () => {
    const rc = new RecordingContext();
    drawOverlay(
      rc,
      {
        ...base,
        preview: [
          {
            op: 'polyline',
            points: [4000, 5000, 4000, 7000, 8000, 7000],
            closed: false,
            stroke: { color: '#000000', width: 25, lineType: 'solid' },
            fill: null,
          },
        ],
      },
      byObject,
      { camera, viewport, visible },
    );
    expect(rc.calls.filter((c) => c.name === 'stroke').map((c) => c.args[0])).toEqual([
      OverlayColors.preview,
    ]);
  });

  it('ohne M3-Felder keine zusätzlichen Zeichenaufrufe', () => {
    const rc = new RecordingContext();
    drawOverlay(rc, base, byObject, { camera, viewport, visible });
    expect(rc.count('stroke')).toBe(0);
    expect(rc.count('fill')).toBe(0);
  });
});
