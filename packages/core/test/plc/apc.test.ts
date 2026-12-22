import { describe, expect, it } from 'vitest';
import type {
  Article,
  DocumentSnapshot,
  DocumentState,
  PlcApcChannel,
  PlcApcModel,
  PlcApcModule,
  PlcChannel,
} from '../../src/index';
import {
  buildPlcApc,
  computeConnectivity,
  computePlcAssignments,
  createDocumentEditor,
  createDocumentState,
  createPlcImportCommand,
  planPlcImport,
  plcApcBusType,
  resolvePlcApc,
  toDocumentSnapshot,
  validatePlcApc,
} from '../../src/index';
import { buildGoldenPlc, createSequentialIdGenerator } from '../../src/test-support/index';
import golden from '../fixtures/m9/apc/foerderband.plc-apc.expected.json';
import { canon, def, must } from '../helpers';

/** M9 T9a: AR APC in core (ADR 0057). */

const { snapshot, ids } = buildGoldenPlc();
const state = must(createDocumentState(snapshot));
const fixture = golden as PlcApcModel;

const assignmentsOf = (s: DocumentState) => computePlcAssignments(s, computeConnectivity(s));
const build = (s: DocumentState, projectName = 'Förderband') =>
  must(buildPlcApc({ state: s, projectName, assignments: assignmentsOf(s) }));
const resolve = (s: DocumentState, model: PlcApcModel) =>
  must(resolvePlcApc(s, model, assignmentsOf(s)));
const stateOf = (patch: (s: DocumentSnapshot) => DocumentSnapshot) =>
  must(createDocumentState(patch(snapshot)));
const channelsOf = (patch: (c: PlcChannel) => PlcChannel) =>
  stateOf((s) => ({ ...s, plcChannels: s.plcChannels.map(patch) }));
const channelId = (key: string): string => def(ids.channels[key]);

const emptySnapshot = Object.fromEntries(
  Object.entries(snapshot).map(([key, value]) => [
    key,
    Array.isArray(value) && key !== 'layers' && key !== 'titleBlockTemplates' ? [] : value,
  ]),
) as unknown as DocumentSnapshot;

const editorOf = (s: DocumentState, prefix = 'apc') =>
  createDocumentEditor(s, {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
    undoLimit: 100,
  });

const changeModule = (
  model: PlcApcModel,
  key: string,
  change: (m: PlcApcModule) => PlcApcModule,
): PlcApcModel => ({
  ...model,
  devices: model.devices.map((d) => ({
    ...d,
    modules: d.modules.map((m) => (m.key === key ? change(m) : m)),
  })),
});
const changeChannel = (
  model: PlcApcModel,
  key: string,
  name: string,
  change: (c: PlcApcChannel) => PlcApcChannel,
): PlcApcModel =>
  changeModule(model, key, (m) => ({
    ...m,
    channels: m.channels.map((c) => (c.name === name ? change(c) : c)),
  }));

const A2 = '=A1+S1-A2';
const A4 = '=A1+S1-A4';
const codes = (notices: readonly { code: string; count: number }[]) =>
  notices.map((n) => [n.code, n.count]);

