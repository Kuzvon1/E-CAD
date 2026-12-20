import type { Device, DeviceRole, SymbolInstanceObject } from '../contracts/device';
import type {
  DocumentSnapshot,
  EntityId,
  Page,
  PageObject,
  StructureNode,
} from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type {
  ProjectSymbol,
  SymbolDefinition,
  SymbolGraphic,
  SymbolStroke,
  SymbolTextSlot,
} from '../contracts/symbol';
import type { TitleBlockTemplate } from '../contracts/titleBlock';
import type {
  ContinuationObject,
  PotentialConnectorObject,
  PotentialDefinition,
  WireDirection,
} from '../contracts/wiring';
import { defaultTitleBlockTemplate } from '../model/defaultTitleBlock';
import { createSequentialIdGenerator } from './ids';
import { buildEmptySnapshot } from './snapshot';
import { testProjectSymbol, testSymbols } from './testSymbols';

/**
 * Testsymbole für Querverweise (M4). Eigene Zeichnungen, unabhängig von packages/symbols; die M1–M3-
 * Testsymbole (`testSymbols`, `testSymbolList`) bleiben unverändert, damit deren Golden gleich bleiben.
 * Einige Symbole haben den Platzhalter `crossReference` (Lage aus dem Symbol), andere nicht (Standardlage).
 */

const S: SymbolStroke = { width: null, lineType: null };
const SW: SymbolStroke = { width: 35, lineType: null };

const line = (x1: number, y1: number, x2: number, y2: number, stroke = S): SymbolGraphic => ({
  kind: 'line',
  start: { x: x1, y: y1 },
  end: { x: x2, y: y2 },
  stroke,
});

const conn = (
  id: string,
  defaultName: string,
  x: number,
  y: number,
  direction: 'up' | 'down',
): SymbolDefinition['connections'][number] => ({
  id,
  defaultName,
  position: { x, y },
  direction,
  nameLabel: null,
});

const designationSlot: SymbolTextSlot = {
  key: 'designation',
  source: 'device.designation',
  position: { x: -600, y: 800 },
  height: 250,
  rotation: 0,
  hAlign: 'right',
  vAlign: 'middle',
  keepUpright: true,
};

const crossReferenceSlot = (x: number, y: number): SymbolTextSlot => ({
  key: 'crossReference',
  source: 'crossReference',
  position: { x, y },
  height: 200,
  rotation: 0,
  hAlign: 'left',
  vAlign: 'middle',
  keepUpright: true,
});

function def(
  partial: Pick<SymbolDefinition, 'key' | 'functionKind' | 'graphics' | 'connections'> &
    Partial<SymbolDefinition>,
  name: string,
): SymbolDefinition {
  return {
    revision: 1,
    name: { de: name, en: name },
    description: { de: '', en: '' },
    categoryId: 'test',
    representation: 'multiLine',
    textSlots: [designationSlot],
    keywords: [],
    ...partial,
  };
}

/** Kontaktgrafik (Schließer) zwischen y = 0 und y = 1600 an der Stelle x. */
const noGraphic = (x: number): SymbolGraphic[] => [
  line(x, 0, x, 400),
  line(x, 400, x - 300, 1100, SW),
  line(x, 1200, x, 1600),
];

