import type {
  ArcObject,
  CircleObject,
  DimensionObject,
  DocumentSnapshot,
  Layer,
  LineObject,
  LineType,
  Page,
  PageObject,
  PolylineObject,
  RectangleObject,
  StrokeStyle,
  StructureNode,
  TextHAlign,
  TextObject,
  TextVAlign,
} from '../contracts/document';
import { BuiltinIds, LineTypes, TextHAligns, TextVAligns } from '../contracts/document';
import { createSequentialIdGenerator } from './ids';
import { buildEmptySnapshot } from './snapshot';

const BYLAYER: StrokeStyle = { color: null, width: null, lineType: null };

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Referenzdokument für Golden-Tests (deterministisch, bytegleich bei jedem Aufruf):
 * - Seite 1: A3 quer, Schaltplan, `=A1+S1/1`, mit allen sieben Objektarten, allen Linienarten, Text in 12
 *   Ausrichtungen sowie 0°/90°/45° (mehrzeilig), Bemaßung aligned/horizontal/vertical, gefüllten Flächen,
 *   Objekten auf einem eigenen Layer und auf allen mitgelieferten Layern.
 * - Seite 2: A4 hoch, Deckblatt ohne Struktur.
 */
export function buildGoldenDocument(): DocumentSnapshot {
  const gen = createSequentialIdGenerator('golden');
  const empty = buildEmptySnapshot({ sessionId: 'golden-session' });

  const customLayer: Layer = {
    id: gen(),
    name: 'Hilfslinien',
    builtinKey: null,
    color: '#c00000',
    lineWidth: 35,
    lineType: 'dashed',
    visible: true,
    locked: false,
    printable: true,
    sortOrder: 4,
  };

  const fnNode: StructureNode = {
    id: gen(),
    aspect: 'function',
    parentId: null,
    code: 'A1',
    description: 'Förderanlage 1',
    sortOrder: 10,
  };
  const locNode: StructureNode = {
    id: gen(),
    aspect: 'location',
    parentId: null,
    code: 'S1',
    description: 'Schaltschrank 1',
    sortOrder: 10,
  };

  const page1: Page = {
    id: gen(),
    kind: 'schematic',
    functionNodeId: fnNode.id,
    locationNodeId: locNode.id,
    number: 1,
    title: 'Gesamtübersicht',
    format: 'A3',
    orientation: 'landscape',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: null,
    fieldValues: { drawnBy: 'LK', date: '2026-12-18' },
  };
  const page2: Page = {
    id: gen(),
    kind: 'cover',
    functionNodeId: null,
    locationNodeId: null,
    number: 1,
    title: 'Deckblatt',
    format: 'A4',
    orientation: 'portrait',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: 500,
    fieldValues: {},
  };

  const objects: PageObject[] = [];
  let z = 0;
  const base = (layerId: string) => ({ id: gen(), pageId: page1.id, layerId, z: z++ });
  const G = BuiltinIds.layers.graphics;
  const T = BuiltinIds.layers.text;
  const D = BuiltinIds.layers.dimensions;
  const F = BuiltinIds.layers.frame;

  // Linien: alle Linienarten mit verschiedenen Breiten/Farben, dazu ByLayer und eine Diagonale
  LineTypes.forEach((lineType: LineType, i) => {
    const line: LineObject = {
      ...base(G),
      kind: 'line',
      start: { x: 3000, y: 2000 + i * 600 },
      end: { x: 9000, y: 2000 + i * 600 },
      stroke: { color: i % 2 === 0 ? null : '#0000ff', width: 25 + i * 15, lineType },
    };
    objects.push(line);
  });
  objects.push({
    ...base(G),
    kind: 'line',
    start: { x: 3000, y: 5500 },
    end: { x: 9000, y: 7500 },
    stroke: BYLAYER,
  } satisfies LineObject);
  objects.push({
    ...base(F),
    kind: 'line',
    start: { x: 3000, y: 8000 },
    end: { x: 9000, y: 8000 },
    stroke: { color: null, width: 100, lineType: null },
  } satisfies LineObject);

  // Polylinien
  const open: PolylineObject = {
    ...base(G),
    kind: 'polyline',
    points: [
      { x: 10_000, y: 2000 },
      { x: 12_000, y: 3000 },
      { x: 13_000, y: 2000 },
      { x: 14_500, y: 3500 },
      { x: 16_000, y: 2500 },
    ],
    closed: false,
    stroke: { color: '#006400', width: 35, lineType: 'solid' },
    fill: null,
  };
  const closedFilled: PolylineObject = {
    ...base(G),
    kind: 'polyline',
    points: [
      { x: 10_000, y: 5000 },
      { x: 13_000, y: 5000 },
      { x: 14_000, y: 7000 },
      { x: 11_000, y: 8000 },
    ],
    closed: true,
    stroke: BYLAYER,
    fill: '#cce5ff',
  };
  const closedPlain: PolylineObject = {
    ...base(G),
    kind: 'polyline',
    points: [
      { x: 15_000, y: 5000 },
      { x: 17_000, y: 5000 },
      { x: 16_000, y: 7500 },
    ],
    closed: true,
    stroke: { color: null, width: 50, lineType: 'dashDot' },
    fill: null,
  };
  objects.push(open, closedFilled, closedPlain);

  // Rechtecke und Kreise
  const rects: RectangleObject[] = [
    {
      ...base(G),
      kind: 'rectangle',
      origin: { x: 18_000, y: 2000 },
      width: 4000,
      height: 2500,
      stroke: BYLAYER,
      fill: null,
    },
    {
      ...base(G),
      kind: 'rectangle',
      origin: { x: 18_000, y: 5500 },
      width: 4000,
      height: 2500,
      stroke: { color: '#800080', width: 50, lineType: 'solid' },
      fill: '#f0d0f0',
    },
  ];
  const circles: CircleObject[] = [
    {
      ...base(G),
      kind: 'circle',
      center: { x: 25_000, y: 3500 },
      radius: 1500,
      stroke: BYLAYER,
      fill: null,
    },
    {
      ...base(G),
      kind: 'circle',
      center: { x: 25_000, y: 6800 },
      radius: 1000,
      stroke: { color: '#b45f06', width: 40, lineType: 'dotted' },
      fill: '#ffe599',
    },
  ];
  objects.push(...rects, ...circles);

  // Bögen: über Quadrantengrenzen, Vollkreis-nah, negativer Überstreichwinkel
  const arcs: ArcObject[] = [
    {
      ...base(G),
      kind: 'arc',
      center: { x: 29_000, y: 3500 },
      radius: 1500,
      startAngle: 315_000,
      sweepAngle: 90_000,
      stroke: BYLAYER,
    },
    {
      ...base(G),
      kind: 'arc',
      center: { x: 33_000, y: 3500 },
      radius: 1500,
      startAngle: 0,
      sweepAngle: 270_000,
      stroke: { color: '#cc0000', width: 35, lineType: 'solid' },
    },
    {
      ...base(G),
      kind: 'arc',
      center: { x: 29_000, y: 7000 },
      radius: 1500,
      startAngle: 90_000,
      sweepAngle: -120_000,
      stroke: BYLAYER,
    },
    {
      ...base(G),
      kind: 'arc',
      center: { x: 33_000, y: 7000 },
      radius: 1200,
      startAngle: 200_000,
      sweepAngle: 359_999,
      stroke: { color: null, width: 25, lineType: 'dashed' },
    },
  ];
  objects.push(...arcs);

  // Text: 3 × 4 Ausrichtungen in einem Raster (Einfügepunkt als Kreuz markiert)
  TextHAligns.forEach((hAlign: TextHAlign, hi) => {
    TextVAligns.forEach((vAlign: TextVAlign, vi) => {
      const x = 4000 + hi * 5000;
      const y = 11_500 + vi * 2000;
      objects.push({
        ...base(G),
        kind: 'line',
        start: { x: x - 200, y },
        end: { x: x + 200, y },
        stroke: BYLAYER,
      } satisfies LineObject);
      objects.push({
        ...base(T),
        kind: 'text',
        position: { x, y },
        content: `Ag ${hAlign}/${vAlign}`,
        height: 350,
        rotation: 0,
        hAlign,
        vAlign,
        font: 'standard',
        color: null,
      } satisfies TextObject);
    });
  });
  // Gedrehter und mehrzeiliger Text
  ([0, 90_000, 45_000] as const).forEach((rotation, i) => {
    objects.push({
      ...base(T),
      kind: 'text',
      position: { x: 20_000 + i * 3500, y: 13_000 },
      content: `Zeile 1\nZeile zwei\n${String(rotation / 1000)}°`,
      height: 500,
      rotation,
      hAlign: 'left',
      vAlign: 'top',
      font: 'standard',
      color: '#003366',
    } satisfies TextObject);
  });
  objects.push({
    ...base(T),
    kind: 'text',
    position: { x: 31_000, y: 13_000 },
    content: 'Mitte\nzentriert',
    height: 700,
    rotation: 315_000,
    hAlign: 'center',
    vAlign: 'middle',
    font: 'standard',
    color: null,
  } satisfies TextObject);

  // Bemaßungen
  const dims: DimensionObject[] = [
    {
      ...base(D),
      kind: 'dimension',
      start: { x: 20_000, y: 18_000 },
      end: { x: 26_000, y: 20_500 },
      orientation: 'aligned',
      offset: 1500,
      decimals: 1,
      textOverride: null,
      textHeight: 350,
      stroke: BYLAYER,
    },
    {
      ...base(D),
      kind: 'dimension',
      start: { x: 20_000, y: 22_000 },
      end: { x: 27_500, y: 23_000 },
      orientation: 'horizontal',
      offset: 2000,
      decimals: 0,
      textOverride: null,
      textHeight: 350,
      stroke: { color: '#1f4e79', width: 25, lineType: 'solid' },
    },
    {
      ...base(D),
      kind: 'dimension',
      start: { x: 29_000, y: 18_000 },
      end: { x: 30_000, y: 24_500 },
      orientation: 'vertical',
      offset: -1800,
      decimals: 2,
      textOverride: null,
      textHeight: 350,
      stroke: BYLAYER,
    },
    {
      ...base(D),
      kind: 'dimension',
      start: { x: 33_000, y: 18_000 },
      end: { x: 33_600, y: 18_000 },
      orientation: 'aligned',
      offset: 1200,
      decimals: 1,
      textOverride: 'ca. 6',
      textHeight: 300,
      stroke: BYLAYER,
    },
  ];
  objects.push(...dims);

  // Eigener Layer
  objects.push(
    {
      ...base(customLayer.id),
      kind: 'line',
      start: { x: 3000, y: 16_000 },
      end: { x: 17_000, y: 16_000 },
      stroke: BYLAYER,
    } satisfies LineObject,
    {
      ...base(customLayer.id),
      kind: 'rectangle',
      origin: { x: 3000, y: 17_000 },
      width: 14_000,
      height: 6000,
      stroke: BYLAYER,
      fill: null,
    } satisfies RectangleObject,
  );

  // Seite 2 (Deckblatt)
  const cover: PageObject[] = [
    {
      id: gen(),
      pageId: page2.id,
      layerId: T,
      z: 0,
      kind: 'text',
      position: { x: 10_500, y: 8000 },
      content: 'Elektrokonstruktion\nSchaltschrank 1',
      height: 1000,
      rotation: 0,
      hAlign: 'center',
      vAlign: 'middle',
      font: 'standard',
      color: null,
    } satisfies TextObject,
    {
      id: gen(),
      pageId: page2.id,
      layerId: G,
      z: 1,
      kind: 'rectangle',
      origin: { x: 3000, y: 4000 },
      width: 15_000,
      height: 8000,
      stroke: { color: null, width: 70, lineType: null },
      fill: null,
    } satisfies RectangleObject,
  ];

  return {
    ...empty,
    properties: [
      { key: 'customer', value: 'Beispiel GmbH' },
      { key: 'projectNumber', value: 'P-2026-001' },
    ],
    structureNodes: sortById([fnNode, locNode]),
    layers: sortById([...empty.layers, customLayer]),
    pages: sortById([page1, page2]),
    pageObjects: sortById([...objects, ...cover]),
  };
}
