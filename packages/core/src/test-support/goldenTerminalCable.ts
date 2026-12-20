import type {
  Cable,
  CableCore,
  CableCoreRole,
  CableDefinitionObject,
  CableType,
  CableTypeCore,
} from '../contracts/cables';
import type { Device, DeviceRole, SymbolInstanceObject } from '../contracts/device';
import type {
  DocumentSnapshot,
  EntityId,
  Page,
  PageObject,
  StructureNode,
} from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type { Point } from '../contracts/geometry';
import type {
  ProjectSymbol,
  SymbolDefinition,
  SymbolGraphic,
  SymbolStroke,
  SymbolTextSlot,
} from '../contracts/symbol';
import type {
  StripAccessoryKind,
  StripAssignments,
  StripEntry,
  TerminalBridge,
  TerminalStrip,
  TerminalType,
} from '../contracts/terminals';
import type {
  PotentialConnectorObject,
  PotentialDefinition,
  PotentialType,
  WireAttributes,
  WireDirection,
  WireEnd,
  WireObject,
} from '../contracts/wiring';
import { createSequentialIdGenerator } from './ids';
import { buildEmptySnapshot } from './snapshot';
import { testProjectSymbol } from './testSymbols';

/**
 * Testsymbole für das Beispielprojekt „Förderband“ (M5). Eigene, einfache Zeichnungen (Bibliothek
 * `TestLibraryId`), unabhängig von packages/symbols; Schlüssel, Funktionsarten und Anschlüsse (ID, Name,
 * Lage, Richtung) entsprechen der mitgelieferten Bibliothek, damit Regeln und Berichte dieselben Slots und
 * Anschlussnamen sehen. Klemmen- und Pinsymbole haben den Platzhalter `strip.entryName`.
 */

const S: SymbolStroke = { width: null, lineType: null };

const line = (x1: number, y1: number, x2: number, y2: number): SymbolGraphic => ({
  kind: 'line',
  start: { x: x1, y: y1 },
  end: { x: x2, y: y2 },
  stroke: S,
});

const rect = (x: number, y: number, w: number, h: number): SymbolGraphic => ({
  kind: 'rectangle',
  origin: { x, y },
  width: w,
  height: h,
  stroke: S,
  filled: false,
});

const circle = (x: number, y: number, r: number): SymbolGraphic => ({
  kind: 'circle',
  center: { x, y },
  radius: r,
  filled: false,
  stroke: S,
});

type Dir = 'up' | 'down';

const conn = (
  id: string,
  defaultName: string,
  x: number,
  y: number,
  direction: Dir,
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
  position: { x: -600, y: 400 },
  height: 250,
  rotation: 0,
  hAlign: 'right',
  vAlign: 'middle',
  keepUpright: true,
};

const entryNameSlot = (x: number, y: number): SymbolTextSlot => ({
  key: 'entryName',
  source: 'strip.entryName',
  position: { x, y },
  height: 250,
  rotation: 0,
  hAlign: 'left',
  vAlign: 'middle',
  keepUpright: true,
});

function def(
  key: string,
  functionKind: SymbolDefinition['functionKind'],
  name: string,
  graphics: SymbolGraphic[],
  connections: SymbolDefinition['connections'],
  textSlots: SymbolTextSlot[] = [designationSlot],
): SymbolDefinition {
  return {
    key,
    revision: 1,
    name: { de: name, en: name },
    description: { de: '', en: '' },
    categoryId: 'test',
    functionKind,
    representation: 'multiLine',
    graphics,
    connections,
    textSlots,
    keywords: [],
  };
}

/** Dreipoliges Gerät mit Anschlüssen 1..6 (Spalten x = 0, 800, 1600; oben y = 0, unten y = 1200). */
function threePole(
  key: string,
  functionKind: SymbolDefinition['functionKind'],
  name: string,
): SymbolDefinition {
  const graphics: SymbolGraphic[] = [];
  for (const x of [0, 800, 1600]) graphics.push(line(x, 0, x, 400), line(x, 800, x, 1200));
  graphics.push(rect(-200, 400, 2000, 400));
  return def(key, functionKind, name, graphics, [
    conn('c1', '1', 0, 0, 'up'),
    conn('c2', '2', 0, 1200, 'down'),
    conn('c3', '3', 800, 0, 'up'),
    conn('c4', '4', 800, 1200, 'down'),
    conn('c5', '5', 1600, 0, 'up'),
    conn('c6', '6', 1600, 1200, 'down'),
  ]);
}