export const crossReferenceTestSymbols = {
  /** Schützspule mit Querverweis-Platzhalter rechts unten. */
  coil: {
    ...testSymbols.coil,
    key: 'test.xref.coil',
    name: { de: 'Testspule QV', en: 'Test coil xref' },
    textSlots: [...testSymbols.coil.textSlots, crossReferenceSlot(600, 1400)],
  },
  /** Schließer mit Querverweis-Platzhalter. */
  contactNO: {
    ...testSymbols.contactNO,
    key: 'test.xref.contact.no',
    name: { de: 'Testschließer QV', en: 'Test NO xref' },
    textSlots: [...testSymbols.contactNO.textSlots, crossReferenceSlot(400, 1000)],
  },
  /** Öffner ohne Querverweis-Platzhalter (Standardlage). */
  contactNC: { ...testSymbols.contactNC, key: 'test.xref.contact.nc' },
  /** Wechsler 31 (gemeinsam, oben) / 32 (Öffnerseite) / 34 (Schließerseite). */
  contactCO: def(
    {
      key: 'test.xref.contact.co',
      functionKind: 'contactCO',
      graphics: [
        line(0, 0, 0, 400),
        line(0, 400, 400, 1100, SW),
        line(-400, 1200, -400, 1600),
        line(400, 1200, 400, 1600),
        line(-400, 1200, -100, 1200),
      ],
      connections: [
        conn('c1', '31', 0, 0, 'up'),
        conn('c2', '32', -400, 1600, 'down'),
        conn('c3', '34', 400, 1600, 'down'),
      ],
      potentialPaths: [
        ['c1', 'c2'],
        ['c1', 'c3'],
      ],
      textSlots: [designationSlot, crossReferenceSlot(800, 800)],
    },
    'Testwechsler',
  ),
  /** Dreipoliger Hauptkontakt 1/2, 3/4, 5/6. */
  mainContact3: def(
    {
      key: 'test.xref.contact.main3',
      functionKind: 'powerContactNO',
      graphics: [
        ...noGraphic(0),
        ...noGraphic(800),
        ...noGraphic(1600),
        line(-300, 750, 1300, 750),
      ],
      connections: [
        conn('c1', '1', 0, 0, 'up'),
        conn('c2', '2', 0, 1600, 'down'),
        conn('c3', '3', 800, 0, 'up'),
        conn('c4', '4', 800, 1600, 'down'),
        conn('c5', '5', 1600, 0, 'up'),
        conn('c6', '6', 1600, 1600, 'down'),
      ],
      textSlots: [designationSlot, crossReferenceSlot(2000, 800)],
    },
    'Testhauptkontakt',
  ),
  /** Taster (Schließer) eines Leuchtdrucktasters, Hauptdarstellung. */
  pushbutton: def(
    {
      key: 'test.xref.pushbutton',
      functionKind: 'pushbuttonNO',
      graphics: [...noGraphic(0), line(-650, 750, -150, 750)],
      connections: [conn('c1', '13', 0, 0, 'up'), conn('c2', '14', 0, 1600, 'down')],
    },
    'Testtaster',
  ),
  /** Leuchte (ohne Kontaktart). */
  lamp: def(
    {
      key: 'test.xref.lamp',
      functionKind: 'lamp',
      graphics: [
        line(0, 0, 0, 400),
        { kind: 'circle', center: { x: 0, y: 800 }, radius: 400, filled: false, stroke: S },
        line(-283, 517, 283, 1083),
        line(283, 517, -283, 1083),
        line(0, 1200, 0, 1600),
      ],
      connections: [conn('c1', 'X1', 0, 0, 'up'), conn('c2', 'X2', 0, 1600, 'down')],
    },
    'Testleuchte',
  ),
} as const satisfies Record<string, SymbolDefinition>;

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Pfadmitten der Standardvorlage auf A3 quer (8 Pfade) auf dem 4-mm-Raster; Pfad n (1-basiert). */
const PathX: Readonly<Record<number, number>> = {
  1: 4_400,
  2: 9_600,
  3: 14_400,
  4: 19_200,
  5: 24_000,
  6: 28_800,
};

/**
 * Referenzdokument für Querverweise (M4-Abnahme, docs/plans/M4.md T1). Deterministisch, bytegleich bei
 * jedem Aufruf; ältere Golden-Funktionen bleiben unverändert.
 *
 * - Struktur `=A1`, `=A2` (Funktion), `+S1` (Ort). Seiten `=A1+S1` 3, 5, 7 und `=A2+S1` 1, alle A3 quer.
 *   Seiten 3, 5 und `=A2+S1/1` mit der Standardvorlage (8 Pfade), Seite 7 mit der zweiten Vorlage
 *   „Standard 10 Pfade“ (`zones.columnCount: 10`).
 * - Schütz `-K1` (=A1+S1): Spule (main) auf Seite 3 Pfad 2; dreipoliger Hauptkontakt 1/2, 3/4, 5/6 auf
 *   Seite 3 Pfad 1; Schließer 13/14 auf Seite 5 Pfad 3; Öffner 21/22 auf Seite 7 Pfad 1; Wechsler 31/32/34
 *   auf `=A2+S1/1` Pfad 2.
 * - Leuchtdrucktaster `-S1`: Taster (main) auf Seite 3 Pfad 4, Leuchte (secondary) auf Seite 5 Pfad 4.
 * - Relais `-K2` nur mit Schließer 13/14 (secondary, ohne Spule) auf Seite 7 Pfad 3.
 * - Unterbrechungsstellen `X1` auf 3 und 5, `X2` auf 3, 5 und 7; Potenzialverbinder `L1` auf 3, 5, 7.
 * - Die Spule hat `textPlacements.contactMirror` (verschoben), der Schließer `textPlacements.crossReference`.
 */
