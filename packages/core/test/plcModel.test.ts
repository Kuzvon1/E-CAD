import { describe, expect, it } from 'vitest';
import type {
  BusNetwork,
  BusNode,
  ChangeSet,
  DocumentSnapshot,
  EntityChange,
  EntityKind,
  PlcChannel,
  PlcModule,
  PlcStation,
  SymbolDefinition,
  SymbolInstanceObject,
} from '../src/index';
import {
  DefaultPlcSettings,
  DefaultProjectSettings,
  PlcLimits,
  applyChangeSet,
  checkSettings,
  computePagePaths,
  createDocumentState,
  getPathAt,
  normalizeLoadedSettings,
  resolvePlcSlots,
  toDocumentSnapshot,
} from '../src/index';
import {
  buildGoldenPlc,
  buildGoldenPlcDocument,
  plcTestSymbols,
  terminalCableTestSymbols,
} from '../src/test-support/index';
import { ChangeBuilder } from '../src/commands/builder';
import { canon, def, must } from './helpers';

const golden = buildGoldenPlc();
const state = must(createDocumentState(golden.snapshot));
const ids = golden.ids;

let counter = 0;
const newId = (): string =>
  `00000000-0000-4000-8000-${(0xb000 + counter++).toString(16).padStart(12, '0')}`;

const channel = (key: string): PlcChannel => def(state.plcChannels.get(ids.channels[key] ?? ''));
const module = (code: string): PlcModule => def(state.plcModules.get(ids.modules[code] ?? ''));
const station = (name: 'SPS1' | 'Feld1'): PlcStation =>
  def(state.plcStations.get(ids.stations[name]));
const network = (): BusNetwork => def(state.busNetworks.get(ids.network));
const nodeOf = (code: string): BusNode =>
  def([...state.busNodes.values()].find((n) => n.deviceId === module(code).deviceId));
const deviceId = (code: string): string => def(ids.devices[code]);

/** Darstellung eines Kanals. */
const view = (key: string): SymbolInstanceObject => {
  const usage = def(state.getPlcChannelUsage(ids.channels[key] ?? '')[0]);
  const o = def(state.pageObjects.get(usage.objectId));
  if (o.kind !== 'symbol') throw new Error('not a symbol');
  return o;
};

const ins = <T extends { id: string }>(kind: EntityKind, after: T): EntityChange =>
  ({ kind, id: after.id, before: null, after }) as unknown as EntityChange;
const upd = (kind: EntityKind, before: { id: string }, patch: object): EntityChange =>
  ({ kind, id: before.id, before, after: { ...before, ...patch } }) as unknown as EntityChange;
const del = (kind: EntityKind, before: { id: string }): EntityChange =>
  ({ kind, id: before.id, before, after: null }) as unknown as EntityChange;

const SnapshotKeys: Partial<Record<EntityKind, keyof DocumentSnapshot>> = {
  plcStation: 'plcStations',
  plcModule: 'plcModules',
  plcChannel: 'plcChannels',
  busNetwork: 'busNetworks',
  busNode: 'busNodes',
  pageObject: 'pageObjects',
  device: 'devices',
  terminalStrip: 'terminalStrips',
  cable: 'cables',
  projectSymbol: 'projectSymbols',
};

/** Wendet dieselben Änderungen ungeprüft auf den Schnappschuss an (für den Ladeweg). */
function patched(changes: readonly EntityChange[]): DocumentSnapshot {
  let snap: DocumentSnapshot = golden.snapshot;
  for (const c of changes) {
    const key = def(SnapshotKeys[c.kind]);
    const list = (snap[key] as readonly { id: string }[]).filter((e) => e.id !== c.id);
    if (c.after !== null) list.push(c.after as { id: string });
    snap = { ...snap, [key]: list };
  }
  return snap;
}

function reasonOf(r: {
  ok: boolean;
  error?: { params?: Readonly<Record<string, unknown>> };
}): string {
  expect(r.ok).toBe(false);
  return String(r.error?.params?.['reason']);
}

