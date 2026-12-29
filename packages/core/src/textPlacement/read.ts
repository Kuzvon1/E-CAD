import type { DocumentState } from '../contracts/commands';
import type { CrossReferenceModel } from '../contracts/crossReference';
import { CrossReferencePlacementKeys } from '../contracts/crossReference';
import type { SymbolInstanceObject } from '../contracts/device';
import { BuiltinIds, type EntityId, type PageObject } from '../contracts/document';
import type { ResolvedSymbolText } from '../contracts/editing';
import type { Box, Point, Vec2 } from '../contracts/geometry';
import type { TextMetricsProvider } from '../contracts/query';
import type { SymbolGraphic } from '../contracts/symbol';
import type {
  GetMovableTexts,
  HitMovableText,
  MovableText,
  MovableTextKind,
} from '../contracts/textPlacement';
import type { ConnectorObject, WireObject } from '../contracts/wiring';
import { crossReferenceTextSlot, layoutCrossReferences } from '../crossReference/layout';
import { rotateVector } from '../geometry/angle';
import { boxContainsPoint, boxExpand, boxFromPoints, boxUnionAll } from '../geometry/box';
import { wireLabelsEnabled } from '../rules/discipline';
import { layoutSymbolInstance } from '../symbols/layout';
import { createStateDesignationFormatter, resolveSymbolTextValues } from '../symbols/textValues';
import { DescenderFactor, layoutText, type TextLayoutInput } from '../text/layout';
import { layoutConnector, layoutWire, wireLabelTextInput, WireLabelStyle } from '../wiring/layout';

/**
 * Verschiebbare Texte (M13, ADR 0084). Lage und Inhalt stammen ausschließlich aus den Layoutfunktionen,
 * die auch Bild, PDF und DXF zeichnen; hier entstehen daraus nur die Flächen zum Anfassen.
 */

/** Text samt seiner Spiegellinien (nur für die Treffertoleranz von den Textzeilen getrennt). */
interface Found {
  readonly text: MovableText;
  readonly lines: readonly Box[];
}

const NoOffset: Point = { x: 0, y: 0 };

/** Rundet nach außen auf ganze Einheiten; Gleitkommarauschen der Drehung zählt nicht. */
const outward = (b: Box): Box => ({
  minX: Math.floor(b.minX + 1e-6) + 0,
  minY: Math.floor(b.minY + 1e-6) + 0,
  maxX: Math.ceil(b.maxX - 1e-6) + 0,
  maxY: Math.ceil(b.maxY - 1e-6) + 0,
});

/** Je nichtleerer Zeile ein Rechteck von der Versalhöhe bis zur Unterlänge. */
function lineAreas(input: TextLayoutInput, metrics: TextMetricsProvider): Box[] {
  const layout = layoutText(input, metrics);
  const out: Box[] = [];
  for (const line of layout.lines) {
    if (line.text === '') continue;
    const top = line.origin.y - input.height;
    const bottom = line.origin.y + DescenderFactor * input.height;
    const corners = [
      { x: line.origin.x, y: top },
      { x: line.origin.x + line.width, y: top },
      { x: line.origin.x + line.width, y: bottom },
      { x: line.origin.x, y: bottom },
    ].map((c) => {
      const r = rotateVector(c.x - input.position.x, c.y - input.position.y, input.rotation);
      return { x: input.position.x + r.x, y: input.position.y + r.y };
    });
    const box = boxFromPoints(corners);
    if (box !== null) out.push(outward(box));
  }
  return out;
}

const resolvedAreas = (t: ResolvedSymbolText, metrics: TextMetricsProvider): Box[] =>
  lineAreas({ ...t, font: 'standard' }, metrics);

/** Fläche einer Spiegellinie samt halber Strichbreite. */
function graphicArea(g: SymbolGraphic): Box | null {
  if (g.kind !== 'line') return null;
  const box = boxFromPoints([g.start, g.end]);
  return box === null ? null : outward(boxExpand(box, (g.stroke.width ?? 0) / 2));
}

function found(
  objectId: EntityId,
  kind: MovableTextKind,
  key: string,
  texts: readonly Box[],
  lines: readonly Box[],
  offset: Point | undefined,
  anchor: Point,
): Found[] {
  const areas = [...texts, ...lines];
  const bounds = boxUnionAll(areas);
  if (bounds === null) return [];
  const { x, y } = offset ?? NoOffset;
  return [{ text: { objectId, kind, key, areas, bounds, offset: { x, y }, anchor }, lines }];
}

/** Layer sichtbar und nicht gesperrt (unbekannt = ja). */
function usable(state: DocumentState, layerId: EntityId): boolean {
  const layer = state.layers.get(layerId);
  return layer === undefined || (layer.visible && !layer.locked);
}

