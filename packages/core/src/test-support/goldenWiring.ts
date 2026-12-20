import type { Device, SymbolInstanceObject } from '../contracts/device';
import type { DocumentSnapshot, EntityId, Page, PageObject } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type { Point } from '../contracts/geometry';
import type { ConnectionDirection, ProjectSymbol } from '../contracts/symbol';
import type {
  ContinuationObject,
  JunctionObject,
  JunctionStyle,
  PotentialConnectorObject,
  PotentialDefinition,
  PotentialType,
  WireAttributes,
  WireEnd,
  WireLabelPlacement,
  WireObject,
} from '../contracts/wiring';
import { resolveInstanceConnection } from '../wiring/anchors';
import { createSequentialIdGenerator } from './ids';
import { createRng } from './rng';
import { buildEmptySnapshot } from './snapshot';
import { testProjectSymbol, testSymbols } from './testSymbols';

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const NO_ATTRIBUTES: WireAttributes = {
  number: '',
  numberSource: 'none',
  crossSection: null,
  color: null,
};

/**
 * Referenzdokument mit Leitungen (deterministisch, bytegleich bei jedem Aufruf; M1/M2-Golden bleiben
 * unverändert):
 * - Seite 1: Potenzialverbinder `L1`, `N`, `PE`; Spule `-K1`, Schließer `-K2`, Erde; Knoten `auto` mit 3
 *   (T) und 4 Leitungen (Kreuz), Knoten `auto` mit 2 Leitungen (Ecke), Knoten `dot` mit 2 Leitungen;
 *   Unterbrechungsstelle `X1`; Leitung mit freiem Ende; Leitung mit schrägem Segment.
 * - Seite 2: Unterbrechungsstelle `X1` (Gegenstück), Öffner `-K1`, Knoten `plain` mit 2 Leitungen.
 * - Attribute: Nummer `auto` und `manual`, Querschnitt, Farbe (ein- und zweifarbig), verschobene und
 *   ausgeblendete Beschriftung, Linienbreite überschrieben.
 */
