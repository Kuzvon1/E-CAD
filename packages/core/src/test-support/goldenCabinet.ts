import type { Article, ArticleAssignment, ArticleOwnerRef } from '../contracts/articles';
import { QuantityScale } from '../contracts/articles';
import type {
  Cabinet,
  CabinetDuct,
  CabinetMount,
  CabinetPlacement,
  CabinetRail,
  CabinetSurface,
  CabinetViewObject,
} from '../contracts/cabinet';
import { CabinetDimensionSets } from '../contracts/cabinet';
import type { DocumentSnapshot, EntityId, Page } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import { createSequentialIdGenerator } from './ids';
import { buildGoldenPlc } from './goldenPlc';

/**
 * Beispielprojekt „Schaltschrank S1“ (docs/plans/M8.md, Abschnitt „Beispielschrank“): das M7-Förderband mit SPS
 * (`buildGoldenPlcDocument()`, unverändert 57 Leitungen) plus ein Schrank am Ort `+S1` mit Montageplatte und
 * Tür, 3 Schienen, 5 Kanälen, 14 Platzierungen, Projektartikeln mit Maßen und Seite `=A1+S1/4` mit 2 Ansichten.
 * Alle Artikel, Hersteller und Maße sind frei erfunden. Deterministisch (IDs `golden-cab-…`).
 * Pläne nennen mm, gespeichert wird in 1/100 mm.
 */

const NORD = 'Beispielwerk Nord';
const SUED = 'Beispielwerk Süd';

/** mm → 1/100 mm (ganzzahlig). */
const mm = (value: number): number => Math.round(value * 100);

interface ArticleSpec {
  readonly order: string;
  readonly description: string;
  /** B × H × T in mm. */
  readonly size: readonly [number, number, number];
}

const ArticleSpecs: readonly ArticleSpec[] = [
  { order: 'BWN-ZB-1', description: 'Zentralbaugruppe', size: [60, 100, 80] },
  { order: 'BWN-DI-8', description: 'Digitaleingabe 8-fach', size: [30, 100, 80] },
  { order: 'BWN-DO-8', description: 'Digitalausgabe 8-fach', size: [30, 100, 80] },
  { order: 'BWN-AI-2', description: 'Analogeingabe 2-fach', size: [30, 100, 80] },
  { order: 'BWN-HS-325', description: 'Hauptschalter 3-polig 25 A', size: [54, 80, 70] },
  { order: 'BWN-LS-3C16', description: 'Leitungsschutzschalter 3-polig C16', size: [54, 90, 70] },
  { order: 'BWN-SC-9-24', description: 'Schütz 4 kW, Spule 24 V DC', size: [45, 78, 90] },
  { order: 'BWN-OR-6', description: 'Überlastrelais 4–6 A', size: [45, 85, 90] },
  { order: 'BWS-ML-KOPF-GN', description: 'Leuchtmelderkopf grün', size: [30, 30, 50] },
  { order: 'BWN-DK-4', description: 'Durchgangsklemme 4 mm²', size: [6.2, 50, 45] },
  { order: 'BWN-NT-4', description: 'N-Trennklemme 4 mm²', size: [6.2, 50, 45] },
  { order: 'BWN-PE-4', description: 'Schutzleiterklemme 4 mm²', size: [6.2, 50, 45] },
  { order: 'BWN-DK-2.5', description: 'Durchgangsklemme 2,5 mm²', size: [5.2, 50, 45] },
  { order: 'BWN-PE-2.5', description: 'Schutzleiterklemme 2,5 mm²', size: [5.2, 50, 45] },
  { order: 'BWN-DS-2.5', description: 'Doppelstockklemme 2,5 mm²', size: [5.2, 68, 55] },
  { order: 'BWN-AP-4', description: 'Abschlussplatte 4 mm²', size: [1.5, 50, 45] },
  { order: 'BWN-AP-2.5', description: 'Abschlussplatte 2,5 mm²', size: [1.5, 50, 45] },
  { order: 'BWN-TP-2.5', description: 'Trennplatte 2,5 mm²', size: [1.5, 55, 50] },
  { order: 'BWN-EW-35', description: 'Endwinkel für Tragschiene 35 mm', size: [8, 50, 45] },
];

/** IDs des Beispielschranks für Tests. */
export interface GoldenCabinetIds {
  readonly cabinet: EntityId;
  readonly surfaces: Readonly<Record<'plate' | 'door', EntityId>>;
  /** Schienen nach Name (`TS1`…). */
  readonly rails: Readonly<Record<string, EntityId>>;
  /** Kanäle nach Name (`KK1`…). */
  readonly ducts: Readonly<Record<string, EntityId>>;
  /** Betriebsmittel nach Produktkennzeichen. */
  readonly devices: Readonly<Record<string, EntityId>>;
  /** Platzierungen nach Produktkennzeichen. */
  readonly placements: Readonly<Record<string, EntityId>>;
  /** Projektartikel nach Bestellnummer. */
  readonly articles: Readonly<Record<string, EntityId>>;
  /** Seite `=A1+S1/4` „Schaltschrankaufbau“. */
  readonly page: EntityId;
  readonly views: Readonly<Record<'plate' | 'door', EntityId>>;
}

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`golden-cabinet: ${what} fehlt`);
  return value;
}

