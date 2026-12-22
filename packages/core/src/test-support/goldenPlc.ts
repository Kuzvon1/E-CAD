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
  BusNetwork,
  BusNode,
  PlcAddress,
  PlcChannel,
  PlcChannelAssignments,
  PlcModule,
  PlcSignalType,
  PlcStation,
} from '../contracts/plc';
import { PlcLimits } from '../contracts/plc';
import type { ProjectSymbol, SymbolDefinition } from '../contracts/symbol';
import type { StripAssignments } from '../contracts/terminals';
import type {
  PotentialConnectorObject,
  WireAttributes,
  WireDirection,
  WireEnd,
  WireObject,
} from '../contracts/wiring';
import { buildGoldenTerminalCable, terminalCableTestSymbols } from './goldenTerminalCable';
import { createSequentialIdGenerator } from './ids';
import { testProjectSymbol } from './testSymbols';

/**
 * Testsymbole für das Beispielprojekt „Förderband mit SPS“ (M7). Eigene, einfache Zeichnungen; Schlüssel,
 * Funktionsarten und Anschlüsse (ID, Name, Lage, Richtung) entsprechen der mitgelieferten Bibliothek.
 */
function plcDef(
  key: string,
  functionKind: SymbolDefinition['functionKind'],
  name: string,
  connections: readonly (readonly [string, string, number, number, 'up' | 'down'])[],
): SymbolDefinition {
  const stroke = { width: null, lineType: null } as const;
  return {
    key,
    revision: 1,
    name: { de: name, en: name },
    description: { de: '', en: '' },
    categoryId: 'test',
    functionKind,
    representation: 'multiLine',
    graphics: [
      {
        kind: 'rectangle',
        origin: { x: -400, y: 400 },
        width: 1_200,
        height: 800,
        stroke,
        filled: false,
      },
    ],
    connections: connections.map(([id, defaultName, x, y, direction]) => ({
      id,
      defaultName,
      position: { x, y },
      direction,
      nameLabel: null,
    })),
    textSlots: [
      {
        key: 'designation',
        source: 'device.designation',
        position: { x: -600, y: 800 },
        height: 250,
        rotation: 0,
        hAlign: 'right',
        vAlign: 'middle',
        keepUpright: true,
      },
    ],
    keywords: [],
  };
}

export const plcTestSymbols = {
  digitalInput: plcDef('plc.di', 'plcDigitalInput', 'Testdigitaleingang', [
    ['c1', '1', 0, 0, 'up'],
  ]),
  digitalOutput: plcDef('plc.do', 'plcDigitalOutput', 'Testdigitalausgang', [
    ['c1', '1', 0, 1_600, 'down'],
  ]),
  analogInput: plcDef('plc.ai.i', 'plcAnalogInput', 'Testanalogeingang', [
    ['c1', '+', 0, 0, 'up'],
    ['c2', '-', 400, 0, 'up'],
  ]),
  supply: plcDef('plc.supply', 'plcPowerSupply', 'Testversorgung', [
    ['c1', 'L+', 0, 0, 'up'],
    ['c2', 'M', 400, 0, 'up'],
  ]),
  analogSensor: plcDef('analog.2w', 'analogSensor', 'Testanalogsensor', [
    ['c1', '1', 0, 0, 'up'],
    ['c2', '2', 0, 2_000, 'down'],
  ]),
} as const satisfies Record<string, SymbolDefinition>;

/** Wie im Steuerstrom des Förderbands: 0,75 mm² BU. */
const CONTROL: WireAttributes = {
  number: '',
  numberSource: 'none',
  crossSection: 750,
  color: 'BU',
};