function symbolTexts(
  state: DocumentState,
  crossReferences: CrossReferenceModel | null,
  o: SymbolInstanceObject,
  metrics: TextMetricsProvider,
): Found[] {
  const symbol = state.projectSymbols.get(o.symbolId);
  if (symbol === undefined) return [];
  const values = resolveSymbolTextValues(
    state,
    o,
    createStateDesignationFormatter(state),
    state.pages.get(o.pageId),
  );
  const layout = layoutSymbolInstance(o, symbol, values, metrics);
  const g = layout.graphicBounds;
  const anchor = {
    x: Math.round((g.minX + g.maxX) / 2) + 0,
    y: Math.round((g.minY + g.maxY) / 2) + 0,
  };
  const out: Found[] = [];
  if (usable(state, BuiltinIds.layers.deviceTexts)) {
    for (const t of layout.texts) {
      if (t.role !== 'slot') continue;
      out.push(
        ...found(
          o.id,
          'slot',
          t.key,
          resolvedAreas(t, metrics),
          [],
          o.textPlacements[t.key]?.offset,
          anchor,
        ),
      );
    }
  }
  if (crossReferences === null || !usable(state, BuiltinIds.layers.crossReferences)) return out;
  const xref = layoutCrossReferences(state, crossReferences, o.id, metrics);
  if (xref === null) return out;
  const areasOf = (key: string): Box[] =>
    xref.texts.filter((t) => t.key === key).flatMap((t) => resolvedAreas(t, metrics));
  const { key } = crossReferenceTextSlot(state, o);
  const mirror = CrossReferencePlacementKeys.contactMirror;
  const mirrorTexts = areasOf(mirror);
  out.push(
    ...found(
      o.id,
      'crossReference',
      key,
      areasOf(CrossReferencePlacementKeys.text),
      [],
      o.textPlacements[key]?.offset,
      anchor,
    ),
  );
  // Linien gibt es nur am Kontaktspiegel.
  const lines = xref.graphics.flatMap((line) => graphicArea(line) ?? []);
  out.push(
    ...found(
      o.id,
      'contactMirror',
      '',
      mirrorTexts,
      lines,
      o.textPlacements[mirror]?.offset,
      anchor,
    ),
  );
  return out;
}

function wireTexts(state: DocumentState, o: WireObject, metrics: TextMetricsProvider): Found[] {
  if (!wireLabelsEnabled(state, o.pageId) || !usable(state, BuiltinIds.layers.wireLabels))
    return [];
  const label = layoutWire(state, o, metrics).label;
  if (label === null) return [];
  const offset = o.label?.offset ?? NoOffset;
  // Mitte des beschrifteten Segments: Textlage ohne Versatz und ohne Abstand zur Leitung.
  const vertical = label.rotation !== 0;
  const anchor = {
    x: label.position.x - offset.x + (vertical ? WireLabelStyle.gap : 0),
    y: label.position.y - offset.y + (vertical ? 0 : WireLabelStyle.gap),
  };
  const areas = lineAreas(wireLabelTextInput(label), metrics);
  return found(o.id, 'wireLabel', '', areas, [], offset, anchor);
}

function connectorTexts(
  state: DocumentState,
  o: ConnectorObject,
  metrics: TextMetricsProvider,
): Found[] {
  const areas = layoutConnector(state, o, metrics).texts.flatMap((t) => resolvedAreas(t, metrics));
  return found(o.id, 'connectorLabel', '', areas, [], o.label?.offset, {
    x: o.position.x,
    y: o.position.y,
  });
}

/** Texte eines Objekts in Zeichenreihenfolge. */
function textsOf(
  state: DocumentState,
  crossReferences: CrossReferenceModel | null,
  objectId: EntityId,
  metrics: TextMetricsProvider,
): Found[] {
  const o: PageObject | undefined = state.pageObjects.get(objectId);
  if (o === undefined || !usable(state, o.layerId)) return [];
  switch (o.kind) {
    case 'symbol':
      return symbolTexts(state, crossReferences, o, metrics);
    case 'wire':
      return wireTexts(state, o, metrics);
    case 'potentialConnector':
    case 'continuation':
      return connectorTexts(state, o, metrics);
    default:
      return [];
  }
}

/** Contract `GetMovableTexts`. */
export const getMovableTexts: GetMovableTexts = (state, crossReferences, objectId, metrics) =>
  textsOf(state, crossReferences, objectId, metrics).map((f) => f.text);

/** Contract `HitMovableText`. Innerhalb eines Objekts gewinnt der zuletzt gezeichnete Text. */
export const hitMovableText: HitMovableText = (
  state,
  crossReferences,
  candidateIds,
  point: Vec2,
  tolerance,
  metrics,
) => {
  for (const id of candidateIds) {
    const texts = textsOf(state, crossReferences, id, metrics);
    for (let i = texts.length - 1; i >= 0; i--) {
      const f = texts[i];
      if (f === undefined) continue;
      const hit = f.text.areas.some((area) =>
        boxContainsPoint(f.lines.includes(area) ? boxExpand(area, tolerance) : area, point),
      );
      if (hit) return f.text;
    }
  }
  return null;
};