describe('buildPlcApc', () => {
  it('ergibt für das Förderband das handgeschriebene Modell und genau die erwarteten Hinweise', () => {
    const result = build(state);
    expect(result.model).toEqual(fixture);
    expect(codes(result.notices)).toEqual([
      ['typeUnknown', 5],
      ['nodeNameLost', 2],
    ]);
    expect(result.notices[0]?.examples).toEqual([
      '=A1+S1-A1',
      '=A1+S1-A2',
      '=A1+S1-A3',
      '=A1+S1-A4',
      '=A1+M1-A5',
    ]);
    expect(validatePlcApc(result.model).ok).toBe(true);
  });

  it('nimmt Bestellnummer und Hersteller des Artikels und bei Profinet den Stationsnamen', () => {
    const article: Article = {
      id: 'aaaaaaaa-0000-4000-8000-000000000001',
      manufacturer: 'Muster',
      orderNumber: 'M-100',
      typeDesignation: '',
      description: '',
      category: '',
      unit: 'piece',
      price: null,
      dimensions: { width: null, height: null, depth: null },
      datasheetUrl: '',
      eclassCode: '',
      eclassVersion: '',
      accessories: [],
      properties: {},
    };
    const module = def(state.plcModules.get(def(ids.modules['A2'])));
    const next = stateOf((s) => ({
      ...s,
      articles: [...s.articles, article],
      articleAssignments: [
        ...s.articleAssignments,
        {
          id: 'aaaaaaaa-0000-4000-8000-000000000002',
          articleId: article.id,
          owner: { kind: 'device', id: module.deviceId },
          sortIndex: 10,
          quantity: 1_000,
          quantityMode: 'fixed',
          purpose: 'part',
          variant: '',
        },
      ],
      busNetworks: s.busNetworks.map((n) => ({ ...n, protocol: 'PROFINET' })),
    }));
    const result = build(next);
    const a2 = def(result.model.devices[0]?.modules[1]);
    expect([a2.typeIdentifier, a2.manufacturer]).toEqual(['OrderNumber:M-100', 'Muster']);
    expect(result.model.subnets[0]?.nodes.map((n) => n.deviceName)).toEqual(['feld1', 'sps1']);
    expect(codes(result.notices)).toEqual([['typeUnknown', 4]]);
  });

  it('bildet unregelmäßige Adressen auf mehrere Bereiche ab und lässt unvollständige Richtungen weg', () => {
    const irregular = channelsOf((c) =>
      c.id === channelId('A2:2') ? { ...c, address: { byte: 5, bit: 3 } } : c,
    );
    expect(build(irregular).model.devices[0]?.modules[1]?.addresses).toEqual([
      { ioType: 'input', startAddress: 0, bitOffset: 0, length: 2 },
      { ioType: 'input', startAddress: 5, bitOffset: 3, length: 1 },
      { ioType: 'input', startAddress: 0, bitOffset: 3, length: 5 },
    ]);
    const partly = build(
      channelsOf((c) => (c.id === channelId('A2:2') ? { ...c, address: null } : c)),
    );
    expect(partly.model.devices[0]?.modules[1]?.addresses).toEqual([]);
    expect(partly.notices.find((n) => n.code === 'addressPartlyMissing')?.examples).toEqual([A2]);
  });

  it('Hinweise: ohne Station, Zentralbaugruppe, Symbole, Netze, Teilnehmer, Steuerung', () => {
    const loose = build(
      stateOf((s) => ({
        ...s,
        plcModules: s.plcModules.map((m) =>
          m.id === ids.modules['A3'] ? { ...m, stationId: null } : m,
        ),
      })),
    );
    expect(codes(loose.notices)).toContainEqual(['moduleWithoutStation', 1]);

    const noEmpty = build(
      stateOf((s) => ({
        ...s,
        plcModules: s.plcModules.filter((m) => m.id !== ids.modules['A1']),
      })),
    );
    expect(noEmpty.notices.find((n) => n.code === 'cpuAssumed')?.params).toEqual({ module: A2 });
    expect(noEmpty.model.devices[0]?.modules[0]?.itemType).toBe('cpu');

    const tags = build(
      channelsOf((c) => {
        if (c.id === channelId('A2:1')) return { ...c, tagName: 'Teil_erkannt' };
        if (c.id === channelId('A2:3')) return { ...c, comment: 'nur Text' };
        return c;
      }),
    );
    expect(codes(tags.notices)).toContainEqual(['duplicateTag', 1]);
    expect(codes(tags.notices)).toContainEqual(['commentWithoutTag', 1]);

    const bus = build(
      stateOf((s) => ({
        ...s,
        busNetworks: s.busNetworks.map((n) => ({ ...n, protocol: 'Eigenbau' })),
      })),
    );
    expect(bus.model.subnets).toEqual([]);
    expect(bus.model.devices[1]?.controller).toBeNull();
    expect(codes(bus.notices)).toContainEqual(['busTypeUnknown', 1]);
    expect(codes(bus.notices)).toContainEqual(['controllerLinkLost', 1]);

    const node = build(
      stateOf((s) => ({ ...s, busNodes: s.busNodes.map((n) => ({ ...n, address: '' })) })),
    );
    expect(codes(node.notices)).toContainEqual(['nodeSkipped', 2]);
  });

  it('Symbole ohne erreichbare Zentralbaugruppe werden gemeldet', () => {
    const none = build(
      stateOf((s) => ({
        ...s,
        plcModules: s.plcModules.filter((m) => m.id === ids.modules['A5']),
        plcChannels: s.plcChannels
          .filter((c) => c.moduleId === ids.modules['A5'])
          .map((c) => ({ ...c, tagName: 'Signal' + c.name })),
        pageObjects: [],
      })),
    );
    expect(codes(none.notices)).toContainEqual(['tagsWithoutCpu', 4]);
  });

  it('ohne Station und ohne Produktkennzeichen ein verständlicher Fehler', () => {
    const empty = must(createDocumentState(emptySnapshot));
    const r = buildPlcApc({ state: empty, projectName: 'x', assignments: assignmentsOf(empty) });
    expect(r.ok ? null : r.error.params?.['reason']).toBe('noStation');
    const module = def(state.plcModules.get(def(ids.modules['A5'])));
    const unnamed = stateOf((s) => ({
      ...s,
      devices: s.devices.map((d) => (d.id === module.deviceId ? { ...d, productCode: '' } : d)),
    }));
    const r2 = buildPlcApc({
      state: unnamed,
      projectName: 'x',
      assignments: assignmentsOf(unnamed),
    });
    expect(r2.ok ? null : r2.error.params?.['reason']).toBe('missingProductCode');
  });

  it('Netzarten: ganzes Wort, erster Treffer', () => {
    expect(
      ['Feldbus (Ethernet)', 'profinet IO', 'AS-i', 'MPI/Profibus', 'Basis', ''].map(plcApcBusType),
    ).toEqual(['Ethernet', 'Ethernet', 'Asi', 'Profibus', null, null]);
  });
});