export function buildGoldenWiringDocument(): DocumentSnapshot {
  const gen = createSequentialIdGenerator('golden-wiring');
  const empty = buildEmptySnapshot({ sessionId: 'golden-wiring-session' });

  const page = (number: number, title: string): Page => ({
    id: gen(),
    kind: 'schematic',
    functionNodeId: null,
    locationNodeId: null,
    number,
    title,
    format: 'A3',
    orientation: 'landscape',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: null,
    fieldValues: {},
  });
  const page1 = page(1, 'Leitungen');
  const page2 = page(2, 'Fortsetzung');

  const coil = testProjectSymbol(testSymbols.coil, gen());
  const contactNO = testProjectSymbol(testSymbols.contactNO, gen());
  const contactNC = testProjectSymbol(testSymbols.contactNC, gen());
  const earth = testProjectSymbol(testSymbols.earth, gen());

  const device = (productCode: string, description: string): Device => ({
    id: gen(),
    functionNodeId: null,
    locationNodeId: null,
    productCode,
    description,
    properties: {},
  });
  const k1 = device('K1', 'Netzschütz');
  const k2 = device('K2', 'Hilfsschütz');

  const potential = (name: string, type: PotentialType, extra: Partial<PotentialDefinition> = {}) =>
    ({
      id: gen(),
      name,
      type,
      voltage: '',
      description: '',
      defaultColor: null,
      defaultCrossSection: null,
      ...extra,
    }) satisfies PotentialDefinition;
  const pL1 = potential('L1', 'L', {
    voltage: '400 V AC',
    defaultColor: 'BN',
    defaultCrossSection: 2500,
  });
  const pN = potential('N', 'N', { defaultColor: 'BU' });
  const pPE = potential('PE', 'PE', { defaultColor: 'GNYE' });

  let z = 0;
  const instance = (
    pageId: string,
    symbol: ProjectSymbol,
    deviceId: string | null,
    role: 'main' | 'secondary',
    x: number,
    y: number,
  ): SymbolInstanceObject => ({
    id: gen(),
    pageId,
    layerId: BuiltinIds.layers.symbols,
    z: z++,
    kind: 'symbol',
    symbolId: symbol.id,
    deviceId,
    role,
    position: { x, y },
    rotation: 0,
    mirrored: false,
    connectionNames: {},
    textPlacements: {},
  });
  const junction = (
    pageId: string,
    x: number,
    y: number,
    style: JunctionStyle,
  ): JunctionObject => ({
    id: gen(),
    pageId,
    layerId: BuiltinIds.layers.wires,
    z: z++,
    kind: 'junction',
    position: { x, y },
    style,
  });
  const connector = (
    pageId: string,
    p: PotentialDefinition,
    x: number,
    y: number,
    direction: ConnectionDirection,
  ): PotentialConnectorObject => ({
    id: gen(),
    pageId,
    layerId: BuiltinIds.layers.connectors,
    z: z++,
    kind: 'potentialConnector',
    position: { x, y },
    potentialId: p.id,
    direction,
    label: null,
  });
  const continuation = (
    pageId: string,
    name: string,
    x: number,
    y: number,
    direction: ConnectionDirection,
  ): ContinuationObject => ({
    id: gen(),
    pageId,
    layerId: BuiltinIds.layers.connectors,
    z: z++,
    kind: 'continuation',
    position: { x, y },
    name,
    direction,
    label: null,
  });
  const at = (o: { readonly id: EntityId; readonly kind: string }): WireEnd =>
    o.kind === 'junction'
      ? { type: 'junction', objectId: o.id }
      : { type: 'connector', objectId: o.id };
  const pin = (o: SymbolInstanceObject, connectionId: string): WireEnd => ({
    type: 'connection',
    objectId: o.id,
    connectionId,
  });
  const free = (x: number, y: number): WireEnd => ({ type: 'free', point: { x, y } });
  const wire = (
    pageId: string,
    from: WireEnd,
    to: WireEnd,
    vertices: readonly Point[] = [],
    extra: {
      attributes?: WireAttributes;
      label?: WireLabelPlacement | null;
      width?: number | null;
      routing?: 'auto' | 'manual';
    } = {},
  ): WireObject => ({
    id: gen(),
    pageId,
    layerId: BuiltinIds.layers.wires,
    z: z++,
    kind: 'wire',
    from,
    to,
    vertices,
    routing: extra.routing ?? 'auto',
    attributes: extra.attributes ?? NO_ATTRIBUTES,
    stroke: { color: null, width: extra.width ?? null, lineType: null },
    label: extra.label ?? null,
  });

  // Seite 1
  const cL1 = connector(page1.id, pL1, 4000, 2000, 'down');
  const cN = connector(page1.id, pN, 8000, 2000, 'down');
  const cPE = connector(page1.id, pPE, 12_000, 2000, 'down');
  const k1Coil = instance(page1.id, coil, k1.id, 'main', 4000, 5000);
  const k2NO = instance(page1.id, contactNO, k2.id, 'secondary', 16_000, 5000);
  const pe = instance(page1.id, earth, null, 'secondary', 12_000, 10_000);
  const jTee = junction(page1.id, 4000, 3600, 'auto');
  const jCross = junction(page1.id, 6000, 8000, 'auto');
  const jCorner = junction(page1.id, 12_000, 8000, 'auto');
  const jDot = junction(page1.id, 20_000, 8000, 'dot');
  const x1a = continuation(page1.id, 'X1', 2000, 8000, 'right');

  // Seite 2
  const x1b = continuation(page2.id, 'X1', 2000, 5000, 'right');
  const k1NC = instance(page2.id, contactNC, k1.id, 'secondary', 6000, 4000);
  const jPlain = junction(page2.id, 6000, 7200, 'plain');

  const wires: WireObject[] = [
    wire(page1.id, at(cL1), at(jTee)),
    wire(page1.id, at(jTee), pin(k1Coil, 'c1'), [], {
      attributes: { number: '1', numberSource: 'auto', crossSection: 2500, color: 'BN' },
    }),
    wire(page1.id, at(jTee), pin(k2NO, 'c1'), [{ x: 16_000, y: 3600 }], {
      attributes: { number: 'L1.1', numberSource: 'manual', crossSection: 1500, color: 'GNYE' },
      label: { offset: { x: 400, y: -200 }, visible: true },
      routing: 'manual',
    }),
    wire(page1.id, pin(k1Coil, 'c2'), at(jCross), [{ x: 4000, y: 8000 }]),
    wire(page1.id, at(jCross), at(cN), [{ x: 8000, y: 8000 }], {
      attributes: { number: '2', numberSource: 'auto', crossSection: null, color: 'BU' },
      label: { offset: { x: 0, y: 0 }, visible: false },
    }),
    wire(page1.id, at(jCross), free(6000, 10_000)),
    wire(page1.id, at(x1a), at(jCross), [], { width: 50 }),
    wire(page1.id, at(cPE), at(jCorner)),
    wire(page1.id, at(jCorner), pin(pe, 'c1')),
    wire(page1.id, pin(k2NO, 'c2'), at(jDot), [{ x: 16_000, y: 8000 }]),
    // schräges Segment zum freien Ende
    wire(page1.id, at(jDot), free(24_000, 11_000), [{ x: 22_000, y: 8000 }], {
      attributes: { number: '3', numberSource: 'auto', crossSection: 750, color: null },
      routing: 'manual',
    }),
    // Seite 2
    wire(page2.id, at(x1b), pin(k1NC, 'c1'), [
      { x: 4000, y: 5000 },
      { x: 4000, y: 3200 },
      { x: 6000, y: 3200 },
    ]),
    wire(page2.id, pin(k1NC, 'c2'), at(jPlain)),
    wire(page2.id, at(jPlain), free(9200, 7200), [], {
      attributes: { number: 'A7', numberSource: 'manual', crossSection: 1_000_000, color: 'RD' },
    }),
  ];

  const objects: PageObject[] = [
    cL1,
    cN,
    cPE,
    k1Coil,
    k2NO,
    pe,
    jTee,
    jCross,
    jCorner,
    jDot,
    x1a,
    x1b,
    k1NC,
    jPlain,
    ...wires,
  ];
  return {
    ...empty,
    pages: sortById([page1, page2]),
    pageObjects: sortById(objects),
    devices: sortById([k1, k2]),
    projectSymbols: sortById([coil, contactNO, contactNC, earth]),
    potentials: sortById([pL1, pN, pPE]),
  };
}