export function buildGoldenCrossReferenceDocument(): DocumentSnapshot {
  const gen = createSequentialIdGenerator('golden-xref');
  const empty = buildEmptySnapshot({ sessionId: 'golden-xref-session' });

  const node = (aspect: 'function' | 'location', code: string, description: string) =>
    ({
      id: gen(),
      aspect,
      parentId: null,
      code,
      description,
      sortOrder: 10,
    }) satisfies StructureNode;
  const a1 = node('function', 'A1', 'Förderanlage 1');
  const a2 = node('function', 'A2', 'Förderanlage 2');
  const s1 = node('location', 'S1', 'Schaltschrank 1');

  const template10: TitleBlockTemplate = {
    id: gen(),
    name: 'Standard 10 Pfade',
    builtinKey: null,
    definition: {
      ...defaultTitleBlockTemplate.definition,
      frame: {
        ...defaultTitleBlockTemplate.definition.frame,
        zones: { targetSize: 5_000, stripWidth: 500, textHeight: 250, columnCount: 10 },
      },
    },
  };

  const page = (
    functionNodeId: EntityId,
    number: number,
    title: string,
    templateId: EntityId = BuiltinIds.defaultTitleBlockTemplate,
  ): Page => ({
    id: gen(),
    kind: 'schematic',
    functionNodeId,
    locationNodeId: s1.id,
    number,
    title,
    format: 'A3',
    orientation: 'landscape',
    templateId,
    gridSize: null,
    fieldValues: {},
  });
  const page3 = page(a1.id, 3, 'Leistung und Spule');
  const page5 = page(a1.id, 5, 'Steuerung');
  const page7 = page(a1.id, 7, 'Meldungen', template10.id);
  const pageA2 = page(a2.id, 1, 'Anlage 2');

  const sym = (d: SymbolDefinition): ProjectSymbol => testProjectSymbol(d, gen());
  const x = crossReferenceTestSymbols;
  const coil = sym(x.coil);
  const main3 = sym(x.mainContact3);
  const no = sym(x.contactNO);
  const nc = sym(x.contactNC);
  const co = sym(x.contactCO);
  const button = sym(x.pushbutton);
  const lamp = sym(x.lamp);

  const device = (productCode: string, description: string): Device => ({
    id: gen(),
    functionNodeId: a1.id,
    locationNodeId: s1.id,
    productCode,
    description,
    properties: {},
  });
  const k1 = device('K1', 'Netzschütz');
  const sDevice = device('S1', 'Leuchtdrucktaster Ein');
  const k2 = device('K2', 'Hilfsrelais');

  let z = 0;
  const instance = (
    p: Page,
    symbol: ProjectSymbol,
    d: Device,
    role: DeviceRole,
    path: number,
    y: number,
    extra: Partial<SymbolInstanceObject> = {},
  ): SymbolInstanceObject => ({
    id: gen(),
    pageId: p.id,
    layerId: BuiltinIds.layers.symbols,
    z: z++,
    kind: 'symbol',
    symbolId: symbol.id,
    deviceId: d.id,
    role,
    position: { x: PathX[path] ?? 0, y },
    rotation: 0,
    mirrored: false,
    connectionNames: {},
    textPlacements: {},
    ...extra,
  });
  const objects: PageObject[] = [
    instance(page3, coil, k1, 'main', 2, 12_000, {
      textPlacements: { contactMirror: { offset: { x: 0, y: 400 }, visible: true } },
    }),
    instance(page3, main3, k1, 'secondary', 1, 4_000, { position: { x: 3_600, y: 4_000 } }),
    instance(page5, no, k1, 'secondary', 3, 8_000, {
      textPlacements: { crossReference: { offset: { x: 400, y: 0 }, visible: true } },
    }),
    instance(page7, nc, k1, 'secondary', 1, 8_000),
    instance(pageA2, co, k1, 'secondary', 2, 8_000),
    instance(page3, button, sDevice, 'main', 4, 8_000),
    instance(page5, lamp, sDevice, 'secondary', 4, 12_000),
    instance(page7, no, k2, 'secondary', 3, 8_000),
  ];

  const l1: PotentialDefinition = {
    id: gen(),
    name: 'L1',
    type: 'L',
    voltage: '230 V AC',
    description: '',
    defaultColor: null,
    defaultCrossSection: null,
  };
  const connector = (p: Page, px: number, py: number, direction: WireDirection) =>
    ({
      id: gen(),
      pageId: p.id,
      layerId: BuiltinIds.layers.connectors,
      z: z++,
      kind: 'potentialConnector',
      position: { x: px, y: py },
      potentialId: l1.id,
      direction,
      label: null,
    }) satisfies PotentialConnectorObject;
  const continuation = (p: Page, name: string, px: number, py: number, direction: WireDirection) =>
    ({
      id: gen(),
      pageId: p.id,
      layerId: BuiltinIds.layers.connectors,
      z: z++,
      kind: 'continuation',
      position: { x: px, y: py },
      name,
      direction,
      label: null,
    }) satisfies ContinuationObject;

  objects.push(
    continuation(page3, 'X1', 34_000, 4_000, 'left'),
    continuation(page5, 'X1', 3_200, 4_000, 'right'),
    continuation(page3, 'X2', 34_000, 6_000, 'left'),
    continuation(page5, 'X2', 3_200, 6_000, 'right'),
    continuation(page7, 'X2', 3_200, 6_000, 'right'),
    connector(page3, 24_000, 2_400, 'down'),
    connector(page5, 24_000, 2_400, 'down'),
    connector(page7, 24_000, 2_400, 'down'),
  );

  return {
    ...empty,
    structureNodes: sortById([a1, a2, s1]),
    titleBlockTemplates: sortById([...empty.titleBlockTemplates, template10]),
    pages: sortById([page3, page5, page7, pageA2]),
    pageObjects: sortById(objects),
    devices: sortById([k1, sDevice, k2]),
    projectSymbols: sortById([coil, main3, no, nc, co, button, lamp]),
    potentials: [l1],
  };
}