const newStation = (over: Partial<PlcStation> = {}): PlcStation => ({
  id: newId(),
  name: 'SPS2',
  description: '',
  controllerId: null,
  ...over,
});
const newChannel = (over: Partial<PlcChannel> = {}): PlcChannel => ({
  id: newId(),
  moduleId: module('A1').id,
  sortIndex: 10,
  name: 'x',
  signalType: 'digitalInput',
  address: null,
  tagName: '',
  comment: '',
  signal: '',
  terminals: ['9'],
  ...over,
});

interface Case {
  readonly name: string;
  readonly changes: () => EntityChange[];
  readonly reason: string;
  /** Abweichender Grund beim Laden; `null` = der Fall existiert beim Laden nicht. */
  readonly loadReason?: string | null;
}

const withAssignments = (key: string, patch: Partial<SymbolInstanceObject>): EntityChange[] => [
  upd('pageObject', view(key), patch),
];
const ref = (key: string, terminal = 0) => ({ channelId: ids.channels[key] ?? '', terminal });

const cases: readonly Case[] = [
  // --- Grenzen und Muster ---
  {
    name: 'Stationsname mit Leerzeichen am Rand',
    changes: () => [ins('plcStation', newStation({ name: ' SPS2' }))],
    reason: 'invalidFormat',
  },
  {
    name: 'Stationsname zu lang',
    changes: () => [ins('plcStation', newStation({ name: 'x'.repeat(65) }))],
    reason: 'invalidFormat',
  },
  {
    name: 'Beschreibung zu lang',
    changes: () => [ins('plcStation', newStation({ description: 'x'.repeat(201) }))],
    reason: 'tooLong',
  },
  {
    name: 'Rack außerhalb',
    changes: () => [upd('plcModule', module('A2'), { rack: PlcLimits.maxRack + 1 })],
    reason: 'outOfRange',
  },
  {
    name: 'Steckplatz außerhalb',
    changes: () => [upd('plcModule', module('A2'), { slot: -1 })],
    reason: 'outOfRange',
  },
  {
    name: 'Typtext mit Zeilenumbruch',
    changes: () => [upd('plcModule', module('A2'), { typeLabel: 'a\nb' })],
    reason: 'invalidFormat',
  },
  {
    name: 'Kanalname zu lang',
    changes: () => [upd('plcChannel', channel('A2:2'), { name: 'x'.repeat(17) })],
    reason: 'invalidFormat',
  },
  {
    name: 'Symbolname mit Leerzeichen',
    changes: () => [upd('plcChannel', channel('A2:2'), { tagName: 'a b' })],
    reason: 'invalidFormat',
  },
  {
    name: "Kommentar beginnt mit '",
    changes: () => [upd('plcChannel', channel('A2:2'), { comment: "'x" })],
    reason: 'invalidFormat',
  },
  {
    name: 'Anschlussbezeichnung mit Komma',
    changes: () => [upd('plcChannel', channel('A2:2'), { terminals: ['1,2'] })],
    reason: 'invalidFormat',
  },
  {
    name: 'zu viele Anschlüsse',
    changes: () => [
      upd('plcChannel', channel('A2:2'), {
        terminals: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
      }),
    ],
    reason: 'tooMany',
  },
  {
    name: 'Byteadresse außerhalb',
    changes: () => [upd('plcChannel', channel('A2:2'), { address: { byte: 65_536, bit: 0 } })],
    reason: 'outOfRange',
  },
  {
    name: 'digitaler Kanal ohne Bit',
    changes: () => [upd('plcChannel', channel('A2:2'), { address: { byte: 0, bit: null } })],
    reason: 'bitRequired',
  },
  {
    name: 'Bit 8',
    changes: () => [upd('plcChannel', channel('A2:2'), { address: { byte: 0, bit: 8 } })],
    reason: 'outOfRange',
  },
  {
    name: 'analoger Kanal mit Bit',
    changes: () => [upd('plcChannel', channel('A4:1'), { address: { byte: 66, bit: 0 } })],
    reason: 'bitNotAllowed',
  },
  {
    name: 'Netzwerkname leer',
    changes: () => [upd('busNetwork', network(), { name: '' })],
    reason: 'invalidFormat',
  },
  {
    name: 'Teilnehmeradresse mit Tabulator',
    changes: () => [upd('busNode', nodeOf('A1'), { address: '1\t2' })],
    reason: 'invalidFormat',
  },
  // --- Namen und Stationen ---
  {
    name: 'doppelter Stationsname',
    changes: () => [ins('plcStation', newStation({ name: 'SPS1' }))],
    reason: 'duplicateName',
  },
  {
    name: 'doppelter Netzwerkname',
    changes: () => [ins('busNetwork', { ...network(), id: newId() })],
    reason: 'duplicateName',
  },
  {
    name: 'Station ist ihre eigene Steuerung',
    changes: () => [upd('plcStation', station('SPS1'), { controllerId: ids.stations.SPS1 })],
    reason: 'selfController',
    // Beim Laden fällt zuerst die dezentrale Station dieser Steuerung auf
    loadReason: 'controllerDepth',
  },
  {
    name: 'zweite Stufe: Steuerung ist dezentral',
    changes: () => [ins('plcStation', newStation({ controllerId: ids.stations.Feld1 }))],
    reason: 'controllerDepth',
  },
  {
    name: 'zweite Stufe: Steuerung bekommt selbst eine Steuerung',
    changes: () => {
      const s = newStation();
      return [ins('plcStation', s), upd('plcStation', station('SPS1'), { controllerId: s.id })];
    },
    reason: 'controllerDepth',
  },
  {
    name: 'unbekannte Steuerung',
    changes: () => [upd('plcStation', station('Feld1'), { controllerId: newId() })],
    reason: 'unknownReference',
  },
  {
    name: 'Station löschen, die noch benutzt wird',
    changes: () => [del('plcStation', station('Feld1'))],
    reason: 'inUse',
    loadReason: 'unknownReference',
  },
  // --- Baugruppen und Kanäle ---
  {
    name: 'Baugruppe ohne Device',
    changes: () => [upd('plcModule', module('A2'), { deviceId: newId() })],
    reason: 'unknownReference',
  },
  {
    name: 'zwei Baugruppen an einem Device',
    changes: () => [ins('plcModule', { ...module('A1'), id: newId() })],
    reason: 'duplicateModule',
  },
  {
    name: 'Baugruppe an Klemmenleiste',
    changes: () => [upd('plcModule', module('A1'), { deviceId: deviceId('X3') })],
    reason: 'deviceIsStrip',
  },
  {
    name: 'Kabel am Device einer Baugruppe',
    changes: () => {
      const cable = def([...state.cables.values()][0]);
      return [ins('cable', { ...cable, id: newId(), deviceId: module('A1').deviceId })];
    },
    reason: 'deviceIsModule',
    loadReason: 'deviceIsCable',
  },
  {
    name: 'Leiste am Device einer Baugruppe',
    changes: () => [
      ins('terminalStrip', {
        id: newId(),
        deviceId: module('A1').deviceId,
        kind: 'terminalStrip',
      } as never),
    ],
    reason: 'deviceIsModule',
    loadReason: 'deviceIsStrip',
  },
  {
    name: 'Baugruppe mit unbekannter Station',
    changes: () => [upd('plcModule', module('A2'), { stationId: newId() })],
    reason: 'unknownReference',
  },
  {
    name: 'Baugruppe löschen mit Kanälen',
    changes: () => [del('plcModule', module('A5'))],
    reason: 'inUse',
    loadReason: 'unknownReference',
  },
  {
    name: 'Kanal ohne Baugruppe',
    changes: () => [ins('plcChannel', newChannel({ moduleId: newId() }))],
    reason: 'unknownReference',
  },
  {
    name: 'Kanalname doppelt',
    changes: () => [upd('plcChannel', channel('A2:2'), { name: '3' })],
    reason: 'duplicateChannelName',
  },
  {
    name: 'Anschluss doppelt je Baugruppe',
    changes: () => [upd('plcChannel', channel('A2:2'), { terminals: ['4'] })],
    reason: 'duplicateTerminal',
  },
  {
    name: 'Anschluss doppelt im Kanal',
    changes: () => [upd('plcChannel', channel('A4:1'), { terminals: ['3+', '3+'] })],
    reason: 'duplicateTerminal',
  },
  {
    name: 'mehr als 256 Kanäle',
    changes: () =>
      Array.from({ length: PlcLimits.maxChannelsPerModule + 1 }, (_, i) =>
        ins('plcChannel', newChannel({ name: `k${String(i)}`, terminals: [`t${String(i)}`] })),
      ),
    reason: 'tooMany',
  },
  // --- Teilnehmer ---
  {
    name: 'Teilnehmer zweimal im Netzwerk',
    changes: () => [ins('busNode', { ...nodeOf('A1'), id: newId() })],
    reason: 'duplicateNode',
  },
  {
    name: 'Teilnehmer ohne Netzwerk',
    changes: () => [ins('busNode', { ...nodeOf('A1'), id: newId(), networkId: newId() })],
    reason: 'unknownReference',
  },
  {
    name: 'Teilnehmer ohne Device',
    changes: () => [upd('busNode', nodeOf('A1'), { deviceId: newId() })],
    reason: 'unknownReference',
  },
  {
    name: 'Netzwerk löschen mit Teilnehmern',
    changes: () => [del('busNetwork', network())],
    reason: 'inUse',
    loadReason: 'unknownReference',
  },
  // --- Kanalzuordnung ---
  {
    name: 'leere Zuordnung',
    changes: () => withAssignments('A2:0', { channelAssignments: {} }),
    reason: 'emptyObject',
  },
  {
    name: 'Zuordnung an fremdem Device',
    changes: () => withAssignments('A2:0', { deviceId: module('A3').deviceId }),
    reason: 'deviceMismatch',
  },
  {
    name: 'Zuordnung ohne Device',
    changes: () => withAssignments('A2:0', { deviceId: null }),
    reason: 'deviceRequired',
  },
  {
    name: 'Zuordnung an Hauptdarstellung',
    changes: () => withAssignments('A2:0', { role: 'main' }),
    reason: 'roleNotAllowed',
  },
  {
    name: 'Signalart passt nicht zum Symbol',
    changes: () => [upd('plcChannel', channel('A2:0'), { signalType: 'digitalOutput' })],
    reason: 'signalTypeMismatch',
  },
  {
    name: 'Anschlusszahl passt nicht',
    changes: () => [upd('plcChannel', channel('A2:0'), { terminals: ['1', '1b'] })],
    reason: 'terminalCountMismatch',
  },
  {
    name: 'falscher Anschlussindex',
    changes: () =>
      withAssignments('A4:0', { channelAssignments: { c1: ref('A4:0', 1), c2: ref('A4:0', 0) } }),
    reason: 'terminalMismatch',
  },
  {
    name: 'nicht alle Anschlüsse eines Slots',
    changes: () => withAssignments('A4:0', { channelAssignments: { c1: ref('A4:0') } }),
    reason: 'channelSlotMismatch',
  },
  {
    name: 'Slot auf zwei Kanäle',
    changes: () =>
      withAssignments('A4:0', { channelAssignments: { c1: ref('A4:0'), c2: ref('A4:1', 1) } }),
    reason: 'channelSlotMismatch',
  },
  {
    name: 'unbekannter Anschluss',
    changes: () => withAssignments('A2:0', { channelAssignments: { c9: ref('A2:0') } }),
    reason: 'channelSlotMismatch',
  },
  {
    name: 'unbekannter Kanal',
    changes: () =>
      withAssignments('A2:0', { channelAssignments: { c1: { channelId: newId(), terminal: 0 } } }),
    reason: 'unknownReference',
  },
  {
    name: 'Kanal löschen, der dargestellt wird',
    changes: () => [del('plcChannel', channel('A2:0'))],
    reason: 'unknownReference',
  },
  {
    name: 'Zuordnung zusammen mit Leistenzuordnung',
    changes: () =>
      withAssignments('A2:0', { stripAssignments: { c1: { entryId: newId(), level: 1 } } }),
    // die Leistenprüfung (M5) greift zuerst
    reason: 'notStripSymbol',
  },
  {
    name: 'Symbol ohne Kanalfunktion',
    changes: () => {
      const supply = def(
        state.findProjectSymbol(
          def(state.projectSymbols.get(view('A2:0').symbolId)).libraryId,
          'plc.supply',
        ),
      );
      return withAssignments('A2:0', { symbolId: supply.id });
    },
    reason: 'notAChannelSymbol',
  },
  {
    name: 'Device der Baugruppe löschen',
    changes: () => [del('device', def(state.devices.get(module('A5').deviceId)))],
    reason: 'inUse',
    loadReason: 'unknownReference',
  },
];