/** Optionen für `generatePerfWires`. */
export interface PerfWireOptions {
  /**
   * Realistischere Leitungen: kurze, orthogonale Verbindungen (ein L-Knick) zwischen einem zufälligen
   * Anschluss und einem Anschluss einer der nächstgelegenen Instanzen. Braucht die Projektsymbole der
   * Instanzen (z. B. `PerfSymbols.projectSymbols`), um die Anschlusslagen aufzulösen.
   */
  readonly orthogonal?: {
    readonly projectSymbols: readonly ProjectSymbol[];
    /** Auswahl des Ziels unter den `neighbours` nächsten Instanzen (Standard 6). */
    readonly neighbours?: number;
  };
}

/**
 * Deterministische Lastdaten für Leitungen: `wires` Leitungen auf `pageId` zwischen zufälligen Anschlüssen
 * der Instanzen `symbols` (jede Leitung mit einem Knickpunkt neben dem Raster, damit nie zwei Punkte
 * zusammenfallen). Gleiche Argumente liefern identische Ergebnisse. Mit `options.orthogonal` entstehen
 * stattdessen kurze orthogonale Leitungen zwischen benachbarten Instanzen (Standard unverändert).
 */
export function generatePerfWires(
  pageId: string,
  symbols: readonly SymbolInstanceObject[],
  wires: number,
  seed: number,
  options: PerfWireOptions = {},
): WireObject[] {
  if (options.orthogonal !== undefined) {
    return generateOrthogonalPerfWires(pageId, symbols, wires, seed, options.orthogonal);
  }
  const rng = createRng(seed);
  const gen = createSequentialIdGenerator(`perf-wires-${String(seed)}`);
  const out: WireObject[] = [];
  const candidates = symbols.filter((s) => s.pageId === pageId);
  for (let i = 0; i < wires; i++) {
    const a = candidates.length > 0 ? rng.pick(candidates) : undefined;
    const b = candidates.length > 1 ? rng.pick(candidates) : undefined;
    const from: WireEnd =
      a === undefined
        ? { type: 'free', point: { x: rng.int(10, 90) * 400, y: rng.int(10, 60) * 400 } }
        : { type: 'connection', objectId: a.id, connectionId: rng.bool() ? 'c1' : 'c2' };
    let to: WireEnd =
      b === undefined
        ? { type: 'free', point: { x: rng.int(10, 90) * 400, y: rng.int(10, 60) * 400 } }
        : { type: 'connection', objectId: b.id, connectionId: rng.bool() ? 'c1' : 'c2' };
    if (
      from.type === 'connection' &&
      to.type === 'connection' &&
      from.objectId === to.objectId &&
      from.connectionId === to.connectionId
    ) {
      to = { ...to, connectionId: to.connectionId === 'c1' ? 'c2' : 'c1' };
    }
    out.push({
      id: gen(),
      pageId,
      layerId: BuiltinIds.layers.wires,
      z: 1_000_000 + i,
      kind: 'wire',
      from,
      to,
      vertices: [{ x: rng.int(10, 90) * 400 + 100, y: rng.int(10, 60) * 400 + 100 }],
      routing: 'auto',
      attributes:
        i % 3 === 0
          ? { number: String(i + 1), numberSource: 'auto', crossSection: 1500, color: 'BK' }
          : NO_ATTRIBUTES,
      stroke: { color: null, width: null, lineType: null },
      label: null,
    });
  }
  return out;
}