/** Zweipoliges Gerät (oben `top`, unten `bottom`, Abstand `height`). */
function twoPole(
  key: string,
  functionKind: SymbolDefinition['functionKind'],
  name: string,
  top: string,
  bottom: string,
  height = 1200,
): SymbolDefinition {
  return def(
    key,
    functionKind,
    name,
    [
      line(0, 0, 0, height / 3),
      rect(-200, height / 3, 400, height / 3),
      line(0, (2 * height) / 3, 0, height),
    ],
    [conn('c1', top, 0, 0, 'up'), conn('c2', bottom, 0, height, 'down')],
  );
}

export const terminalCableTestSymbols = {
  mainSwitch: threePole('switch.main.3p', 'mainSwitch', 'Testhauptschalter'),
  fuse3: threePole('fuse.3p', 'fuse', 'Testleitungsschutz'),
  contactorMain: threePole('contactor.main.3p', 'powerContactNO', 'Testhauptkontakte'),
  overload: threePole('overload.3p', 'overloadRelay', 'Testüberlastrelais'),
  coil: twoPole('coil.contactor', 'contactorCoil', 'Testschützspule', 'A1', 'A2'),
  contactNO: twoPole('contact.no', 'contactNO', 'Testschließer', '13', '14'),
  thermalNC: twoPole('contact.thermal.nc', 'thermalContactNC', 'Testöffner thermisch', '95', '96'),
  lamp: def(
    'lamp',
    'lamp',
    'Testleuchte',
    [line(0, 0, 0, 400), circle(0, 800, 400), line(0, 1200, 0, 1600)],
    [conn('c1', 'X1', 0, 0, 'up'), conn('c2', 'X2', 0, 1600, 'down')],
  ),
  motor: def(
    'motor.3ph.pe',
    'motor',
    'Testmotor',
    [
      line(0, 0, 0, 800),
      line(800, 0, 800, 400),
      line(1600, 0, 1600, 800),
      circle(800, 1200, 800),
      line(800, 2000, 800, 2400),
    ],
    [
      conn('c1', 'U1', 0, 0, 'up'),
      conn('c2', 'V1', 800, 0, 'up'),
      conn('c3', 'W1', 1600, 0, 'up'),
      conn('c4', 'PE', 800, 2400, 'down'),
    ],
  ),
  proximity: def(
    'prox.ind.3w.no',
    'proximitySensor',
    'Testnäherungsschalter',
    [
      line(0, 0, 0, 400),
      rect(-400, 400, 800, 400),
      line(0, 800, 0, 1200),
      line(-1200, 1200, -400, 800),
    ],
    [
      conn('c1', '1', 0, 0, 'up'),
      conn('c2', '4', 0, 1200, 'down'),
      conn('c3', '3', -1200, 1200, 'down'),
    ],
  ),
  pushNC: twoPole('push.nc', 'pushbuttonNC', 'Testtaster Öffner', '21', '22'),
  pushNO: twoPole('push.no', 'pushbuttonNO', 'Testtaster Schließer', '13', '14'),
  terminal: def(
    'terminal',
    'terminal',
    'Testklemme',
    [line(0, 0, 0, 200), circle(0, 400, 200), line(0, 600, 0, 800)],
    [conn('c1', '1', 0, 0, 'up'), conn('c2', '2', 0, 800, 'down')],
    [designationSlot, entryNameSlot(300, 400)],
  ),
  terminalN: def(
    'terminal.n',
    'terminalN',
    'Testklemme N',
    [line(0, 0, 0, 200), circle(0, 400, 200), line(0, 600, 0, 800), line(-100, 400, 100, 400)],
    [conn('c1', '1', 0, 0, 'up'), conn('c2', '2', 0, 800, 'down')],
    [designationSlot, entryNameSlot(300, 400)],
  ),
  terminalPE: def(
    'terminal.pe',
    'terminalPE',
    'Testklemme PE',
    [line(0, 0, 0, 200), circle(0, 400, 200), line(0, 600, 0, 800), line(-200, 400, 200, 400)],
    [conn('c1', '1', 0, 0, 'up'), conn('c2', '2', 0, 800, 'down')],
    [designationSlot, entryNameSlot(300, 400)],
  ),
  terminalDouble: def(
    'terminal.double',
    'terminal',
    'Testdoppelstockklemme',
    [
      line(0, 0, 0, 200),
      circle(0, 400, 200),
      line(0, 600, 0, 800),
      line(800, 0, 800, 200),
      circle(800, 400, 200),
      line(800, 600, 800, 800),
    ],
    [
      conn('c1', '1', 0, 0, 'up'),
      conn('c2', '2', 0, 800, 'down'),
      conn('c3', '3', 800, 0, 'up'),
      conn('c4', '4', 800, 800, 'down'),
    ],
    [designationSlot, entryNameSlot(1100, 400)],
  ),
  socketPin: def(
    'socket.pin',
    'socketPin',
    'Testbuchse',
    [line(-200, 0, 200, 0), line(0, 0, 0, 1200)],
    [conn('c1', '1', 0, 1200, 'down')],
    [designationSlot, entryNameSlot(300, 400)],
  ),
  plugPin: def(
    'plug.pin',
    'plugPin',
    'Teststift',
    [line(0, 0, 0, 1200), line(-200, 1200, 200, 1200)],
    [conn('c1', '1', 0, 0, 'up')],
    [designationSlot, entryNameSlot(300, 800)],
  ),
} as const satisfies Record<string, SymbolDefinition>;

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const NO_ATTRIBUTES: WireAttributes = {
  number: '',
  numberSource: 'none',
  crossSection: null,
  color: null,
};
/** Hauptstrom im Schrank: 2,5 mm² BK. */
const MAIN: WireAttributes = { ...NO_ATTRIBUTES, crossSection: 2_500, color: 'BK' };
/** Schutzleiter im Schrank: 2,5 mm² GNYE. */
const PE: WireAttributes = { ...NO_ATTRIBUTES, crossSection: 2_500, color: 'GNYE' };
/** Steuerstrom im Schrank: 0,75 mm² BU. */
const CONTROL: WireAttributes = { ...NO_ATTRIBUTES, crossSection: 750, color: 'BU' };