describe('Invarianten: ChangeSet und Laden', () => {
  it.each(cases)('$name', ({ changes, reason, loadReason }) => {
    const set = changes();
    expect(reasonOf(applyChangeSet(state, { changes: set })), 'ChangeSet').toBe(reason);
    if (loadReason !== null) {
      expect(reasonOf(createDocumentState(patched(set))), 'Laden').toBe(loadReason ?? reason);
    }
  });

  it('gültige Tausche in einem ChangeSet (Namen, Anschlüsse)', () => {
    const [a, b] = [channel('A2:2'), channel('A2:3')];
    const next = applyChangeSet(state, {
      changes: [
        upd('plcChannel', a, { name: b.name, terminals: b.terminals }),
        upd('plcChannel', b, { name: a.name, terminals: a.terminals }),
      ],
    });
    expect(next.ok).toBe(true);
  });
});

describe('Beispielprojekt Förderband mit SPS', () => {
  it('2 Stationen, 5 Baugruppen, 22 Kanäle, 1 Netzwerk, 2 Teilnehmer, 57 Leitungen', () => {
    expect(state.plcStations.size).toBe(2);
    expect(state.plcModules.size).toBe(5);
    expect(state.plcChannels.size).toBe(22);
    expect(state.busNetworks.size).toBe(1);
    expect(state.busNodes.size).toBe(2);
    expect([...state.pageObjects.values()].filter((o) => o.kind === 'wire')).toHaveLength(57);
    expect(state.settings.plc).toEqual(DefaultPlcSettings);
    expect(state.getPlcModuleIds(ids.stations.SPS1)).toEqual(
      ['A1', 'A2', 'A3', 'A4'].map((k) => ids.modules[k]),
    );
    expect(state.getPlcChannelIds(module('A2').id)).toHaveLength(8);
    expect(state.getPlcModuleByDevice(module('A3').deviceId)?.id).toBe(ids.modules['A3']);
    expect(state.findPlcStationByName('Feld1')?.controllerId).toBe(ids.stations.SPS1);
    expect(state.findBusNetworkByName('Feldbus1')?.id).toBe(ids.network);
    expect(state.getBusNodeIds(ids.network)).toHaveLength(2);
    expect(state.getBusNodeIdsByDevice(module('A5').deviceId)).toHaveLength(1);
    expect(state.getPlcChannelUsage(ids.channels['A4:0'] ?? '').map((u) => u.terminal)).toEqual([
      0, 1,
    ]);
    expect(state.getPlcChannelUsage(ids.channels['A2:5'] ?? '')).toEqual([]);
  });

  it('Pfade laut Tabelle', () => {
    const layout = computePagePaths(state, ids.page);
    const actual = ids.expectedPaths.map(({ objectId }) => {
      const o = def(state.pageObjects.get(objectId));
      if (o.kind !== 'symbol') throw new Error('not a symbol');
      return (getPathAt(layout, o.position.x)?.index ?? -1) + 1;
    });
    expect(actual).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 4, 5, 5, 6]);
  });

  it('Schnappschuss-Roundtrip und Determinismus', () => {
    expect(canon(state)).toBe(canon(must(createDocumentState(buildGoldenPlcDocument()))));
    const snap = toDocumentSnapshot(state, golden.snapshot.sessionId, 0);
    expect(JSON.stringify(snap)).toBe(JSON.stringify(golden.snapshot));
  });
});