function generateOrthogonalPerfWires(
  pageId: string,
  symbols: readonly SymbolInstanceObject[],
  wires: number,
  seed: number,
  options: NonNullable<PerfWireOptions['orthogonal']>,
): WireObject[] {
  const rng = createRng(seed);
  const gen = createSequentialIdGenerator(`perf-owires-${String(seed)}`);
  const symbolsById = new Map(options.projectSymbols.map((p) => [p.id, p]));
  const candidates = symbols.filter((s) => s.pageId === pageId);
  const k = Math.max(1, options.neighbours ?? 6);
  // Nächste Nachbarn je Instanz (einmalig, deterministisch: Abstand, dann Index).
  const neighbours = candidates.map((a, ia) =>
    candidates
      .map((b, ib) => ({
        ib,
        d: Math.abs(a.position.x - b.position.x) + Math.abs(a.position.y - b.position.y),
      }))
      .filter((x) => x.ib !== ia)
      .sort((x, y) => x.d - y.d || x.ib - y.ib)
      .slice(0, k)
      .map((x) => x.ib),
  );
  const positionOf = (inst: SymbolInstanceObject, connectionId: string): Point | undefined =>
    resolveInstanceConnection(inst, symbolsById.get(inst.symbolId), connectionId)?.position;
  const out: WireObject[] = [];
  for (let i = 0; i < wires; i++) {
    let from: WireEnd;
    let to: WireEnd;
    let start: Point;
    let end: Point;
    const ia = candidates.length > 1 ? rng.int(0, candidates.length - 1) : -1;
    const a = candidates[ia];
    const nb = neighbours[ia] ?? [];
    const b = nb.length > 0 ? candidates[rng.pick(nb)] : undefined;
    const ca = rng.bool() ? 'c1' : 'c2';
    const cb = rng.bool() ? 'c1' : 'c2';
    const pa = a === undefined ? undefined : positionOf(a, ca);
    const pb = b === undefined ? undefined : positionOf(b, cb);
    if (a === undefined || b === undefined || pa === undefined || pb === undefined) {
      start = { x: rng.int(10, 90) * 400, y: rng.int(10, 60) * 400 };
      end = { x: start.x + 800, y: start.y + 800 };
      from = { type: 'free', point: start };
      to = { type: 'free', point: end };
    } else {
      from = { type: 'connection', objectId: a.id, connectionId: ca };
      start = pa;
      if (pa.x === pb.x && pa.y === pb.y) {
        end = { x: pa.x + 400, y: pa.y + 400 };
        to = { type: 'free', point: end };
      } else {
        to = { type: 'connection', objectId: b.id, connectionId: cb };
        end = pb;
      }
    }
    const vertices = start.x !== end.x && start.y !== end.y ? [{ x: end.x, y: start.y }] : [];
    out.push({
      id: gen(),
      pageId,
      layerId: BuiltinIds.layers.wires,
      z: 1_000_000 + i,
      kind: 'wire',
      from,
      to,
      vertices,
      routing: 'manual',
      attributes:
        i % 3 === 0
          ? { number: String(i + 1), numberSource: 'auto', crossSection: 1500, color: 'BK' }
          : NO_ATTRIBUTES,
      stroke: { color: null, width: null, lineType: null },
      label: null,
    });
  }
  return out;
}