export interface GoldenPlcIds {
  /** Seite `=A1+S1/3` „SPS“. */
  readonly page: EntityId;
  /** Stationen nach Name. */
  readonly stations: Readonly<Record<'SPS1' | 'Feld1', EntityId>>;
  /** Baugruppen nach Produktkennzeichen (`A1` … `A5`). */
  readonly modules: Readonly<Record<string, EntityId>>;
  /** Kanäle nach `<Produktkennzeichen>:<Kanalname>`, z. B. `A2:0`. */
  readonly channels: Readonly<Record<string, EntityId>>;
  /** Betriebsmittel nach Produktkennzeichen (neue und die in diesem Projekt benutzten alten). */
  readonly devices: Readonly<Record<string, EntityId>>;
  readonly network: EntityId;
  /** Leitungen 45–57 (Index 0 = Leitung 45). */
  readonly wires: readonly EntityId[];
  /** Darstellungen der Seite 3 in der Reihenfolge der Plantabelle mit erwartetem Pfad. */
  readonly expectedPaths: readonly { readonly objectId: EntityId; readonly path: number }[];
}

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`golden-plc: ${what} fehlt`);
  return value;
}

/**
 * Beispielprojekt „Förderband mit SPS“ (docs/plans/M7.md, Abschnitt „Beispielprojekt“):
 * `buildGoldenTerminalCableDocument()` plus 2 Stationen, 5 Baugruppen mit 22 Kanälen, 1 Netzwerk mit
 * 2 Teilnehmern, Seite 3 „SPS“ und die Leitungen 45–57. Deterministisch (IDs `golden-plc-…`).
 */
export function buildGoldenPlcDocument(): DocumentSnapshot {
  return buildGoldenPlc().snapshot;
}

