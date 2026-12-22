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
  createDocumentState,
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
import { bestMedianMsSpaced, def, must } from '../helpers';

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
    const contact = r.symbol(testSymbols.coil, 'K1');
    const rail = r.s.connector(r.page, zero, 30_000, 2_000);
    r.s.wire(r.page, at(rail), pin(sensorOnRail, 'c1'));
    r.wire(a, 'c1', sensorOnRail, 'c1');
    r.wire(b, 'c1', contact, 'c1');
    const out = r.run();
    expect(out.codes(direct)).toEqual([]);
    // Die Spule passt nicht zum Eingang und hat keinen Durchgang.
    expect(out.codes(behind, 'mismatchedDevices')).toEqual(['K1:0']);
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
