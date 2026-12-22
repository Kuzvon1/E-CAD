/**
 * Austauschmodell „Förderband mit SPS“ (docs/plans/M7.md) und Zufallsmodelle für die io-Tests.
 */
import { readFileSync } from 'node:fs';
import type { PlcExchangeModel, PlcExchangeModule, PlcSignalType } from '@ecad/core';

/** Handgeschriebene Erwartung aus T2 (core), einzige Quelle des Fixture-Modells. */
export const foerderband = JSON.parse(
  readFileSync(
    new URL('../../core/test/fixtures/m7/foerderband.plc-exchange.expected.json', import.meta.url),
    'utf-8',
  ),
) as PlcExchangeModel;

/** Werte, die eine Tabellenkalkulation ungeschützt umdeuten würde (nur Zeichen aus Windows-1252). */
const risky = [
  '01',
  '007',
  '1.0',
  '1.2',
  '1,5',
  '1-',
  '1+',
  '1-2',
  '1/2',
  '1e5',
  '(1)',
  '5%',
  '1:30',
  '-5',
  '+S1',
  '=A1',
  '@x',
  'wahr',
  'TRUE',
  'MRZ1',
  'Mai5',
  'SEPT1',
  '5A',
  '12.12',
  '.5',
  '192.168.0.1',
  '1234567890123456',
  'E0.0',
  '0',
  '7',
];

/** Erfundenes Modell im Umfang der CSV; Grundlage der in Excel gespeicherten Fixture. */
export const spreadsheetModel: PlcExchangeModel = {
  stations: [
    {
      name: '1.2',
      controller: null,
      modules: [
        {
          // Zehn Kanäle mit den Anschlüssen 1–20 (Review M7 W2).
          designation: { functionCodes: ['A1'], locationCodes: ['S1'], productCode: 'A1' },
          rack: 0,
          slot: 1,
          channels: Array.from({ length: 10 }, (_, i) => ({
            name: String(i).padStart(2, '0'),
            signalType: 'analogInput' as const,
            address: { byte: 2 * i, bit: null },
            tagName: '',
            comment: '',
            signal: '4–20 mA',
            terminals: [String(2 * i + 1), String(2 * i + 2)],
          })),
        },
        {
          designation: { functionCodes: [], locationCodes: [], productCode: 'A2' },
          rack: 1,
          slot: 2,
          channels: risky.map((value, i) => ({
            name: value.length > 16 ? String(i) : value,
            signalType: 'digitalOutput' as const,
            address: { byte: Math.floor(i / 8), bit: i % 8 },
            tagName: value,
            comment: value,
            signal: i % 2 === 0 ? '5 A' : '24 V DC',
            terminals: i % 3 === 0 ? [`${i}+`, `${i}-`] : i % 3 === 1 ? [`0${i}`] : [`${i}.1`],
          })),
        },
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
