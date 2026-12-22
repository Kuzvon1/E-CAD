import { describe, expect, it } from 'vitest';
import type {
  Device,
  Page,
  PlcChannel,
  PlcChannelAssignment,
  PlcModule,
  PlcSignalType,
  SymbolDefinition,
  SymbolInstanceObject,
} from '../../src/index';
import {
  PlcAssignmentLimits,
  computeConnectivity,
  computePlcAssignments,
  createDeviceDesignationFormatter,
  createDocumentState,
  runRuleCheck,
} from '../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  generatePerfSymbols,
  generatePerfWires,
  plcTestSymbols,
  testSymbols,
} from '../../src/test-support/index';
import { Scenario, at, pin } from '../connectivity/scenario';
import { bestMedianMsSpaced, bestOfMs, def, must } from '../helpers';

const sensor: SymbolDefinition = {
  ...plcTestSymbols.analogSensor,
  key: 'test.prox',
  functionKind: 'proximitySensor',
};
const relay: SymbolDefinition = {
  ...testSymbols.contactNO,
  key: 'test.plc.relay',
  functionKind: 'plcRelayOutput',
};

/** Eine Seite, eine Baugruppe `A1` und ihre Kanäle; die Verdrahtung baut jeder Fall selbst. */
function rig(signalType: PlcSignalType = 'digitalInput') {
  const s = new Scenario('plc-rig');
  const page: Page = s.page(1);
  const gen = createSequentialIdGenerator('plc-rig-entity');
  /** Je 250 Kanäle eine Baugruppe `A1`, `A2`, … (Grenze je Baugruppe: 256). */
  const cards: Device[] = [];
  const modules: PlcModule[] = [];
  const addModule = (): void => {
    const card = s.device(`A${String(cards.length + 1)}`);
    cards.push(card);
    modules.push({
      id: gen(),
      deviceId: card.id,
      stationId: null,
      rack: 0,
      slot: cards.length,
      typeLabel: '',
    });
  };
  const channels: PlcChannel[] = [];
  let x = 0;
  const next = (): number => (x += 2_000);

  const channel = (name: string, terminals: readonly string[] = [name]): PlcChannel => {
    if (channels.length % 250 === 0) addModule();
    const c: PlcChannel = {
      id: gen(),
      moduleId: def(modules.at(-1)).id,
      sortIndex: (channels.length + 1) * 10,
      name,
      signalType,
      address: null,
      tagName: '',
      comment: '',
      signal: '',
      terminals,
    };
    channels.push(c);
    return c;
  };
  /** Darstellung eines Kanals. */
  const view = (c: PlcChannel, definition?: SymbolDefinition): SymbolInstanceObject => {
    const d =
      definition ??
      (signalType === 'digitalOutput' ? plcTestSymbols.digitalOutput : plcTestSymbols.digitalInput);
    const card = def(cards[modules.findIndex((m) => m.id === c.moduleId)]);
    const o = s.symbol(page, d, card, next(), 0);
    const assigned: SymbolInstanceObject = {
      ...o,
      connectionNames: Object.fromEntries(
        d.connections.map((p, i) => [p.id, c.terminals[i] ?? '']),
      ),
      channelAssignments: Object.fromEntries(
        d.connections.map((p, terminal) => [p.id, { channelId: c.id, terminal }]),
      ),
    };
    s.objects[s.objects.indexOf(o)] = assigned;
    return assigned;
  };
  const symbol = (definition: SymbolDefinition, code: string): SymbolInstanceObject =>
    s.symbol(page, definition, s.device(code), next(), 5_000);
  const wire = (a: SymbolInstanceObject, ac: string, b: SymbolInstanceObject, bc: string): void => {
    s.wire(page, pin(a, ac), pin(b, bc));
  };

  const run = () => {
    const byId = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
      [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const state = must(
      createDocumentState({
        ...buildEmptySnapshot({ sessionId: 'plc-rig' }),
        pages: byId(s.pages),
        pageObjects: byId(s.objects),
        devices: byId(s.devices),
        projectSymbols: byId([...s.symbols.values()]),
        potentials: byId(s.potentials),
        plcModules: byId(modules),
        plcChannels: byId(channels),
      }),
    );
    const model = computePlcAssignments(state, computeConnectivity(state));
    const of = (c: PlcChannel): PlcChannelAssignment => def(model.channels.get(c.id));
    const codes = (c: PlcChannel, list: 'fieldDevices' | 'mismatchedDevices' = 'fieldDevices') =>
      of(c)[list].map((f) => `${def(state.devices.get(f.deviceId)).productCode}:${String(f.hops)}`);
    return { state, model, of, codes };
  };
  return { s, page, channel, view, symbol, wire, run };
}

describe('computePlcAssignments: Suche', () => {
  it('zwei Sensoren parallel werden beide genannt, nach Kennzeichen', () => {
    const r = rig();
    const c = r.channel('0');
    const card = r.view(c);
    const b10 = r.symbol(sensor, 'B10');
    const b2 = r.symbol(sensor, 'B2');
    r.wire(card, 'c1', b10, 'c2');
    r.wire(card, 'c1', b2, 'c2');
    expect(r.run().codes(c)).toEqual(['B2:0', 'B10:0']);
  });

  it('Kontaktkette: die Spule zwei Durchgänge weiter; Kontakte sind am Ausgang nicht unpassend', () => {
    const r = rig('digitalOutput');
    const c = r.channel('0');
    const card = r.view(c);
    const k1 = r.symbol(testSymbols.contactNO, 'K1');
    const k2 = r.symbol(testSymbols.contactNC, 'K2');
    const k3 = r.symbol(testSymbols.coil, 'K3');
    r.wire(card, 'c1', k1, 'c1');
    r.wire(k1, 'c2', k2, 'c1');
    r.wire(k2, 'c2', k3, 'c1');
    const out = r.run();
    expect(out.codes(c)).toEqual(['K3:2']);
    expect(out.codes(c, 'mismatchedDevices')).toEqual([]);
  });

  it('die kleinste Entfernung gewinnt', () => {
    const r = rig('digitalOutput');
    const c = r.channel('0');
    const card = r.view(c);
    const lamp = r.symbol(testSymbols.coil, 'K1');
    const contact = r.symbol(testSymbols.contactNO, 'K2');
    const behind = r.symbol(testSymbols.coil, 'K3');
    r.wire(card, 'c1', lamp, 'c1');
    r.wire(card, 'c1', contact, 'c1');
    r.wire(contact, 'c2', behind, 'c1');
    expect(r.run().codes(c)).toEqual(['K1:0']);
  });

  it.each([
    [PlcAssignmentLimits.maxHops, [`K99:${String(PlcAssignmentLimits.maxHops)}`]],
    [PlcAssignmentLimits.maxHops + 1, []],
  ])('maxHops: Spule hinter %i Kontakten', (count, expected) => {
    const r = rig('digitalOutput');
    const c = r.channel('0');
    let last = r.view(c);
    let lastPin = 'c1';
    for (let i = 0; i < count; i++) {
      const contact = r.symbol(testSymbols.contactNO, `K${String(i + 1)}`);
      r.wire(last, lastPin, contact, 'c1');
      last = contact;
      lastPin = 'c2';
    }
    r.wire(last, lastPin, r.symbol(testSymbols.coil, 'K99'), 'c1');
    expect(r.run().codes(c)).toEqual(expected);
  });

  it('Kreis aus zwei Kontakten endet ohne Fund', () => {
    const r = rig('digitalOutput');
    const c = r.channel('0');
    const card = r.view(c);
    const k1 = r.symbol(testSymbols.contactNO, 'K1');
    const k2 = r.symbol(testSymbols.contactNO, 'K2');
    r.wire(card, 'c1', k1, 'c1');
    r.wire(k1, 'c2', k2, 'c2');
    r.wire(k2, 'c1', card, 'c1');
    const out = r.run();
    expect(out.codes(c)).toEqual([]);
    expect(out.codes(c, 'mismatchedDevices')).toEqual([]);
    expect(out.of(c).status).toBe('connected');
  });

  it('Netz mit direktem Potenzial wird nie durchsucht, auch nicht hinter einem Kontakt', () => {
    const r = rig();
    const direct = r.channel('0');
    const behind = r.channel('1');
    const zero = r.s.potential('0V', 'DCMinus');
    const a = r.view(direct);
    const b = r.view(behind);
    const sensorOnRail = r.symbol(sensor, 'B1');
    const analog = r.symbol(plcTestSymbols.analogSensor, 'B2');
    const rail = r.s.connector(r.page, zero, 30_000, 2_000);
    r.s.wire(r.page, at(rail), pin(sensorOnRail, 'c1'));
    r.wire(a, 'c1', sensorOnRail, 'c1');
    r.wire(b, 'c1', analog, 'c2');
    const out = r.run();
    expect(out.codes(direct)).toEqual([]);
    // Der Analogsensor passt nicht zum Digitaleingang.
    expect(out.codes(behind, 'mismatchedDevices')).toEqual(['B2:0']);
  });

  it('Relaisausgang: Gerät hinter dem Ausgang, Versorgung am Wurzelkontakt, eigener Kontakt zählt nicht', () => {
    const r = rig('digitalOutput');
    const c = r.channel('0', ['13', '14']);
    const card = r.view(c, relay);
    const live = r.s.potential('24V', 'DCPlus');
    const rail = r.s.connector(r.page, live, 30_000, -2_000);
    r.s.wire(r.page, at(rail), pin(card, 'c1'));
    r.wire(card, 'c2', r.symbol(testSymbols.coil, 'K1'), 'c1');
    const out = r.run();
    expect(out.codes(c)).toEqual(['K1:0']);
    expect(out.of(c).supplyPotentialIds).toEqual([live.id]);
  });

  it('Reserve, gezeichnet ohne Leitung und Kommentar je Kanal', () => {
    const r = rig();
    const reserve = r.channel('0');
    const placed = r.channel('1');
    r.view(placed);
    const out = r.run();
    expect(out.of(reserve).status).toBe('reserve');
    expect(out.of(placed)).toMatchObject({ status: 'placed', fieldDevices: [] });
  });

  it('zwei Darstellungen: verdrahtet, sobald eine eine Leitung hat', () => {
    const r = rig();
    const c = r.channel('0');
    r.view(c);
    const second = r.view(c);
    r.wire(second, 'c1', r.symbol(sensor, 'B1'), 'c2');
    const out = r.run();
    expect(out.of(c).status).toBe('connected');
    expect(out.of(c).representations.map((x) => x.connected)).toEqual([false, true]);
    expect(out.codes(c)).toEqual(['B1:0']);
  });

  it(`Budget: 2 000 Kanäle in ${String(PlcAssignmentLimits.computeMs)} ms`, async () => {
    const r = rig();
    const drafts = Array.from({ length: 2_000 }, (_, i) => r.channel(String(i)));
    const views = drafts.map((c) => r.view(c));
    for (let i = 0; i < views.length; i++) {
      const card = def(views[i]);
      r.wire(card, 'c1', r.symbol(sensor, `B${String(i + 1)}`), 'c2');
    }
    // Ballast wie im Benchmark-Projekt: 100 Seiten mit Symbolen und Leitungen.
    for (let p = 0; p < 100; p++) {
      const page = r.s.page(p + 2);
      const sym = generatePerfSymbols(page.id, 50, 1_000 + p);
      const coil = r.symbol(testSymbols.coil, `Q${String(p + 1)}`);
      const instances = sym.objects.map((o) => ({
        ...o,
        symbolId: coil.symbolId,
        deviceId: coil.deviceId,
        role: 'secondary' as const,
      }));
      r.s.objects.push(...instances, ...generatePerfWires(page.id, instances, 100, 2_000 + p));
    }
    const { state } = r.run();
    const connectivity = computeConnectivity(state);
    let count = 0;
    const ms = await bestMedianMsSpaced(
      5,
      () => {
        count = computePlcAssignments(state, connectivity).channels.size;
      },
      { budget: PlcAssignmentLimits.computeMs, rounds: 10 },
    );
    expect(count).toBe(2_000);
    expect(ms).toBeLessThanOrEqual(PlcAssignmentLimits.computeMs);
  });
});

const variant = (
  base: SymbolDefinition,
  key: string,
  functionKind: SymbolDefinition['functionKind'],
): SymbolDefinition => ({ ...base, key, functionKind });
const fuse = variant(testSymbols.contactNO, 'test.fuse', 'fuse');
const breaker = variant(testSymbols.contactNO, 'test.breaker', 'circuitBreaker');
const terminalFuse = variant(testSymbols.contactNO, 'test.terminal.fuse', 'terminalFuse');
const lamp = variant(testSymbols.coil, 'test.lamp', 'lamp');
const fan = variant(testSymbols.coil, 'test.fan', 'fan');
const blackBox = variant(testSymbols.coil, 'test.blackbox', 'blackBox');

/** Versorgung `24V` (bzw. `0V`) über die Organe `guards`; liefert Abgang (letztes Organ, `c2`). */
function strand(
  r: ReturnType<typeof rig>,
  guards: readonly SymbolDefinition[] = [fuse],
  name = '24V',
): SymbolInstanceObject {
  const rail = r.s.connector(
    r.page,
    r.s.potential(name, name === '0V' ? 'DCMinus' : 'DCPlus'),
    40_000,
    -4_000,
  );
  let last: SymbolInstanceObject | undefined;
  guards.forEach((definition, i) => {
    const guard = r.symbol(definition, `F${name === '0V' ? '2' : '1'}${String(i)}`);
    if (last === undefined) r.s.wire(r.page, at(rail), pin(guard, 'c1'));
    else r.wire(last, 'c2', guard, 'c1');
    last = guard;
  });
  return def(last);
}

describe('computePlcAssignments: abgesicherte Versorgung (Review M7, W1)', () => {
  /** Relaisausgang: 13 am Strang, 14 frei für die Last. */
  const relayOnStrand = (guards?: readonly SymbolDefinition[]) => {
    const r = rig('digitalOutput');
    const c = r.channel('0', ['13', '14']);
    const card = r.view(c, relay);
    const supply = strand(r, guards);
    r.wire(supply, 'c2', card, 'c1');
    return { r, c, card, supply };
  };

  it.each([
    ['Sicherung', [fuse]],
    ['zweistufig abgesichert', [breaker, fuse]],
    ['Sicherungsklemme', [terminalFuse]],
  ])('Relaisausgang, am selben Strang hängt eine Leuchte (%s)', (_name, guards) => {
    const { r, c, card, supply } = relayOnStrand(guards);
    r.wire(card, 'c2', r.symbol(testSymbols.coil, 'K2'), 'c1');
    r.wire(supply, 'c2', r.symbol(lamp, 'P1'), 'c1');
    expect(r.run().codes(c)).toEqual(['K2:0']);
  });

  it('Relaisausgang über Öffner an die Spule', () => {
    const { r, c, card, supply } = relayOnStrand();
    const k7 = r.symbol(testSymbols.contactNC, 'K7');
    r.wire(card, 'c2', k7, 'c1');
    r.wire(k7, 'c2', r.symbol(testSymbols.coil, 'K2'), 'c1');
    r.wire(supply, 'c2', r.symbol(lamp, 'P1'), 'c1');
    expect(r.run().codes(c)).toEqual(['K2:1']);
  });

  it('ein Taster schaltet eine zweite Spule vom selben Strang', () => {
    const { r, c, card, supply } = relayOnStrand();
    r.wire(card, 'c2', r.symbol(testSymbols.coil, 'K2'), 'c1');
    const s5 = r.symbol(testSymbols.contactNO, 'S5');
    r.wire(supply, 'c2', s5, 'c1');
    r.wire(s5, 'c2', r.symbol(testSymbols.coil, 'K9'), 'c1');
    expect(r.run().codes(c)).toEqual(['K2:0']);
  });

  it('Relaisausgang an einen Lüfter: kein Feldgerät', () => {
    const { r, c, card, supply } = relayOnStrand();
    r.wire(card, 'c2', r.symbol(fan, 'M1'), 'c1');
    r.wire(supply, 'c2', r.symbol(lamp, 'P1'), 'c1');
    expect(r.run().codes(c)).toEqual([]);
  });

  it('zwei Analogeingänge mit gemeinsamem 0 V hinter einem Automaten: je Kanal ein Sensor', () => {
    const r = rig('analogInput');
    const zero = strand(r, [breaker], '0V');
    const channels = ['1', '2'].map((n) => {
      const c = r.channel(n, [`${n}+`, `${n}-`]);
      const card = r.view(c, plcTestSymbols.analogInput);
      const b = r.symbol(plcTestSymbols.analogSensor, `B${n}`);
      r.wire(b, 'c2', card, 'c1');
      r.wire(zero, 'c2', card, 'c2');
      r.wire(zero, 'c2', b, 'c1');
      return c;
    });
    const out = r.run();
    expect(channels.map((c) => out.codes(c))).toEqual([['B1:0'], ['B2:0']]);
  });

  it('Digitaleingang überwacht den Abgang der Sicherung: kein Feldgerät', () => {
    const r = rig();
    const c = r.channel('0');
    const card = r.view(c);
    const supply = strand(r);
    r.wire(supply, 'c2', card, 'c1');
    r.wire(supply, 'c2', r.symbol(testSymbols.contactNO, 'S1'), 'c1');
    r.wire(supply, 'c2', r.symbol(testSymbols.contactNC, 'K5'), 'c1');
    const out = r.run();
    expect(out.codes(c)).toEqual([]);
    expect(out.codes(c, 'mismatchedDevices')).toEqual([]);
    expect(out.of(c).status).toBe('connected');
  });
});

describe('computePlcAssignments: keine Fehlalarme (Review M7, W4)', () => {
  const inputWith = (...devices: readonly (readonly [SymbolDefinition, string])[]) => {
    const r = rig();
    const c = r.channel('0');
    const card = r.view(c);
    for (const [definition, code] of devices) r.wire(card, 'c1', r.symbol(definition, code), 'c1');
    const out = r.run();
    return out.codes(c, 'mismatchedDevices');
  };

  it('Black Box schaltet den Eingang, parallel eine Meldeleuchte oder ein Analogsensor', () => {
    expect(inputWith([blackBox, 'B1'], [lamp, 'P1'])).toEqual([]);
    expect(inputWith([blackBox, 'B1'], [plcTestSymbols.analogSensor, 'B2'])).toEqual([]);
  });

  it('Rücklesen einer Spule oder Leuchte ist nicht unpassend', () => {
    expect(inputWith([testSymbols.coil, 'K1'])).toEqual([]);
    expect(inputWith([lamp, 'P1'])).toEqual([]);
  });

  it('ein Analogsensor am Digitaleingang bleibt unpassend', () => {
    expect(inputWith([plcTestSymbols.analogSensor, 'B2'])).toEqual(['B2:0']);
  });
});

describe('Adresskonflikte bei vielen gleichen Adressen (Review M7, N5)', () => {
  it('500 Baugruppen × 16 gleiche Adressen: linear, jeder Kanal genannt, im Zeitbudget', () => {
    const gen = createSequentialIdGenerator('plc-many');
    const station = { id: gen(), name: 'SPS1', description: '', controllerId: null };
    const devices: Device[] = [];
    const modules: PlcModule[] = [];
    const channels: PlcChannel[] = [];
    for (let m = 0; m < 500; m++) {
      const device: Device = {
        id: gen(),
        functionNodeId: null,
        locationNodeId: null,
        productCode: `A${String(m + 1)}`,
        description: '',
        properties: {},
      };
      devices.push(device);
      const module = {
        id: gen(),
        deviceId: device.id,
        stationId: station.id,
        rack: 0,
        typeLabel: '',
      };
      modules.push({ ...module, slot: m % 256 });
      for (let bit = 0; bit < 16; bit++) {
        channels.push({
          id: gen(),
          moduleId: module.id,
          sortIndex: (bit + 1) * 10,
          name: String(bit),
          signalType: 'digitalInput',
          address: { byte: bit >> 3, bit: bit % 8 },
          tagName: '',
          comment: '',
          signal: '',
          terminals: [String(bit + 1)],
        });
      }
    }
    const byId = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
      [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const state = must(
      createDocumentState({
        ...buildEmptySnapshot({ sessionId: 'plc-many' }),
        devices: byId(devices),
        plcStations: [station],
        plcModules: byId(modules),
        plcChannels: byId(channels),
      }),
    );
    const connectivity = computeConnectivity(state);
    const formatDevice = createDeviceDesignationFormatter(state.structureNodes, 'repeatPrefix');
    let model = computePlcAssignments(state, connectivity);
    const ms = bestOfMs(
      3,
      () => {
        model = computePlcAssignments(state, connectivity);
        runRuleCheck({ state, connectivity, formatDevice });
      },
      1_000,
    );
    expect(model.addressConflicts).toHaveLength(16 * 499);
    expect(new Set(model.addressConflicts.flatMap((c) => c.channelIds)).size).toBe(8_000);
    expect(ms).toBeLessThanOrEqual(1_000);
  }, 30_000);
});