describe('ChangeBuilder', () => {
  it('put/remove der fünf Entitäten ergibt ein anwendbares ChangeSet', () => {
    const builder = new ChangeBuilder(state);
    const s = newStation();
    builder.put('plcStation', s);
    builder.put('plcModule', { ...module('A5'), stationId: s.id });
    for (const c of builder.channelsOfModule(module('A5').id)) builder.remove('plcChannel', c.id);
    builder.put('busNetwork', { ...network(), protocol: 'x' });
    builder.remove('busNode', nodeOf('A5').id);
    expect(builder.channelsOfModule(module('A5').id)).toEqual([]);
    expect(builder.modulesOfStation(s.id).map((m) => m.id)).toEqual([module('A5').id]);
    expect(builder.moduleOfDevice(module('A5').deviceId)?.stationId).toBe(s.id);
    expect(builder.nodesOfNetwork(ids.network)).toHaveLength(1);
    expect(builder.nodesOfDevice(module('A5').deviceId)).toEqual([]);
    expect(builder.instancesOfChannel(ids.channels['A2:0'] ?? '')).toHaveLength(1);
    expect(must(applyChangeSet(state, builder.build())).plcChannels.size).toBe(18);
  });
});

describe('resolvePlcSlots', () => {
  const slots = (d: SymbolDefinition) => resolvePlcSlots(d).map((s) => s.connectionIds);
  const multi = (functionKind: SymbolDefinition['functionKind']): SymbolDefinition => ({
    ...plcTestSymbols.analogInput,
    functionKind,
    connections: [
      { ...def(plcTestSymbols.analogInput.connections[1]), id: 'b' },
      { ...def(plcTestSymbols.analogInput.connections[0]), id: 'a' },
    ],
  });

  it('digital und Zähler: je Anschluss ein Slot (nach x, y, ID)', () => {
    for (const kind of ['plcDigitalInput', 'plcDigitalOutput', 'plcCounterInput'] as const) {
      expect(slots(multi(kind))).toEqual([['a'], ['b']]);
    }
  });

  it('analog und Relais: ein Slot; andere Funktionen: keiner', () => {
    for (const kind of ['plcAnalogInput', 'plcAnalogOutput', 'plcRelayOutput'] as const) {
      expect(slots(multi(kind))).toEqual([['a', 'b']]);
    }
    expect(resolvePlcSlots(plcTestSymbols.supply)).toEqual([]);
    expect(resolvePlcSlots(terminalCableTestSymbols.lamp)).toEqual([]);
    expect(resolvePlcSlots(multi('plcRelayOutput'))[0]?.signalType).toBe('digitalOutput');
  });
});