describe('resolvePlcApc: Rückimport', () => {
  it('dasselbe Projekt: Vorschau ohne Änderung, keine Hinweise', () => {
    const { model, notices } = resolve(state, fixture);
    const plan = planPlcImport(state, model, 'addAndUpdate');
    expect(plan.items).toEqual([]);
    expect(plan.unchangedCount).toBeGreaterThan(20);
    expect(notices).toEqual([]);
  });

  it('unregelmäßige und fehlende Adressen bleiben', () => {
    for (const patched of [
      channelsOf((c) => (c.id === channelId('A2:2') ? { ...c, address: { byte: 5, bit: 3 } } : c)),
      channelsOf((c) => (c.id === channelId('A2:2') ? { ...c, address: null } : c)),
      channelsOf((c) => (c.id === channelId('A2:1') ? { ...c, address: null } : c)),
      channelsOf((c) => (c.id === channelId('A4:1') ? { ...c, address: null } : c)),
    ]) {
      const { model } = resolve(patched, build(patched).model);
      expect(planPlcImport(patched, model, 'addAndUpdate').items).toEqual([]);
    }
  });

  it('leeres Projekt: legt Stationen, Baugruppen, Kanäle und Netz an; der zweite Import ändert nichts', () => {
    const editor = editorOf(must(createDocumentState(emptySnapshot)));
    const first = resolve(editor.getState(), fixture);
    const plan = planPlcImport(editor.getState(), first.model, 'addAndUpdate');
    const count = (entity: string): number => plan.items.filter((i) => i.entity === entity).length;
    expect(plan.items.every((i) => i.action === 'add')).toBe(true);
    expect([
      count('station'),
      count('module'),
      count('channel'),
      count('network'),
      count('node'),
    ]).toEqual([2, 5, 22, 1, 2]);
    must(editor.execute(createPlcImportCommand(first.model, 'addAndUpdate')));

    const second = resolve(editor.getState(), fixture);
    expect(planPlcImport(editor.getState(), second.model, 'addAndUpdate').items).toEqual([]);
    expect(second.notices).toEqual([]);
    must(createDocumentState(toDocumentSnapshot(editor.getState(), 'x', 0)));
  });

  it('übernimmt Änderungen aus der Datei und leert nichts, was sie nicht kennt', () => {
    const renamed = changeChannel(fixture, A2, '0', (c) => ({
      ...c,
      tag: { ...def(c.tag), name: 'Teil da', comment: 'Neuer Text' },
    }));
    const bare: PlcApcModel = {
      projectName: 'fremd',
      devices: renamed.devices.map(({ comment: _c, ...d }) => ({
        ...d,
        controller: null,
        modules: d.modules.map(
          ({ comment: _m, typeName: _t, addresses: _a, ...m }): PlcApcModule => ({
            ...m,
            addresses: [],
            channels: m.channels.map((c) =>
              c.tag === null || c.tag.name === 'Teil da'
                ? { ...c, tag: c.tag === null ? null : { ...c.tag, logicalAddress: '' } }
                : { ...c, tag: null },
            ),
          }),
        ),
      })),
      subnets: fixture.subnets.map((s) => ({
        ...s,
        nodes: s.nodes.map((n) => ({ ...n, address: '' })),
      })),
    };
    const { model, notices } = resolve(state, bare);
    const plan = planPlcImport(state, model, 'addAndUpdate');
    expect(plan.items.map((i) => [i.action, i.label, i.changes.map((c) => c.field)])).toEqual([
      ['update', `${A2}:0`, ['tagName', 'comment']],
    ]);
    expect(codes(notices)).toEqual([['textAdjusted', 1]]);
    const editor = editorOf(state);
    const before = canon(state);
    must(editor.execute(createPlcImportCommand(model, 'addAndUpdate')));
    const channel = def(editor.getState().plcChannels.get(channelId('A2:0')));
    expect([channel.tagName, channel.signal, channel.terminals]).toEqual([
      'Teil_da',
      '24 V DC',
      ['1'],
    ]);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(before);
  });
});

