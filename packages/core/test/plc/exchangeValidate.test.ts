import { describe, expect, it } from 'vitest';
import { plcCsvScope, validatePlcExchange } from '../../src/plc/exchangeValidate';

const channel = {
  name: '0',
  signalType: 'digitalInput',
  address: { byte: 0, bit: 0 },
  tagName: 'Teil_erkannt',
  comment: '',
  signal: '24 V DC',
  terminals: ['1'],
};
const designation = { functionCodes: ['A1'], locationCodes: ['S1'], productCode: 'A2' };
const module = {
  designation,
  description: 'Eingänge',
  typeLabel: 'Digitaleingabe',
  rack: 0,
  slot: 2,
  channels: [channel],
};
const station = { name: 'SPS1', description: 'Band', controller: null, modules: [module] };
const node = { designation, address: '1', nodeName: 'sps1' };
const network = { name: 'Feldbus1', protocol: 'P', description: '', nodes: [node] };
const model = { stations: [station], networks: [network] };

const withStation = (patch: object): unknown => ({ stations: [{ ...station, ...patch }] });
const withModule = (patch: object): unknown => withStation({ modules: [{ ...module, ...patch }] });
const withChannel = (patch: object): unknown =>
  withModule({ channels: [{ ...channel, ...patch }] });

describe('validatePlcExchange', () => {
  it('nimmt ein gültiges Modell unverändert an', () => {
    expect(validatePlcExchange(model)).toEqual({ ok: true, value: model });
    expect(validatePlcExchange({ stations: [] }).ok).toBe(true);
  });

  it('erlaubt Gruppe ohne Station, fehlende Steuerung und fehlende Adresse', () => {
    expect(
      validatePlcExchange({
        stations: [
          { name: 'Feld1', controller: 'SPS9', modules: [] },
          {
            name: '',
            controller: null,
            modules: [{ ...module, channels: [{ ...channel, address: null }] }],
          },
        ],
      }).ok,
    ).toBe(true);
  });

  const invalid: readonly (readonly [string, unknown, string])[] = [
    ['kein Objekt', 5, 'notObject'],
    ['ohne Stationen', {}, 'missingField'],
    ['fremdes Feld', { stations: [], extra: 1 }, 'unknownField'],
    ['Stationen keine Liste', { stations: {} }, 'notArray'],
    ['Station doppelt', { stations: [station, { ...station, modules: [] }] }, 'duplicate'],
    ['Stationsname leer am Rand', withStation({ name: ' a' }), 'invalidText'],
    ['Stationsname mit Apostroph', withStation({ name: "'a" }), 'invalidText'],
    [
      'ohne Station nicht zuletzt',
      { stations: [{ name: '', controller: null, modules: [] }, station] },
      'ungroupedNotLast',
    ],
    ['eigene Steuerung', withStation({ controller: 'SPS1' }), 'invalidController'],
    [
      'zwei Stufen',
      {
        stations: [
          { name: 'B', controller: 'C', modules: [] },
          { name: 'A', controller: 'B', modules: [] },
        ],
      },
      'invalidController',
    ],
    [
      'Baugruppe doppelt',
      withStation({ modules: [module, { ...module, channels: [] }] }),
      'duplicate',
    ],
    [
      'ohne Produktcode',
      withModule({ designation: { ...designation, productCode: '' } }),
      'tooShort',
    ],
    [
      'falscher Code',
      withModule({ designation: { ...designation, locationCodes: ['s 1'] } }),
      'invalidText',
    ],
    ['Steckplatz', withModule({ slot: 256 }), 'outOfRange'],
    ['Rack', withModule({ rack: -1 }), 'outOfRange'],
    [
      'Kanal doppelt',
      withModule({ channels: [channel, { ...channel, terminals: [] }] }),
      'duplicate',
    ],
    [
      'Anschluss doppelt',
      withModule({ channels: [channel, { ...channel, name: '1' }] }),
      'duplicate',
    ],
    ['Anschluss mit Komma', withChannel({ terminals: ['1,2'] }), 'invalidText'],
    [
      'neun Anschlüsse',
      withChannel({ terminals: ['1', '2', '3', '4', '5', '6', '7', '8', '9'] }),
      'tooMany',
    ],
    ['Signalart', withChannel({ signalType: 'relay' }), 'invalidEnum'],
    ['Bit 8', withChannel({ address: { byte: 0, bit: 8 } }), 'outOfRange'],
    ['digital ohne Bit', withChannel({ address: { byte: 0, bit: null } }), 'notInteger'],
    [
      'analog mit Bit',
      withChannel({ signalType: 'analogInput', address: { byte: 0, bit: 0 } }),
      'outOfRange',
    ],
    ['Byte', withChannel({ address: { byte: 65_536, bit: 0 } }), 'outOfRange'],
    [
      'Analogwort auf dem letzten Byte',
      withChannel({ signalType: 'analogInput', address: { byte: 65_535, bit: null } }),
      'outOfRange',
    ],
    ['Symbolname mit Leerzeichen', withChannel({ tagName: 'a b' }), 'invalidText'],
    ['Kommentar mehrzeilig', withChannel({ comment: 'a\nb' }), 'invalidText'],
    ['Kommentar zu lang', withChannel({ comment: 'x'.repeat(201) }), 'tooLong'],
    ['Netzwerk doppelt', { stations: [], networks: [network, network] }, 'duplicate'],
    [
      'Teilnehmer doppelt',
      { stations: [], networks: [{ ...network, nodes: [node, node] }] },
      'duplicate',
    ],
    [
      'zu viele Kanäle',
      withModule({
        channels: Array.from({ length: 257 }, (_, i) => ({
          ...channel,
          name: String(i),
          terminals: [],
        })),
      }),
      'tooMany',
    ],
  ];

  it.each(invalid)('lehnt ab: %s', (_label, payload, reason) => {
    const result = validatePlcExchange(payload);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION_FAILED');
      expect(result.error.params?.['reason']).toBe(reason);
    }
  });

  it.each([
    ['digitalInput', { byte: 65_535, bit: 7 }],
    ['analogInput', { byte: 65_534, bit: null }],
  ])('nimmt die letzte Adresse an (%s)', (signalType, address) => {
    expect(validatePlcExchange(withChannel({ signalType, address })).ok).toBe(true);
  });
});

describe('plcCsvScope', () => {
  it('lässt Beschreibungen, Typtext, leere Stationen und Netzwerke weg', () => {
    const full = validatePlcExchange({
      stations: [station, { name: 'Leer', description: '', controller: null, modules: [] }],
      networks: [network],
    });
    expect(full.ok).toBe(true);
    if (!full.ok) return;
    const scoped = plcCsvScope(full.value);
    expect(scoped).toStrictEqual({
      stations: [
        {
          name: 'SPS1',
          controller: null,
          modules: [{ designation, rack: 0, slot: 2, channels: [channel] }],
        },
      ],
    });
    expect(plcCsvScope(scoped)).toStrictEqual(scoped);
  });
});