describe('Einstellungen plc', () => {
  const { plc: _plc, ...without } = DefaultProjectSettings;

  it('streng beim Schreiben', () => {
    for (const bad of [without, { ...without, plc: { addressStyle: 'x' } }]) {
      expect(() => {
        checkSettings(bad);
      }).toThrow();
      const cs: ChangeSet = {
        changes: [
          { kind: 'settings', id: 'settings', before: state.settings, after: bad as never },
        ],
      };
      expect(applyChangeSet(state, cs).ok).toBe(false);
    }
  });

  it.each([
    ['fehlt', without],
    ['kein Objekt', { ...without, plc: 5 }],
    ['ungültiger Wert', { ...without, plc: { addressStyle: 'x' } }],
    ['unbekanntes Feld', { ...without, plc: { addressStyle: 'german', extra: 1 } }],
  ])('ladetolerant: %s → Standard mit Warnung', (_n, raw) => {
    const r = normalizeLoadedSettings(raw);
    expect(r.value.plc).toEqual(DefaultPlcSettings);
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it('gültige Schreibweise bleibt', () => {
    const r = normalizeLoadedSettings({ ...without, plc: { addressStyle: 'iec' } });
    expect(r.value.plc.addressStyle).toBe('iec');
    expect(r.warnings).toEqual([]);
  });
});