/** Beispielprojekt „Schaltschrank S1“. */
export function buildGoldenCabinetDocument(): DocumentSnapshot {
  return buildGoldenCabinet().snapshot;
}

/** Wie `buildGoldenCabinetDocument`, zusätzlich mit den IDs für Tests. */
export function buildGoldenCabinet(): {
  readonly snapshot: DocumentSnapshot;
  readonly ids: GoldenCabinetIds;
} {
  const base = buildGoldenPlc().snapshot;
  const gen = createSequentialIdGenerator('golden-cab');

  const node = (aspect: 'function' | 'location', code: string): EntityId =>
    must(
      base.structureNodes.find((n) => n.aspect === aspect && n.code === code),
      code,
    ).id;
  const a1 = node('function', 'A1');
  const s1 = node('location', 'S1');
  const deviceId = (code: string): EntityId =>
    must(
      base.devices.find((d) => d.productCode === code),
      code,
    ).id;

  // --- Projektartikel und Zuordnungen ---------------------------------------------------------
  const articles: Article[] = ArticleSpecs.map((s) => ({
    id: gen(),
    manufacturer: s.order.startsWith('BWS') ? SUED : NORD,
    orderNumber: s.order,
    typeDesignation: '',
    description: s.description,
    category: '',
    unit: 'piece',
    price: null,
    dimensions: { width: mm(s.size[0]), height: mm(s.size[1]), depth: mm(s.size[2]) },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories: [],
    properties: {},
  }));
  const articleId = (order: string): EntityId =>
    must(
      articles.find((a) => a.orderNumber === order),
      order,
    ).id;

  const assignments: ArticleAssignment[] = [];
  const counters = new Map<string, number>();
  const assign = (
    owner: ArticleOwnerRef,
    order: string,
    purpose: ArticleAssignment['purpose'] = 'part',
  ): void => {
    const key = `${owner.kind}\u0000${owner.id}`;
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    assignments.push({
      id: gen(),
      articleId: articleId(order),
      owner,
      sortIndex: n * 10,
      quantity: QuantityScale,
      quantityMode: 'fixed',
      purpose,
      variant: '',
    });
  };
  const deviceArticles: readonly (readonly [string, string])[] = [
    ['A1', 'BWN-ZB-1'],
    ['A2', 'BWN-DI-8'],
    ['A3', 'BWN-DO-8'],
    ['A4', 'BWN-AI-2'],
    ['Q1', 'BWN-HS-325'],
    ['F1', 'BWN-LS-3C16'],
    ['K1', 'BWN-SC-9-24'],
    ['K2', 'BWN-SC-9-24'],
    ['F2', 'BWN-OR-6'],
    ['P1', 'BWS-ML-KOPF-GN'],
    ['P2', 'BWS-ML-KOPF-GN'],
  ];
  for (const [code, order] of deviceArticles) {
    assign({ kind: 'device', id: deviceId(code) }, order);
  }
  const typeArticles: readonly (readonly [string, string, string?])[] = [
    ['Durchgangsklemme 4 mm²', 'BWN-DK-4', 'BWN-AP-4'],
    ['N-Trennklemme 4 mm²', 'BWN-NT-4'],
    ['Schutzleiterklemme 4 mm²', 'BWN-PE-4', 'BWN-AP-4'],
    ['Durchgangsklemme 2,5 mm²', 'BWN-DK-2.5', 'BWN-AP-2.5'],
    ['Schutzleiterklemme 2,5 mm²', 'BWN-PE-2.5', 'BWN-AP-2.5'],
    ['Doppelstockklemme 2,5 mm²', 'BWN-DS-2.5'],
  ];
  for (const [name, order, endPlate] of typeArticles) {
    const id = must(
      base.terminalTypes.find((t) => t.name === name),
      name,
    ).id;
    assign({ kind: 'terminalType', id }, order);
    if (endPlate !== undefined) assign({ kind: 'terminalType', id }, endPlate, 'endPlate');
  }
  // Endwinkel (je Leiste zwei) und Trennplatte, Einträge in Leistenreihenfolge
  for (const code of ['X1', 'X2', 'X3']) {
    const strip = must(
      base.terminalStrips.find((s) => s.deviceId === deviceId(code)),
      code,
    );
    const entries = base.stripEntries
      .filter((e) => e.stripId === strip.id)
      .sort((a, b) => a.sortIndex - b.sortIndex);
    for (const e of entries) {
      if (e.kind !== 'accessory') continue;
      if (e.accessory === 'endBracket') assign({ kind: 'stripEntry', id: e.id }, 'BWN-EW-35');
      else if (e.accessory === 'partitionPlate') {
        assign({ kind: 'stripEntry', id: e.id }, 'BWN-TP-2.5');
      }
    }
  }

  // --- Schrank, Flächen, Schienen, Kanäle -----------------------------------------------------
  const cabinet: Cabinet = {
    id: gen(),
    name: 'Schaltschrank S1',
    description: '',
    locationNodeId: s1,
    outerWidth: mm(600),
    outerHeight: mm(800),
    outerDepth: mm(250),
  };
  const plate: CabinetSurface = {
    id: gen(),
    cabinetId: cabinet.id,
    kind: 'mountingPlate',
    name: 'Montageplatte',
    width: mm(500),
    height: mm(700),
    availableDepth: mm(200),
    wireTransition: { x: 0, y: mm(350) },
    sortIndex: 10,
  };
  const door: CabinetSurface = {
    id: gen(),
    cabinetId: cabinet.id,
    kind: 'door',
    name: 'Tür',
    width: mm(560),
    height: mm(760),
    availableDepth: mm(60),
    wireTransition: { x: 0, y: mm(380) },
    sortIndex: 20,
  };
  const rails: CabinetRail[] = [102.5, 302.5, 502.5].map((y, i) => ({
    id: gen(),
    surfaceId: plate.id,
    name: `TS${String(i + 1)}`,
    orientation: 'horizontal',
    position: { x: mm(60), y: mm(y) },
    length: mm(420),
    profileWidth: mm(35),
  }));
  const duct = (
    name: string,
    orientation: CabinetDuct['orientation'],
    x: number,
    y: number,
    length: number,
  ): CabinetDuct => ({
    id: gen(),
    surfaceId: plate.id,
    name,
    orientation,
    position: { x: mm(x), y: mm(y) },
    length: mm(length),
    faceWidth: mm(40),
    depth: mm(60),
    maxFillPercent: null,
  });
  const ducts = [
    duct('KK1', 'vertical', 0, 0, 700),
    ...[0, 200, 400, 600].map((y, i) => duct(`KK${String(i + 2)}`, 'horizontal', 40, y, 460)),
  ];

  // --- Platzierungen ---------------------------------------------------------------------------
  const placements: CabinetPlacement[] = [];
  const placementIds: Record<string, EntityId> = {};
  const devices: Record<string, EntityId> = {};
  const place = (code: string, mount: CabinetMount): void => {
    const p: CabinetPlacement = { id: gen(), deviceId: deviceId(code), mount, clearance: null };
    placements.push(p);
    placementIds[code] = p.id;
    devices[code] = p.deviceId;
  };
  const onRail: readonly (readonly [number, readonly (readonly [string, number])[]])[] = [
    [
      0,
      [
        ['A1', 0],
        ['A2', 60],
        ['A3', 90],
        ['A4', 120],
      ],
    ],
    [
      1,
      [
        ['Q1', 0],
        ['F1', 64],
        ['K1', 128],
        ['F2', 183],
        ['K2', 238],
      ],
    ],
    [
      2,
      [
        ['X1', 0],
        ['X2', 60],
        ['X3', 120],
      ],
    ],
  ];
  for (const [rail, parts] of onRail) {
    const railId = must(rails[rail], 'rail').id;
    for (const [code, offset] of parts) {
      place(code, { type: 'rail', railId, offset: mm(offset), axisOffset: 0 });
    }
  }
  for (const [code, x] of [
    ['P1', 100],
    ['P2', 160],
  ] as const) {
    place(code, {
      type: 'surface',
      surfaceId: door.id,
      position: { x: mm(x), y: mm(100) },
      rotation: 0,
    });
  }

  // --- Aufbauplan ------------------------------------------------------------------------------
  const page: Page = {
    id: gen(),
    kind: 'cabinetLayout',
    functionNodeId: a1,
    locationNodeId: s1,
    number: 4,
    title: 'Schaltschrankaufbau',
    format: 'A3',
    orientation: 'landscape',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: null,
    fieldValues: {},
  };
  const view = (surface: CabinetSurface, x: number, z: number): CabinetViewObject => ({
    id: gen(),
    pageId: page.id,
    layerId: BuiltinIds.layers.cabinet,
    z,
    kind: 'cabinetView',
    surfaceId: surface.id,
    position: { x: mm(x), y: mm(45) },
    scale: 5,
    dimensions: [...CabinetDimensionSets],
  });
  const plateView = view(plate, 60, 0);
  const doorView = view(door, 230, 1);

  const snapshot: DocumentSnapshot = {
    ...base,
    sessionId: 'golden-cab-session',
    pages: sortById([...base.pages, page]),
    pageObjects: sortById([...base.pageObjects, plateView, doorView]),
    articles: sortById(articles),
    articleAssignments: sortById(assignments),
    cabinets: [cabinet],
    cabinetSurfaces: sortById([plate, door]),
    cabinetRails: sortById(rails),
    cabinetDucts: sortById(ducts),
    cabinetPlacements: sortById(placements),
  };
  return {
    snapshot,
    ids: {
      cabinet: cabinet.id,
      surfaces: { plate: plate.id, door: door.id },
      rails: Object.fromEntries(rails.map((r) => [r.name, r.id])),
      ducts: Object.fromEntries(ducts.map((d) => [d.name, d.id])),
      devices,
      placements: placementIds,
      articles: Object.fromEntries(articles.map((a) => [a.orderNumber, a.id])),
      page: page.id,
      views: { plate: plateView.id, door: doorView.id },
    },
  };
}