/** Wie `buildGoldenPlcDocument`, zusätzlich mit den IDs für Tests. */
export function buildGoldenPlc(): {
  readonly snapshot: DocumentSnapshot;
  readonly ids: GoldenPlcIds;
} {
  const gen = createSequentialIdGenerator('golden-plc');
  const base = buildGoldenTerminalCable();
  const snap = base.snapshot;

  const node = (aspect: StructureNode['aspect'], code: string): StructureNode =>
    must(
      snap.structureNodes.find((n) => n.aspect === aspect && n.code === code),
      code,
    );
  const a1 = node('function', 'A1');
  const s1 = node('location', 'S1');
  const m1 = node('location', 'M1');
  const b1 = node('location', 'B1');

  const page: Page = {
    id: gen(),
    kind: 'schematic',
    functionNodeId: a1.id,
    locationNodeId: s1.id,
    number: 3,
    title: 'SPS',
    format: 'A3',
    orientation: 'landscape',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: null,
    fieldValues: {},
  };

  // --- Betriebsmittel ------------------------------------------------------------------------
  const existing = (code: string): Device =>
    must(
      snap.devices.find((d) => d.productCode === code),
      code,
    );
  const newDevices: Device[] = [];
  const device = (location: StructureNode, productCode: string, description: string): Device => {
    const d: Device = {
      id: gen(),
      functionNodeId: a1.id,
      locationNodeId: location.id,
      productCode,
      description,
      properties: {},
    };
    newDevices.push(d);
    return d;
  };
  const dA1 = device(s1, 'A1', 'Zentralbaugruppe');
  const dA2 = device(s1, 'A2', 'Digitale Eingänge');
  const dA3 = device(s1, 'A3', 'Digitale Ausgänge');
  const dA4 = device(s1, 'A4', 'Analoge Eingänge');
  const dA5 = device(m1, 'A5', 'Eingänge Antrieb');
  const dS3 = device(b1, 'S3', 'Taster Quittieren');
  const dP2 = device(s1, 'P2', 'Störung');
  const dK2 = device(s1, 'K2', 'Freigabe Folgeband');
  const dB2 = device(m1, 'B2', 'Bandlast');
  const dK1 = existing('K1');
  const dX3 = existing('X3');

  // --- Stationen, Baugruppen, Kanäle ----------------------------------------------------------
  const sps1: PlcStation = {
    id: gen(),
    name: 'SPS1',
    description: 'Steuerung Förderband',
    controllerId: null,
  };
  const feld1: PlcStation = {
    id: gen(),
    name: 'Feld1',
    description: 'Dezentrale Station Antrieb',
    controllerId: sps1.id,
  };

  const modules: PlcModule[] = [];
  const channels: PlcChannel[] = [];
  const channelIds: Record<string, EntityId> = {};
  interface ChannelSpec {
    readonly terminals: readonly string[];
    readonly address: PlcAddress;
    readonly tagName?: string;
    readonly comment?: string;
  }
  const module = (
    dev: Device,
    station: PlcStation,
    slot: number,
    typeLabel: string,
    signalType: PlcSignalType,
    signal: string,
    specs: readonly ChannelSpec[],
  ): PlcModule => {
    const m: PlcModule = {
      id: gen(),
      deviceId: dev.id,
      stationId: station.id,
      rack: 0,
      slot,
      typeLabel,
    };
    modules.push(m);
    specs.forEach((spec, i) => {
      const c: PlcChannel = {
        id: gen(),
        moduleId: m.id,
        sortIndex: (i + 1) * PlcLimits.sortIndexStep,
        name: String(i),
        signalType,
        address: spec.address,
        tagName: spec.tagName ?? '',
        comment: spec.comment ?? '',
        signal,
        terminals: spec.terminals,
      };
      channels.push(c);
      channelIds[`${dev.productCode}:${c.name}`] = c.id;
    });
    return m;
  };
  /** Digitale Kanäle `0`…, Anschlüsse `1`…, Bits eines Bytes. */
  const digital = (
    count: number,
    byte: number,
    texts: Readonly<Record<number, Pick<ChannelSpec, 'tagName' | 'comment'>>> = {},
  ): ChannelSpec[] =>
    Array.from({ length: count }, (_, bit) => ({
      terminals: [String(bit + 1)],
      address: { byte, bit },
      ...texts[bit],
    }));

  const mA1 = module(dA1, sps1, 1, 'Zentralbaugruppe', 'digitalInput', '', []);
  const mA2 = module(
    dA2,
    sps1,
    2,
    'Digitaleingabe 8 × 24 V DC',
    'digitalInput',
    '24 V DC',
    digital(8, 0, { 0: { tagName: 'Teil_erkannt' }, 1: { tagName: 'Quittieren' } }),
  );
  const mA3 = module(
    dA3,
    sps1,
    3,
    'Digitalausgabe 8 × 24 V DC',
    'digitalOutput',
    '24 V DC',
    digital(8, 0, {
      0: { tagName: 'Stoerung' },
      1: { tagName: 'Folgeband_Ein', comment: 'Folgeband freigeben' },
    }),
  );
  const mA4 = module(dA4, sps1, 4, 'Analogeingabe 2 × 4–20 mA', 'analogInput', '4–20 mA', [
    { terminals: ['1+', '1-'], address: { byte: 64, bit: null }, tagName: 'Bandlast' },
    { terminals: ['2+', '2-'], address: { byte: 66, bit: null } },
  ]);
  const mA5 = module(
    dA5,
    feld1,
    1,
    'Digitaleingabe 4 × 24 V DC',
    'digitalInput',
    '24 V DC',
    digital(4, 2),
  );

  // --- Netzwerk -------------------------------------------------------------------------------
  const network: BusNetwork = {
    id: gen(),
    name: 'Feldbus1',
    protocol: 'Feldbus (Ethernet)',
    description: '',
  };
  const nodes: BusNode[] = [
    { id: gen(), networkId: network.id, deviceId: dA1.id, address: '1', nodeName: 'sps1' },
    { id: gen(), networkId: network.id, deviceId: dA5.id, address: '2', nodeName: 'feld1' },
  ];

  // --- Symbole und Seitenobjekte --------------------------------------------------------------
  const symbols: ProjectSymbol[] = [];
  const symbol = (d: SymbolDefinition): ProjectSymbol => {
    let s =
      snap.projectSymbols.find((p) => p.definition.key === d.key) ??
      symbols.find((p) => p.definition.key === d.key);
    if (s === undefined) {
      s = testProjectSymbol(d, gen());
      symbols.push(s);
    }
    return s;
  };
  for (const d of Object.values(plcTestSymbols)) symbol(d);

  let z = 0;
  const objects: PageObject[] = [];
  const expectedPaths: { objectId: EntityId; path: number }[] = [];
  const instance = (
    d: SymbolDefinition,
    dev: Device,
    role: DeviceRole,
    x: number,
    y: number,
    path: number,
    extra: {
      readonly connectionNames?: Readonly<Record<string, string>>;
      readonly stripAssignments?: StripAssignments;
      readonly channelAssignments?: PlcChannelAssignments;
    } = {},
  ): SymbolInstanceObject => {
    const o: SymbolInstanceObject = {
      id: gen(),
      pageId: page.id,
      layerId: BuiltinIds.layers.symbols,
      z: z++,
      kind: 'symbol',
      symbolId: symbol(d).id,
      deviceId: dev.id,
      role,
      position: { x, y },
      rotation: 0,
      mirrored: false,
      connectionNames: {},
      textPlacements: {},
      ...extra,
    };
    objects.push(o);
    expectedPaths.push({ objectId: o.id, path });
    return o;
  };
  /** Kanaldarstellung: `secondary`, Anschlussbezeichnungen des Kanals in `connectionNames`. */
  const channelSymbol = (
    d: SymbolDefinition,
    dev: Device,
    channelKey: string,
    x: number,
    y: number,
    path: number,
  ): SymbolInstanceObject => {
    const channelId = must(channelIds[channelKey], channelKey);
    const channel = must(
      channels.find((c) => c.id === channelId),
      channelKey,
    );
    const connectionIds = d.connections.map((c) => c.id);
    return instance(d, dev, 'secondary', x, y, path, {
      connectionNames: Object.fromEntries(
        connectionIds.map((id, i) => [id, must(channel.terminals[i], channelKey)]),
      ),
      channelAssignments: Object.fromEntries(
        connectionIds.map((id, terminal) => [id, { channelId, terminal }]),
      ),
    });
  };

  const t = terminalCableTestSymbols;
  const p = plcTestSymbols;
  const x3Strip = must(base.ids.strips['X3'], 'X3');
  const x3t6Entry = must(
    snap.stripEntries.find((e) => e.stripId === x3Strip && e.kind === 'terminal' && e.name === '6'),
    'X3:6',
  ).id;
  const x3t6 = instance(t.terminal, dX3, 'secondary', 3_200, 8_000, 1, {
    stripAssignments: {
      c1: { entryId: x3t6Entry, level: 1 },
      c2: { entryId: x3t6Entry, level: 1 },
    },
  });
  const a2k0 = channelSymbol(p.digitalInput, dA2, 'A2:0', 3_200, 16_000, 1);
  const s3 = instance(t.pushNO, dS3, 'main', 9_200, 8_000, 2);
  const a2k1 = channelSymbol(p.digitalInput, dA2, 'A2:1', 9_200, 16_000, 2);
  const a3k0 = channelSymbol(p.digitalOutput, dA3, 'A3:0', 13_600, 4_000, 3);
  const p2 = instance(t.lamp, dP2, 'main', 13_600, 10_400, 3);
  const a3k1 = channelSymbol(p.digitalOutput, dA3, 'A3:1', 18_800, 4_000, 4);
  const k1no = instance(t.contactNO, dK1, 'secondary', 18_800, 7_200, 4, {
    connectionNames: { c1: '23', c2: '24' },
  });
  const k2 = instance(t.coil, dK2, 'main', 18_800, 12_000, 4);
  const b2 = instance(p.analogSensor, dB2, 'main', 24_000, 8_000, 5);
  const a4k0 = channelSymbol(p.analogInput, dA4, 'A4:0', 24_000, 16_000, 5);
  const a1supply = instance(p.supply, dA1, 'main', 29_200, 8_000, 6);

  const potential = (name: string): EntityId =>
    must(
      snap.potentials.find((x) => x.name === name),
      name,
    ).id;
  const p24 = potential('24V');
  const p0 = potential('0V');
  const connector = (
    potentialId: EntityId,
    x: number,
    y: number,
    direction: WireDirection,
  ): WireEnd => {
    const o: PotentialConnectorObject = {
      id: gen(),
      pageId: page.id,
      layerId: BuiltinIds.layers.connectors,
      z: z++,
      kind: 'potentialConnector',
      position: { x, y },
      potentialId,
      direction,
      label: null,
    };
    objects.push(o);
    return { type: 'connector', objectId: o.id };
  };
  const at = (o: SymbolInstanceObject, connectionId: string): WireEnd => ({
    type: 'connection',
    objectId: o.id,
    connectionId,
  });
  const wires: EntityId[] = [];
  const wire = (from: WireEnd, to: WireEnd): void => {
    const o: WireObject = {
      id: gen(),
      pageId: page.id,
      layerId: BuiltinIds.layers.wires,
      z: z++,
      kind: 'wire',
      from,
      to,
      vertices: [],
      routing: 'manual',
      attributes: CONTROL,
      stroke: { color: null, width: null, lineType: null },
      label: null,
    };
    objects.push(o);
    wires.push(o.id);
  };

  // 45
  wire(at(x3t6, 'c2'), at(a2k0, 'c1'));
  // 46, 47
  wire(connector(p24, 9_200, 6_000, 'down'), at(s3, 'c1'));
  wire(at(s3, 'c2'), at(a2k1, 'c1'));
  // 48, 49
  wire(at(a3k0, 'c1'), at(p2, 'c1'));
  wire(at(p2, 'c2'), connector(p0, 13_600, 14_000, 'up'));
  // 50–52
  wire(at(a3k1, 'c1'), at(k1no, 'c1'));
  wire(at(k1no, 'c2'), at(k2, 'c1'));
  wire(at(k2, 'c2'), connector(p0, 18_800, 15_200, 'up'));
  // 53–55
  wire(connector(p24, 24_000, 6_000, 'down'), at(b2, 'c1'));
  wire(at(b2, 'c2'), at(a4k0, 'c1'));
  wire(at(a4k0, 'c2'), connector(p0, 24_400, 12_000, 'down'));
  // 56, 57
  wire(connector(p24, 29_200, 6_000, 'down'), at(a1supply, 'c1'));
  wire(at(a1supply, 'c2'), connector(p0, 29_600, 6_000, 'down'));

  const stations = [sps1, feld1];
  const snapshot: DocumentSnapshot = {
    ...snap,
    sessionId: 'golden-plc-session',
    pages: sortById([...snap.pages, page]),
    pageObjects: sortById([...snap.pageObjects, ...objects]),
    devices: sortById([...snap.devices, ...newDevices]),
    projectSymbols: sortById([...snap.projectSymbols, ...symbols]),
    plcStations: sortById(stations),
    plcModules: sortById(modules),
    plcChannels: sortById(channels),
    busNetworks: [network],
    busNodes: sortById(nodes),
  };
  return {
    snapshot,
    ids: {
      page: page.id,
      stations: { SPS1: sps1.id, Feld1: feld1.id },
      modules: { A1: mA1.id, A2: mA2.id, A3: mA3.id, A4: mA4.id, A5: mA5.id },
      channels: channelIds,
      devices: Object.fromEntries(
        [...newDevices, dK1, dX3, existing('B1'), existing('P1')].map((d) => [d.productCode, d.id]),
      ),
      network: network.id,
      wires,
      expectedPaths,
    },
  };
}
