/**
 * Austauschmodell „Förderband mit SPS“ (docs/plans/M7.md) und Zufallsmodelle für die io-Tests.
 * M7: T2 – nach dem T2-Merge liefert `foerderband.plc-exchange.expected.json` das Fixture-Modell.
 */
import type {
  PlcExchangeChannel,
  PlcExchangeDesignation,
  PlcExchangeModel,
  PlcExchangeModule,
  PlcSignalType,
} from '@ecad/core';

const device = (location: string, productCode: string): PlcExchangeDesignation => ({
  functionCodes: ['A1'],
  locationCodes: [location],
  productCode,
});

type Named = Readonly<Record<number, readonly [tagName: string, comment?: string]>>;

function digital(
  signalType: PlcSignalType,
  count: number,
  byte: number,
  named: Named = {},
): PlcExchangeChannel[] {
  return Array.from({ length: count }, (_, i) => ({
    name: String(i),
    signalType,
    address: { byte, bit: i },
    tagName: named[i]?.[0] ?? '',
    comment: named[i]?.[1] ?? '',
    signal: '24 V DC',
    terminals: [String(i + 1)],
  }));
}

const analog = (i: number, tagName: string): PlcExchangeChannel => ({
  name: String(i),
  signalType: 'analogInput',
  address: { byte: 64 + 2 * i, bit: null },
  tagName,
  comment: '',
  signal: '4–20 mA',
  terminals: [`${i + 1}+`, `${i + 1}-`],
});

const module = (
  location: string,
  code: string,
  slot: number,
  description: string,
  typeLabel: string,
  channels: PlcExchangeChannel[],
): PlcExchangeModule => ({
  designation: device(location, code),
  description,
  typeLabel,
  rack: 0,
  slot,
  channels,
});

export const foerderband: PlcExchangeModel = {
  stations: [
    {
      name: 'SPS1',
      description: 'Steuerung Förderband',
      controller: null,
      modules: [
        module('S1', 'A1', 1, 'Zentralbaugruppe', 'Zentralbaugruppe', []),
        module(
          'S1',
          'A2',
          2,
          'Digitale Eingänge',
          'Digitaleingabe 8 × 24 V DC',
          digital('digitalInput', 8, 0, { 0: ['Teil_erkannt'], 1: ['Quittieren'] }),
        ),
        module(
          'S1',
          'A3',
          3,
          'Digitale Ausgänge',
          'Digitalausgabe 8 × 24 V DC',
          digital('digitalOutput', 8, 0, {
            0: ['Stoerung'],
            1: ['Folgeband_Ein', 'Folgeband freigeben'],
          }),
        ),
        module('S1', 'A4', 4, 'Analoge Eingänge', 'Analogeingabe 2 × 4–20 mA', [
          analog(0, 'Bandlast'),
          analog(1, ''),
        ]),
      ],
    },
    {
      name: 'Feld1',
      description: 'Dezentrale Station Antrieb',
      controller: 'SPS1',
      modules: [
        module(
          'M1',
          'A5',
          1,
          'Eingänge Antrieb',
          'Digitaleingabe 4 × 24 V DC',
          digital('digitalInput', 4, 2),
        ),
      ],
    },
  ],
  networks: [
    {
      name: 'Feldbus1',
      protocol: 'Feldbus (Ethernet)',
      description: '',
      nodes: [
        { designation: device('M1', 'A5'), address: '2', nodeName: 'feld1' },
        { designation: device('S1', 'A1'), address: '1', nodeName: 'sps1' },
      ],
    },
  ],
};

/** Mulberry32: fester Seed → gleiche Folge. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Zeichen, die CSV, Formelschutz und XML fordern. */
const Pieces = [
  'a',
  'Ä',
  'ö',
  'ß',
  '€',
  ';',
  ',',
  '"',
  "'",
  '&',
  '<',
  '>',
  '-',
  '=',
  '+',
  '@',
  '😀',
  ' ',
];

export function randomModel(seed: number): PlcExchangeModel {
  const next = random(seed);
  const int = (n: number): number => Math.floor(next() * n);
  const pick = <T>(items: readonly T[]): T => {
    const [item] = items.slice(int(items.length));
    if (item === undefined) throw new Error('empty list');
    return item;
  };
  /** Text nach `PlcLimits.textPattern`: ohne Randleerzeichen, nicht mit `'` beginnend. */
  const text = (allowSpace = true): string => {
    if (int(5) === 0) return '';
    const raw = Array.from({ length: 1 + int(8) }, () => pick(Pieces)).join('');
    const trimmed = (allowSpace ? raw : raw.replace(/ /g, '_')).trim().replace(/^'+/, '').trim();
    return trimmed === '' ? '-x' : trimmed;
  };
  const types: readonly PlcSignalType[] = [
    'digitalInput',
    'digitalOutput',
    'analogInput',
    'analogOutput',
  ];
  let product = 0;
  const modules = (): PlcExchangeModule[] =>
    Array.from({ length: 1 + int(3) }, () => ({
      designation: {
        functionCodes: pick([[], ['A1'], ['A1', 'M2']]),
        locationCodes: pick([[], ['S1'], ['S1', 'B2']]),
        productCode: `A${++product}`,
      },
      ...(int(2) === 0 ? {} : { description: text() }),
      ...(int(2) === 0 ? {} : { typeLabel: text() }),
      rack: int(256),
      slot: int(256),
      channels: Array.from({ length: int(5) }, (_, i) => {
        const signalType = pick(types);
        const digitalType = signalType.startsWith('digital');
        return {
          name: `${pick(['', '-', '=', '&', '"', ';'])}${i}`,
          signalType,
          address: int(4) === 0 ? null : { byte: int(65_535), bit: digitalType ? int(8) : null },
          tagName: text(false),
          comment: text(),
          signal: text(),
          terminals: Array.from({ length: int(3) }, (_, t) => `${pick(['', '-', '='])}${i}.${t}`),
        };
      }),
    }));
  const controllerName = 'S;1';
  const names = [controllerName, '-Feld"2', '=K&3', '<Ü>', 'P+4'];
  const stations = names.map((name, i) => ({
    name,
    ...(int(2) === 0 ? {} : { description: text() }),
    controller: i > 0 && int(2) === 0 ? controllerName : null,
    modules: i === 3 ? [] : modules(),
  }));
  const [first] = stations.flatMap((s) => s.modules);
  if (first === undefined) throw new Error('random model without modules');
  return {
    stations: [...stations, { name: '', controller: null, modules: modules() }],
    networks: [
      {
        name: 'Netz & "1"',
        protocol: text(),
        description: text(),
        nodes: [{ designation: first.designation, address: text(), nodeName: '' }],
      },
      { name: 'leer', protocol: '', description: '', nodes: [] },
    ],
  };
}