describe('resolvePlcApc: fremde Dateien', () => {
  const unnamed = (model: PlcApcModel): PlcApcModel => ({
    ...model,
    devices: model.devices.map((d) => ({
      ...d,
      modules: d.modules.map(
        ({
          plantDesignation: _p,
          locationDesignation: _l,
          productDesignation: _d,
          ...m
        }): PlcApcModule => ({ ...m, name: `Karte ${String(m.slot)} ${d.name}` }),
      ),
    })),
  });

  it('ohne Kennzeichen: vorhandene Baugruppe über Station, Rack und Steckplatz', () => {
    const { model, notices } = resolve(state, unnamed(fixture));
    expect(codes(notices)).toEqual([['matchedBySlot', 5]]);
    expect(planPlcImport(state, model, 'addAndUpdate').items).toEqual([]);
  });

  it('ohne Kennzeichen im leeren Projekt: neue Nummern, wiederholbar', () => {
    const editor = editorOf(must(createDocumentState(emptySnapshot)));
    const first = resolve(editor.getState(), unnamed(fixture));
    expect(codes(first.notices)).toEqual([['designationAssigned', 5]]);
    const products = first.model.stations.flatMap((s) =>
      s.modules.map((m) => m.designation.productCode),
    );
    expect(new Set(products).size).toBe(5);
    must(editor.execute(createPlcImportCommand(first.model, 'addAndUpdate')));
    const second = resolve(editor.getState(), unnamed(fixture));
    expect(codes(second.notices)).toEqual([['matchedBySlot', 5]]);
    expect(planPlcImport(editor.getState(), second.model, 'addAndUpdate').items).toEqual([]);
  });

  it('neue Nummer übernimmt die Struktur der übrigen Baugruppen der Station', () => {
    const model: PlcApcModel = {
      ...fixture,
      devices: fixture.devices.map((d, i) =>
        i === 0
          ? {
              ...d,
              modules: [
                ...d.modules,
                {
                  key: 'neu',
                  name: 'DI8',
                  rack: 0,
                  slot: 9,
                  itemType: 'other',
                  typeIdentifier: 'OrderNumber:X-1',
                  addresses: [],
                  channels: [],
                },
              ],
            }
          : d,
      ),
    };
    const result = resolve(state, model);
    const module = def(result.model.stations[0]?.modules.at(-1));
    expect(module.designation.functionCodes).toEqual(['A1']);
    expect(module.designation.locationCodes).toEqual(['S1']);
    expect(codes(result.notices)).toEqual([
      ['designationAssigned', 1],
      ['typeNotImported', 1],
    ]);
  });

  it('Kennzeichen aus dem Namen, auch mit Punktschreibweise und ohne Vorzeichen in den Angaben', () => {
    const model = changeModule(
      changeModule(fixture, A2, ({ productDesignation: _d, ...m }) => ({
        ...m,
        name: '=A1+S1-A2',
      })),
      A4,
      (m) => ({
        ...m,
        plantDesignation: 'A1',
        locationDesignation: 'S1',
        productDesignation: 'A4',
      }),
    );
    expect(planPlcImport(state, resolve(state, model).model, 'addAndUpdate').items).toEqual([]);
  });

  it('Adressen: die am Symbol gilt, Widerspruch wird gemeldet', () => {
    const at = (text: string) =>
      changeChannel(fixture, A2, '0', (c) => ({
        ...c,
        tag: { ...def(c.tag), logicalAddress: text },
      }));
    for (const text of ['0.0', 'I0.0', 'E0.0', '%IX0.0']) {
      expect(resolve(state, at(text)).notices).toEqual([]);
    }
    const mismatch = resolve(state, at('I3.3'));
    expect(codes(mismatch.notices)).toEqual([['addressMismatch', 1]]);
    expect(def(mismatch.model.stations[0]?.modules[1]?.channels[0]).address).toEqual({
      byte: 3,
      bit: 3,
    });

    const noRange = changeModule(at('MW4'), A2, (m) => ({ ...m, addresses: [] }));
    const unreadable = resolve(state, noRange);
    expect(codes(unreadable.notices)).toEqual([['addressUnreadable', 1]]);
    expect(planPlcImport(state, unreadable.model, 'addAndUpdate').items).toEqual([]);
  });

  describe('Adressen aus Bereich und Kanalnummer (Review M9 W1)', () => {
    type Io = 'input' | 'output';
    interface Spec {
      readonly number: number;
      readonly symbol?: string | undefined;
      readonly io?: Io | undefined;
      readonly analog?: boolean | undefined;
    }
    const range = (ioType: Io, startAddress: number, length: number | null) => ({
      ioType,
      startAddress,
      bitOffset: 0,
      length,
    });
    /** Eine fremde Baugruppe im leeren Projekt; Ergebnis: Adresse je Kanal in Dateireihenfolge. */
    const read = (specs: readonly Spec[], addresses: PlcApcModule['addresses']) => {
      const channels = specs.map((s, i): PlcApcChannel => {
        const io = s.io ?? 'input';
        return {
          name: `k${String(i)}`,
          type: s.analog === true ? 'analog' : 'digital',
          ioType: io,
          number: s.number,
          length: s.analog === true ? 16 : 1,
          tag:
            s.symbol === undefined
              ? null
              : {
                  name: `t${String(i)}`,
                  dataType: s.analog === true ? 'WORD' : 'BOOL',
                  ioType: io,
                  logicalAddress: s.symbol,
                },
        };
      });
      const model: PlcApcModel = {
        projectName: 'fremd',
        subnets: [],
        devices: [
          {
            name: 'S',
            controller: null,
            modules: [
              {
                key: 'm',
                name: '-A1',
                rack: 0,
                slot: 1,
                itemType: 'cpu',
                typeIdentifier: null,
                addresses,
                channels,
              },
            ],
          },
        ],
      };
      const result = resolve(must(createDocumentState(emptySnapshot)), model);
      return {
        addresses: def(result.model.stations[0]?.modules[0]).channels.map((c) =>
          c.address === null
            ? null
            : c.address.bit === null
              ? c.address.byte
              : `${String(c.address.byte)}.${String(c.address.bit)}`,
        ),
        notices: codes(result.notices),
      };
    };

    it.each([8, null])('Folge 2, 1, 0 (Länge %s)', (length) => {
      const ranges = [range('input', 10, length)];
      const plain = read([{ number: 2 }, { number: 1 }, { number: 0 }], ranges);
      expect(plain).toEqual({ addresses: ['10.2', '10.1', '10.0'], notices: [] });
      const symbols = read(
        [
          { number: 2, symbol: 'E10.2' },
          { number: 1, symbol: 'E10.1' },
          { number: 0, symbol: 'E10.0' },
        ],
        ranges,
      );
      expect(symbols).toEqual(plain);
    });

    it('nur die Kanäle 0 und 8', () => {
      const ranges = [range('input', 10, 16)];
      const expected = { addresses: ['10.0', '11.0'], notices: [] };
      expect(read([{ number: 0 }, { number: 8 }], ranges)).toEqual(expected);
      expect(
        read(
          [
            { number: 0, symbol: 'E10.0' },
            { number: 8, symbol: 'E11.0' },
          ],
          ranges,
        ),
      ).toEqual(expected);
    });

    it('außerhalb eines bekannten Bereichs bleibt leer, das Symbol gilt trotzdem', () => {
      const ranges = [range('input', 10, 8)];
      expect(read([{ number: 0 }, { number: 8 }], ranges)).toEqual({
        addresses: ['10.0', null],
        notices: [['addressUnreadable', 1]],
      });
      expect(read([{ number: 8, symbol: 'E11.0' }], ranges)).toEqual({
        addresses: ['11.0'],
        notices: [['addressMismatch', 1]],
      });
      // Länge kleiner als die Kanäle (etwa in Byte gezählt): nichts raten.
      expect(read([{ number: 0 }, { number: 1 }], [range('input', 10, 1)]).addresses).toEqual([
        null,
        null,
      ]);
    });

    it('analoge Kanäle mit 16 Bit', () => {
      const ranges = [range('input', 64, 48)];
      const specs = [2, 0, 1].map((number) => ({ number, analog: true }));
      expect(read(specs, ranges)).toEqual({ addresses: [68, 64, 66], notices: [] });
      expect(
        read(
          specs.map((s) => ({ ...s, symbol: `W${String(64 + 2 * s.number)}` })),
          ranges,
        ),
      ).toEqual({ addresses: [68, 64, 66], notices: [] });
    });

    it('gemischte Baugruppe: je Art neu gezählt ist eindeutig', () => {
      const specs: Spec[] = [
        { number: 1 },
        { number: 0 },
        { number: 8, io: 'output' },
        { number: 0, io: 'output' },
      ];
      const ranges = [range('input', 0, 8), range('output', 4, 16)];
      expect(read(specs, ranges)).toEqual({
        addresses: ['0.1', '0.0', '5.0', '4.0'],
        notices: [],
      });
    });

    it('gemischte Baugruppe: durchlaufende Nummern bleiben ohne Adresse, mit Symbol nicht', () => {
      const specs: Spec[] = [
        { number: 0 },
        { number: 1 },
        { number: 2, io: 'output' },
        { number: 3, io: 'output' },
      ];
      const ranges = [range('input', 0, 8), range('output', 4, 8)];
      expect(read(specs, ranges)).toEqual({
        addresses: ['0.0', '0.1', null, null],
        notices: [['addressUnreadable', 2]],
      });
      expect(
        read(
          specs.map((s) =>
            s.io === 'output' ? { ...s, symbol: `A4.${String(s.number - 2)}` } : s,
          ),
          ranges,
        ),
      ).toEqual({ addresses: ['0.0', '0.1', '4.0', '4.1'], notices: [] });
    });

    it('digital und analog in einer Richtung, und mehrere Bereiche', () => {
      expect(
        read([{ number: 0 }, { number: 0, analog: true }], [range('input', 0, 32)]).addresses,
      ).toEqual([null, null]);
      const two = [range('input', 7, 2), range('input', 9, 2)];
      const numbers = [3, 2, 1, 0].map((number) => ({ number }));
      expect(read(numbers, two).addresses).toEqual(['9.1', '9.0', '7.1', '7.0']);
      expect(read(numbers.slice(1), two).addresses).toEqual([null, null, null]);
    });
  });

  it('Kanalbreite 8, Position, Teilnehmer an übergangener Baugruppe', () => {
    const wide = resolve(
      state,
      changeChannel(fixture, A2, '7', (c) => ({ ...c, length: 8 })),
    );
    // Mit gemischten Breiten ist die Stelle der Kanäle ohne Symbol nicht mehr eindeutig.
    expect(codes(wide.notices)).toEqual([
      ['addressUnreadable', 5],
      ['channelWidthUnsupported', 1],
    ]);
    expect(wide.model.stations[0]?.modules[1]?.channels).toHaveLength(7);

    const noSlot = resolve(
      state,
      changeModule(fixture, '=A1+M1-A5', (m) => ({ ...m, slot: null })),
    );
    expect(codes(noSlot.notices)).toEqual([
      ['positionUnsupported', 1],
      ['nodeSkipped', 1],
    ]);
  });

  it('ungültiges Modell ist ein Fehler, keine Ausnahme', () => {
    for (const [payload, reason] of [
      [null, undefined],
      [{ ...fixture, extra: 1 }, 'unknownField'],
      [{ ...fixture, devices: [...fixture.devices, fixture.devices[0]] }, 'duplicate'],
      [
        {
          ...fixture,
          subnets: [{ name: 'n', type: '', nodes: [{ moduleKey: 'x', address: '' }] }],
        },
        'unknownReference',
      ],
      [
        { ...fixture, devices: fixture.devices.map((d) => ({ ...d, controller: d.name })) },
        'invalidController',
      ],
    ] as const) {
      const r = validatePlcApc(payload);
      expect(r.ok).toBe(false);
      if (!r.ok && reason !== undefined) expect(r.error.params?.['reason']).toBe(reason);
    }
  });
});