/** Ergebnis von `buildGoldenTerminalCableDocument` mit Zugriff auf die wichtigsten IDs (für Tests). */
export interface GoldenTerminalCableIds {
  readonly pages: readonly [EntityId, EntityId];
  /** Leisten nach Produktkennzeichen (`X1`, `X2`, `X3`, `X10`). */
  readonly strips: Readonly<Record<string, EntityId>>;
  /** Kabel nach Produktkennzeichen (`W1`, `W2`, `W3`). */
  readonly cables: Readonly<Record<string, EntityId>>;
  /** Leitungen in der Reihenfolge der Tabelle im Plan (Index 0 = Leitung 1). */
  readonly wires: readonly EntityId[];
  /** Symbolinstanzen je Seite und erwartetem Pfad (`<Seite>/<Pfad>`), für die Pfadprüfung. */
  readonly expectedPaths: readonly {
    readonly objectId: EntityId;
    readonly page: 1 | 2;
    readonly path: number;
  }[];
}

/**
 * Beispielprojekt „Förderband“ (docs/plans/M5.md, Abschnitt „Beispielprojekt“): 4 Leisten mit 30 Einträgen,
 * 1 Brücke, 6 Klemmentypen, 3 Kabeltypen, 3 Kabel mit 12 Adern, 44 Leitungen (direkt, ohne Routing), davon
 * 10 über Adern, 3 Kabeldefinitionslinien. Deterministisch (fortlaufende IDs `golden-tc-…`).
 */
export function buildGoldenTerminalCableDocument(): DocumentSnapshot {
  return buildGoldenTerminalCable().snapshot;
}

/** Wie `buildGoldenTerminalCableDocument`, zusätzlich mit den IDs für Tests. */
export function buildGoldenTerminalCable(): {
  readonly snapshot: DocumentSnapshot;
  readonly ids: GoldenTerminalCableIds;
} {
  const gen = createSequentialIdGenerator('golden-tc');
  const empty = buildEmptySnapshot({ sessionId: 'golden-tc-session' });

  // --- Struktur und Seiten -------------------------------------------------------------------
  const node = (
    aspect: 'function' | 'location',
    code: string,
    description: string,
    sortOrder: number,
  ) =>
    ({ id: gen(), aspect, parentId: null, code, description, sortOrder }) satisfies StructureNode;
  const a1 = node('function', 'A1', 'Förderband', 10);
  const s1 = node('location', 'S1', 'Schaltschrank', 10);
  const m1 = node('location', 'M1', 'Antrieb', 20);
  const b1 = node('location', 'B1', 'Bedienstelle', 30);

  const page = (number: number, title: string): Page => ({
    id: gen(),
    kind: 'schematic',
    functionNodeId: a1.id,
    locationNodeId: s1.id,
    number,
    title,
    format: 'A3',
    orientation: 'landscape',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: null,
    fieldValues: {},
  });
  const p1 = page(1, 'Hauptstrom');
  const p2 = page(2, 'Steuerung');

  // --- Symbole -------------------------------------------------------------------------------
  const t = terminalCableTestSymbols;
  const symbols = new Map<SymbolDefinition, ProjectSymbol>();
  const sym = (d: SymbolDefinition): ProjectSymbol => {
    let s = symbols.get(d);
    if (s === undefined) {
      s = testProjectSymbol(d, gen());
      symbols.set(d, s);
    }
    return s;
  };
  for (const d of Object.values(t)) sym(d);

  // --- Betriebsmittel ------------------------------------------------------------------------
  const device = (location: StructureNode, productCode: string, description: string): Device => ({
    id: gen(),
    functionNodeId: a1.id,
    locationNodeId: location.id,
    productCode,
    description,
    properties: {},
  });
  const q1 = device(s1, 'Q1', 'Hauptschalter');
  const f1 = device(s1, 'F1', 'Leitungsschutz');
  const k1 = device(s1, 'K1', 'Motorschütz');
  const f2 = device(s1, 'F2', 'Überlastrelais');
  const pLamp = device(s1, 'P1', 'Teil erkannt');
  const mMotor = device(m1, 'M1', 'Motor');
  const bProx = device(m1, 'B1', 'Näherungsschalter');
  const sOff = device(b1, 'S1', 'Taster Aus');
  const sOn = device(b1, 'S2', 'Taster Ein');
  const dX1 = device(s1, 'X1', 'Einspeisung');
  const dX2 = device(s1, 'X2', 'Motor');
  const dX3 = device(s1, 'X3', 'Steuerung 24 V');
  const dX10 = device(m1, 'X10', 'Sensor -B1');
  const dW1 = device(s1, 'W1', 'Motorleitung');
  const dW2 = device(s1, 'W2', 'Steuerleitung');
  const dW3 = device(s1, 'W3', 'Sensorleitung');

  // --- Klemmentypen --------------------------------------------------------------------------
  const terminalType = (
    name: string,
    functionKind: TerminalType['functionKind'],
    levelCount: number,
    ratedCrossSection: number,
    color: string,
    requiresEndPlate: boolean,
  ): TerminalType => ({
    id: gen(),
    name,
    description: '',
    functionKind,
    levelCount,
    ratedCrossSection,
    width: null,
    color,
    requiresEndPlate,
  });
  const dk4 = terminalType('Durchgangsklemme 4 mm²', 'terminal', 1, 4_000, 'GY', true);
  const n4 = terminalType('N-Trennklemme 4 mm²', 'terminalN', 1, 4_000, 'BU', true);
  const pe4 = terminalType('Schutzleiterklemme 4 mm²', 'terminalPE', 1, 4_000, 'GNYE', false);
  const dk25 = terminalType('Durchgangsklemme 2,5 mm²', 'terminal', 1, 2_500, 'GY', true);
  const pe25 = terminalType('Schutzleiterklemme 2,5 mm²', 'terminalPE', 1, 2_500, 'GNYE', false);
  const ds25 = terminalType('Doppelstockklemme 2,5 mm²', 'terminal', 2, 2_500, 'GY', true);

  // --- Leisten und Einträge ------------------------------------------------------------------
  const strips: TerminalStrip[] = [];
  const entries: StripEntry[] = [];
  const strip = (d: Device, kind: TerminalStrip['kind']): TerminalStrip => {
    const s: TerminalStrip = { id: gen(), deviceId: d.id, kind };
    strips.push(s);
    return s;
  };
  type EntrySpec =
    { acc: StripAccessoryKind } | { name: string; type: TerminalType } | { pin: string };
  /** Legt Einträge in gespeicherter Reihenfolge an (sortIndex 10, 20, …); Rückgabe: Name → Eintrags-ID. */
  const fill = (s: TerminalStrip, specs: readonly EntrySpec[]): Record<string, EntityId> => {
    const byName: Record<string, EntityId> = {};
    specs.forEach((spec, i) => {
      const base = { id: gen(), stripId: s.id, sortIndex: (i + 1) * 10 };
      if ('acc' in spec) {
        entries.push({ ...base, kind: 'accessory', accessory: spec.acc, label: '' });
      } else if ('pin' in spec) {
        entries.push({ ...base, kind: 'pin', name: spec.pin, description: '' });
        byName[spec.pin] = base.id;
      } else {
        entries.push({
          ...base,
          kind: 'terminal',
          name: spec.name,
          terminalTypeId: spec.type.id,
          levelCount: spec.type.levelCount,
          description: '',
        });
        byName[spec.name] = base.id;
      }
    });
    return byName;
  };
  const bracket: EntrySpec = { acc: 'endBracket' };
  const plate: EntrySpec = { acc: 'endPlate' };
  const sX1 = strip(dX1, 'terminalStrip');
  const eX1 = fill(sX1, [
    bracket,
    { name: '1', type: dk4 },
    { name: '2', type: dk4 },
    { name: '3', type: dk4 },
    { name: 'N', type: n4 },
    { name: 'PE', type: pe4 },
    plate,
    bracket,
  ]);
  const sX2 = strip(dX2, 'terminalStrip');
  const eX2 = fill(sX2, [
    bracket,
    { name: '1', type: dk25 },
    { name: '2', type: dk25 },
    { name: '3', type: dk25 },
    { name: '4', type: dk25 },
    { name: 'PE', type: pe25 },
    plate,
    bracket,
  ]);
  const sX3 = strip(dX3, 'terminalStrip');
  const eX3 = fill(sX3, [
    bracket,
    { name: '1', type: dk25 },
    { name: '2', type: dk25 },
    { name: '3', type: dk25 },
    { name: '4', type: dk25 },
    { acc: 'partitionPlate' },
    { name: '5', type: ds25 },
    { name: '6', type: dk25 },
    plate,
    bracket,
  ]);
  const sX10 = strip(dX10, 'connector');
  const eX10 = fill(sX10, [{ pin: '1' }, { pin: '2' }, { pin: '3' }, { pin: '4' }]);
  const e = (byName: Record<string, EntityId>, name: string): EntityId => byName[name] ?? '';

  const bridge: TerminalBridge = {
    id: gen(),
    stripId: sX3.id,
    level: 1,
    kind: 'plugIn',
    entryIds: [e(eX3, '1'), e(eX3, '5')].sort(),
  };

  // --- Kabeltypen, Kabel, Adern --------------------------------------------------------------
  const core = (
    designation: string,
    color: string | null,
    crossSection: number | null,
    role: CableCoreRole = 'conductor',
  ): CableTypeCore => ({ designation, color, crossSection, role });
  const cableType = (name: string, cores: CableTypeCore[]): CableType => ({
    id: gen(),
    name,
    description: '',
    cores,
    outerDiameter: null,
    voltageRating: '',
  });
  const tW1 = cableType('Motorleitung 4G1,5', [
    core('1', 'BK', 1_500),
    core('2', 'BK', 1_500),
    core('3', 'BK', 1_500),
    core('GNYE', 'GNYE', 1_500, 'protectiveEarth'),
  ]);
  const tW2 = cableType('Steuerleitung 4x0,75 geschirmt', [
    core('1', 'BK', 750),
    core('2', 'BK', 750),
    core('3', 'BK', 750),
    core('4', 'BK', 750),
    core('SH', null, null, 'shield'),
  ]);
  const tW3 = cableType('Sensorleitung 3x0,34', [
    core('BN', 'BN', 340),
    core('BU', 'BU', 340),
    core('BK', 'BK', 340),
  ]);
  const cables: Cable[] = [];
  const cores: CableCore[] = [];
  const cable = (d: Device, type: CableType): Record<string, EntityId> => {
    const c: Cable = { id: gen(), deviceId: d.id, cableTypeId: type.id, length: null };
    cables.push(c);
    const byDesignation: Record<string, EntityId> = {};
    type.cores.forEach((tc, i) => {
      const cc: CableCore = { id: gen(), cableId: c.id, sortIndex: (i + 1) * 10, ...tc };
      cores.push(cc);
      byDesignation[tc.designation] = cc.id;
    });
    return byDesignation;
  };
  const cW1 = cable(dW1, tW1);
  const cW2 = cable(dW2, tW2);
  const cW3 = cable(dW3, tW3);

  // --- Potenziale ----------------------------------------------------------------------------
  const potential = (name: string, type: PotentialType, voltage: string): PotentialDefinition => ({
    id: gen(),
    name,
    type,
    voltage,
    description: '',
    defaultColor: null,
    defaultCrossSection: null,
  });
  const pL1 = potential('L1', 'L', '400 V AC');
  const pL2 = potential('L2', 'L', '400 V AC');
  const pL3 = potential('L3', 'L', '400 V AC');
  const pN = potential('N', 'N', '230 V AC');
  const pPE = potential('PE', 'PE', '');
  const p24 = potential('24V', 'DCPlus', '24 V DC');
  const p0 = potential('0V', 'DCMinus', '0 V');

  // --- Seitenobjekte -------------------------------------------------------------------------
  let z = 0;
  const objects: PageObject[] = [];
  const expectedPaths: { objectId: EntityId; page: 1 | 2; path: number }[] = [];
  const instance = (
    pg: Page,
    d: SymbolDefinition,
    dev: Device,
    role: DeviceRole,
    x: number,
    y: number,
    path: number,
    stripAssignments?: StripAssignments,
  ): SymbolInstanceObject => {
    const o: SymbolInstanceObject = {
      id: gen(),
      pageId: pg.id,
      layerId: BuiltinIds.layers.symbols,
      z: z++,
      kind: 'symbol',
      symbolId: sym(d).id,
      deviceId: dev.id,
      role,
      position: { x, y },
      rotation: 0,
      mirrored: false,
      connectionNames: {},
      textPlacements: {},
      ...(stripAssignments === undefined ? {} : { stripAssignments }),
    };
    objects.push(o);
    expectedPaths.push({ objectId: o.id, page: pg === p1 ? 1 : 2, path });
    return o;
  };
  /** Klemmensymbol (c1/c2 → Ebene 1). */
  const term = (
    pg: Page,
    d: SymbolDefinition,
    dev: Device,
    entryId: EntityId,
    x: number,
    y: number,
    path: number,
  ) =>
    instance(pg, d, dev, 'secondary', x, y, path, {
      c1: { entryId, level: 1 },
      c2: { entryId, level: 1 },
    });
  const pin = (d: SymbolDefinition, entryId: EntityId, x: number, y: number, path: number) =>
    instance(p2, d, dX10, 'secondary', x, y, path, { c1: { entryId, level: 1 } });

  const connector = (
    pg: Page,
    p: PotentialDefinition,
    x: number,
    y: number,
    direction: WireDirection,
  ) => {
    const o: PotentialConnectorObject = {
      id: gen(),
      pageId: pg.id,
      layerId: BuiltinIds.layers.connectors,
      z: z++,
      kind: 'potentialConnector',
      position: { x, y },
      potentialId: p.id,
      direction,
      label: null,
    };
    objects.push(o);
    return o;
  };

  const wires: EntityId[] = [];
  const at = (o: SymbolInstanceObject, connectionId: string): WireEnd => ({
    type: 'connection',
    objectId: o.id,
    connectionId,
  });
  const toConnector = (o: PotentialConnectorObject): WireEnd => ({
    type: 'connector',
    objectId: o.id,
  });
  const wire = (
    pg: Page,
    from: WireEnd,
    to: WireEnd,
    attributes: WireAttributes,
    cableCoreId?: EntityId,
  ) => {
    const o: WireObject = {
      id: gen(),
      pageId: pg.id,
      layerId: BuiltinIds.layers.wires,
      z: z++,
      kind: 'wire',
      from,
      to,
      vertices: [],
      routing: 'manual',
      attributes: cableCoreId === undefined ? attributes : NO_ATTRIBUTES,
      stroke: { color: null, width: null, lineType: null },
      label: null,
      ...(cableCoreId === undefined ? {} : { cableCoreId }),
    };
    objects.push(o);
    wires.push(o.id);
  };
  const cableLine = (pg: Page, dev: Device, start: Point, end: Point) => {
    const o: CableDefinitionObject = {
      id: gen(),
      pageId: pg.id,
      layerId: BuiltinIds.layers.cables,
      z: z++,
      kind: 'cableDefinition',
      deviceId: dev.id,
      start,
      end,
      label: null,
    };
    objects.push(o);
  };
  const id = (r: Record<string, EntityId>, k: string): EntityId => r[k] ?? '';

  // Seite 1 „Hauptstrom“
  const cL1 = connector(p1, pL1, 3_200, 2_000, 'down');
  const cL2 = connector(p1, pL2, 4_000, 2_000, 'down');
  const cL3 = connector(p1, pL3, 4_800, 2_000, 'down');
  const cN = connector(p1, pN, 9_200, 2_000, 'down');
  const cPE = connector(p1, pPE, 10_000, 2_000, 'down');
  const x1t1 = term(p1, t.terminal, dX1, e(eX1, '1'), 3_200, 2_800, 1);
  const x1t2 = term(p1, t.terminal, dX1, e(eX1, '2'), 4_000, 2_800, 1);
  const x1t3 = term(p1, t.terminal, dX1, e(eX1, '3'), 4_800, 2_800, 1);
  const x1tN = term(p1, t.terminalN, dX1, e(eX1, 'N'), 9_200, 2_800, 2);
  const x1tPE = term(p1, t.terminalPE, dX1, e(eX1, 'PE'), 10_000, 2_800, 2);
  const iQ1 = instance(p1, t.mainSwitch, q1, 'main', 3_200, 4_800, 1);
  const iF1 = instance(p1, t.fuse3, f1, 'main', 3_200, 7_200, 1);
  const iK1main = instance(p1, t.contactorMain, k1, 'secondary', 3_200, 9_600, 1);
  const iF2 = instance(p1, t.overload, f2, 'main', 3_200, 12_000, 1);
  const x2t1 = term(p1, t.terminal, dX2, e(eX2, '1'), 3_200, 14_400, 1);
  const x2t2 = term(p1, t.terminal, dX2, e(eX2, '2'), 4_000, 14_400, 1);
  const x2t3 = term(p1, t.terminal, dX2, e(eX2, '3'), 4_800, 14_400, 1);
  const x2tPE = term(p1, t.terminalPE, dX2, e(eX2, 'PE'), 10_000, 14_400, 2);
  const iM1 = instance(p1, t.motor, mMotor, 'main', 3_200, 18_400, 1);

  // Leitungen 1–5
  wire(p1, toConnector(cL1), at(x1t1, 'c1'), MAIN);
  wire(p1, toConnector(cL2), at(x1t2, 'c1'), MAIN);
  wire(p1, toConnector(cL3), at(x1t3, 'c1'), MAIN);
  wire(p1, toConnector(cN), at(x1tN, 'c1'), MAIN);
  wire(p1, toConnector(cPE), at(x1tPE, 'c1'), PE);
  // 6–8
  wire(p1, at(x1t1, 'c2'), at(iQ1, 'c1'), MAIN);
  wire(p1, at(x1t2, 'c2'), at(iQ1, 'c3'), MAIN);
  wire(p1, at(x1t3, 'c2'), at(iQ1, 'c5'), MAIN);
  // 9–20: Q1 → F1 → K1 → F2 → X2
  const chain: readonly [SymbolInstanceObject, SymbolInstanceObject][] = [
    [iQ1, iF1],
    [iF1, iK1main],
    [iK1main, iF2],
  ];
  for (const [a, b] of chain) {
    wire(p1, at(a, 'c2'), at(b, 'c1'), MAIN);
    wire(p1, at(a, 'c4'), at(b, 'c3'), MAIN);
    wire(p1, at(a, 'c6'), at(b, 'c5'), MAIN);
  }
  wire(p1, at(iF2, 'c2'), at(x2t1, 'c1'), MAIN);
  wire(p1, at(iF2, 'c4'), at(x2t2, 'c1'), MAIN);
  wire(p1, at(iF2, 'c6'), at(x2t3, 'c1'), MAIN);
  // 21
  wire(p1, at(x1tPE, 'c2'), at(x2tPE, 'c1'), PE);
  // 22–25 über -W1
  wire(p1, at(x2t1, 'c2'), at(iM1, 'c1'), NO_ATTRIBUTES, id(cW1, '1'));
  wire(p1, at(x2t2, 'c2'), at(iM1, 'c2'), NO_ATTRIBUTES, id(cW1, '2'));
  wire(p1, at(x2t3, 'c2'), at(iM1, 'c3'), NO_ATTRIBUTES, id(cW1, '3'));
  wire(p1, at(x2tPE, 'c2'), at(iM1, 'c4'), NO_ATTRIBUTES, id(cW1, 'GNYE'));
  cableLine(p1, dW1, { x: 2_400, y: 16_800 }, { x: 9_600, y: 16_800 });

  // Seite 2 „Steuerung“
  const c24 = connector(p2, p24, 2_800, 2_000, 'down');
  const x3t1 = term(p2, t.terminal, dX3, e(eX3, '1'), 2_800, 2_800, 1);
  const x3t2 = term(p2, t.terminal, dX3, e(eX3, '2'), 3_600, 2_800, 1);
  const x3t3 = term(p2, t.terminal, dX3, e(eX3, '3'), 4_400, 2_800, 1);
  const iS1 = instance(p2, t.pushNC, sOff, 'main', 2_800, 6_000, 1);
  const iS2 = instance(p2, t.pushNO, sOn, 'main', 2_800, 8_800, 1);
  const iF2nc = instance(p2, t.thermalNC, f2, 'secondary', 5_600, 13_600, 1);
  const iK1coil = instance(p2, t.coil, k1, 'main', 5_600, 16_800, 1);
  const c0a = connector(p2, p0, 5_600, 20_000, 'up');
  const iK1no = instance(p2, t.contactNO, k1, 'secondary', 9_600, 8_000, 2);
  const x5 = e(eX3, '5');
  const x3t5 = instance(p2, t.terminalDouble, dX3, 'secondary', 18_800, 4_800, 4, {
    c1: { entryId: x5, level: 1 },
    c2: { entryId: x5, level: 1 },
    c3: { entryId: x5, level: 2 },
    c4: { entryId: x5, level: 2 },
  });
  const c0b = connector(p2, p0, 19_600, 3_200, 'down');
  const x3t6 = term(p2, t.terminal, dX3, e(eX3, '6'), 24_000, 4_800, 5);
  const sock1 = pin(t.socketPin, e(eX10, '1'), 18_800, 6_800, 4);
  const sock3 = pin(t.socketPin, e(eX10, '3'), 19_600, 6_800, 4);
  const sock4 = pin(t.socketPin, e(eX10, '4'), 24_000, 6_800, 5);
  const plug1 = pin(t.plugPin, e(eX10, '1'), 18_800, 8_800, 4);
  const plug3 = pin(t.plugPin, e(eX10, '3'), 19_600, 8_800, 4);
  const plug4 = pin(t.plugPin, e(eX10, '4'), 24_000, 8_800, 5);
  const iB1 = instance(p2, t.proximity, bProx, 'main', 18_800, 11_200, 4);
  const iP1 = instance(p2, t.lamp, pLamp, 'main', 25_600, 10_400, 5);
  const c0c = connector(p2, p0, 25_600, 13_600, 'up');

  // 26–44
  wire(p2, toConnector(c24), at(x3t1, 'c1'), CONTROL);
  wire(p2, at(x3t1, 'c2'), at(iS1, 'c1'), NO_ATTRIBUTES, id(cW2, '1'));
  wire(p2, at(iS1, 'c2'), at(iS2, 'c1'), NO_ATTRIBUTES); // Bedienstelle (+B1), nicht im Schrank
  wire(p2, at(iS1, 'c2'), at(x3t2, 'c2'), NO_ATTRIBUTES, id(cW2, '2'));
  wire(p2, at(iS2, 'c2'), at(x3t3, 'c2'), NO_ATTRIBUTES, id(cW2, '3'));
  wire(p2, at(x3t2, 'c1'), at(iK1no, 'c1'), CONTROL);
  wire(p2, at(x3t3, 'c1'), at(iK1no, 'c2'), CONTROL);
  wire(p2, at(x3t3, 'c1'), at(iF2nc, 'c1'), CONTROL);
  wire(p2, at(iF2nc, 'c2'), at(iK1coil, 'c1'), CONTROL);
  wire(p2, at(iK1coil, 'c2'), toConnector(c0a), CONTROL);
  wire(p2, toConnector(c0b), at(x3t5, 'c3'), CONTROL);
  wire(p2, at(x3t5, 'c2'), at(sock1, 'c1'), NO_ATTRIBUTES, id(cW3, 'BN'));
  wire(p2, at(x3t5, 'c4'), at(sock3, 'c1'), NO_ATTRIBUTES, id(cW3, 'BU'));
  wire(p2, at(sock4, 'c1'), at(x3t6, 'c2'), NO_ATTRIBUTES, id(cW3, 'BK'));
  wire(p2, at(x3t6, 'c1'), at(iP1, 'c1'), CONTROL);
  wire(p2, at(iP1, 'c2'), toConnector(c0c), CONTROL);
  // 42–44: Gerätestecker am Sensor (+M1), nicht im Schrank
  wire(p2, at(plug1, 'c1'), at(iB1, 'c1'), NO_ATTRIBUTES);
  wire(p2, at(plug3, 'c1'), at(iB1, 'c3'), NO_ATTRIBUTES);
  wire(p2, at(plug4, 'c1'), at(iB1, 'c2'), NO_ATTRIBUTES);
  cableLine(p2, dW2, { x: 2_400, y: 4_400 }, { x: 5_200, y: 4_400 });
  cableLine(p2, dW3, { x: 18_400, y: 6_400 }, { x: 24_400, y: 6_400 });

  const deviceList = [
    q1,
    f1,
    k1,
    f2,
    pLamp,
    mMotor,
    bProx,
    sOff,
    sOn,
    dX1,
    dX2,
    dX3,
    dX10,
    dW1,
    dW2,
    dW3,
  ];
  const snapshot: DocumentSnapshot = {
    ...empty,
    structureNodes: sortById([a1, s1, m1, b1]),
    pages: sortById([p1, p2]),
    pageObjects: sortById(objects),
    devices: sortById(deviceList),
    projectSymbols: sortById([...symbols.values()]),
    potentials: sortById([pL1, pL2, pL3, pN, pPE, p24, p0]),
    terminalTypes: sortById([dk4, n4, pe4, dk25, pe25, ds25]),
    terminalStrips: sortById(strips),
    stripEntries: sortById(entries),
    terminalBridges: [bridge],
    cableTypes: sortById([tW1, tW2, tW3]),
    cables: sortById(cables),
    cableCores: sortById(cores),
  };
  return {
    snapshot,
    ids: {
      pages: [p1.id, p2.id],
      strips: { X1: sX1.id, X2: sX2.id, X3: sX3.id, X10: sX10.id },
      cables: Object.fromEntries(cables.map((c, i) => [`W${String(i + 1)}`, c.id])),
      wires,
      expectedPaths,
    },
  };
}
