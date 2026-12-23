import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  TabularImportLimits,
  TranslatableTextKinds,
  collectTranslationRows,
  createDocumentEditor,
  createDocumentState,
  createTranslationImportCommand,
} from '@ecad/core';
import { buildGoldenCabinetDocument, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { TranslationTable, TranslationTableRow } from '@ecad/core';
import {
  readTranslationFile,
  readXlsxFile,
  writeTranslationCsv,
  writeTranslationXlsx,
} from '../src/index';
import { encodeXstring } from '../src/import/xstring';
import { buildXlsx, enc, inflateRaw } from './xlsxBuilder';

/** M10 T3-4: Lesen(Schreiben(x)) = x und feindliche Dateien. */

const deflate = (data: Uint8Array): Uint8Array => new Uint8Array(deflateRawSync(data));

const Tricky = [
  'Motorschutz',
  'Zeile 1\nZeile 2',
  '=SUMME(A1)',
  '+24 V',
  '-K1 Reserve',
  '@Werk',
  "'=schon geschützt",
  "''+doppelt",
  "'s-Hertogenbosch",
  '0012',
  '1.2',
  'TRUE',
  '  mit Rand  ',
  'Komma, Semikolon; "Anführung"\tTab',
  'a, b, c, d, e, f, g, h, i, j',
  '_x0041_ <&>',
  'Ölkühler 漢字 😀',
];

const row = (n: number, source: string, scope: TranslationTableRow['scope'] = 'all') => ({
  scope,
  source,
  texts: { en: `${source} en`, 'pt-BR': source },
  exported: { en: `${source} en`, 'pt-BR': source },
  usageCount: n,
  row: n + 2,
});

const table: TranslationTable = {
  source: 'de',
  targets: ['en', 'pt-BR'],
  rows: [
    ...Tricky.map((s, i) => row(i, s)),
    ...TranslatableTextKinds.map((k, i) => row(Tricky.length + i, 'Ein', k)),
    {
      scope: 'all',
      source: 'offen',
      texts: {},
      exported: { en: '', 'pt-BR': '' },
      usageCount: 1,
      row: Tricky.length + TranslatableTextKinds.length + 2,
    },
  ],
};

function xlsx(t = table, language: 'de' | 'en' = 'de'): Uint8Array {
  const result = writeTranslationXlsx(t, language, deflate);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

function csv(t = table, language: 'de' | 'en' = 'de'): Uint8Array {
  const result = writeTranslationCsv(t, language);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

function read(bytes: Uint8Array): TranslationTable {
  const outcome = readTranslationFile(bytes, inflateRaw);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.problems));
  return outcome.table;
}

function codes(bytes: Uint8Array): string[] {
  const outcome = readTranslationFile(bytes, inflateRaw);
  if (outcome.ok) throw new Error('expected problems');
  return outcome.problems.map((p) => p.code);
}

const file = (text: string): Uint8Array => enc(text.replaceAll('|', ';'));

describe('Lesen(Schreiben(x))', () => {
  for (const language of ['de', 'en'] as const) {
    it(`CSV und XLSX (${language})`, () => {
      expect(read(csv(table, language))).toEqual(table);
      expect(read(xlsx(table, language))).toEqual(table);
    });
  }

  it('nimmt ohne Stand beim Export den jetzigen', () => {
    const open = { ...table, rows: table.rows.map((r) => ({ ...r, exported: null })) };
    expect(read(xlsx(open))).toEqual(table);
  });

  it('schützt Formeln in der CSV und speichert sie in XLSX als Text', () => {
    const text = new TextDecoder().decode(csv());
    expect(text).toContain(";'=SUMME(A1);");
    expect(text).not.toMatch(/(^|;)"?[=+@]/m);
    const sheet = readXlsxFile(xlsx(), inflateRaw);
    if (!sheet.ok) throw new Error('read');
    const sources = sheet.value.sheets[0]?.rows.map((r) => r[1]);
    expect(sources).toContainEqual({ kind: 'text', value: '=SUMME(A1)' });
    expect(sources).toContainEqual({ kind: 'text', value: '0012' });
  });

  it('verträgt Umsortieren, Zusatzspalten und vertauschte Spalten', () => {
    const sheet = readXlsxFile(xlsx(), inflateRaw);
    if (!sheet.ok) throw new Error('read');
    const [header, ...rows] = sheet.value.sheets[0]?.rows ?? [];
    const order = [6, 3, 1, 0, 5, 2, 4];
    const moved = [header ?? [], ...rows.reverse()].map((cells, r) => [
      r === 0 ? 'Bemerkung' : 'egal',
      ...order.map((c) => {
        const value = cells[c]?.value;
        return value === undefined ? null : encodeXstring(value);
      }),
    ]);
    const result = read(buildXlsx([{ name: 'Tabelle1', rows: moved }]));
    const bare = (t: TranslationTable) =>
      t.rows
        .map(({ row: _row, ...r }) => r)
        .sort((a, b) => (`${a.scope}${a.source}` < `${b.scope}${b.source}` ? -1 : 1));
    expect(bare(result)).toEqual(bare(table));
  });

  it('liest eine von Hand geschriebene Datei ohne Stand beim Export', () => {
    const result = read(file('Scope|Source text|en\n|Motor|motor\n||\nSeite|Antrieb|\n'));
    expect(result).toEqual({
      source: 'de',
      targets: ['en'],
      rows: [
        {
          scope: 'all',
          source: 'Motor',
          texts: { en: 'motor' },
          exported: null,
          usageCount: 0,
          row: 2,
        },
        { scope: 'page', source: 'Antrieb', texts: {}, exported: null, usageCount: 0, row: 4 },
      ],
    });
  });

  it('erkennt Komma als Trennzeichen', () => {
    expect(read(enc('Bereich,Quelltext (de),en\r\nAlle,"a;b;c",x\r\n')).rows[0]?.source).toBe(
      'a;b;c',
    );
  });
});

describe('Problemcodes', () => {
  it('missingColumn, noLanguageColumn', () => {
    expect(codes(file('Quelltext|en\nMotor|motor\n'))).toEqual(['missingColumn']);
    expect(codes(file('Bereich|en\nAlle|motor\n'))).toEqual(['missingColumn']);
    expect(codes(file('Bereich|Quelltext|Vorkommen\nAlle|Motor|1\n'))).toEqual([
      'noLanguageColumn',
    ]);
    expect(codes(file(''))).toContain('missingColumn');
  });

  it('unknownScope, duplicateRow, Übersetzung ohne Quelltext', () => {
    const header = 'Bereich|Quelltext|en\n';
    expect(codes(file(`${header}Unsinn|Motor|motor\n`))).toEqual(['unknownScope']);
    expect(codes(file(`${header}|Motor|a\nAlle|Motor|b\n`))).toEqual(['duplicateRow']);
    expect(codes(file(`${header}Alle||motor\n`))).toEqual(['unreadable']);
  });

  it('errorValue, formulaWithoutValue', () => {
    const sheet = (cell: string) =>
      buildXlsx(
        [
          {
            name: 'x',
            rows: [
              ['Bereich', 'Quelltext', 'en'],
              ['Alle', 'Motor', 'PLATZ'],
            ],
            inline: true,
          },
        ],
        { sheetXmlOverride: (_i, xml) => xml.replace(/<c r="C2".*?<\/c>/, cell) },
      );
    expect(codes(sheet('<c r="C2" t="e"><v>#N/A</v></c>'))).toEqual(['errorValue']);
    expect(codes(sheet('<c r="C2"><f>A1</f></c>'))).toEqual(['formulaWithoutValue']);
  });

  it('unreadable: Müll, abgeschnitten, zu groß, zu lange Zelle, zu viele Sprachen', () => {
    expect(codes(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).toEqual(['unreadable']);
    expect(codes(xlsx().subarray(0, 300))).toEqual(['unreadable']);
    expect(codes(new Uint8Array(TabularImportLimits.maxFileBytes + 1))).toEqual(['unreadable']);
    expect(codes(file(`Bereich|Quelltext|en\nAlle|Motor|${'x'.repeat(10_001)}\n`))).toEqual([
      'unreadable',
    ]);
    const languages = Array.from({ length: 21 }, (_, i) => `a${String.fromCharCode(97 + i)}`);
    expect(codes(file(`Bereich|Quelltext|${languages.join('|')}\n`))).toEqual(['unreadable']);
  });

  it('übernimmt keine Eigenschaften des Objekt-Prototyps als Sprache oder Bereich', () => {
    expect(codes(file('Bereich|Quelltext|en\nconstructor|Motor|x\n'))).toEqual(['unknownScope']);
    expect(read(file('Bereich|Quelltext|en|__proto__\nAlle|__proto__|x|y\n')).targets).toEqual([
      'en',
    ]);
  });
});

describe('Import in ein anderes Projekt (XLSX)', () => {
  const editor = () => {
    const state = createDocumentState(buildGoldenCabinetDocument());
    if (!state.ok) throw new Error('state');
    return createDocumentEditor(state.value, {
      generateId: createSequentialIdGenerator('translation'),
    });
  };

  it('übernimmt die Übersetzung aus der Datei, auch mit Stand beim Export', () => {
    const info = {
      projectId: '00000000-0000-4000-9000-000000000001',
      name: 'Anlage',
      description: '',
      createdAt: '',
      modifiedAt: '',
      createdWithAppVersion: '',
    };
    const rows = collectTranslationRows(editor().getState(), info).map((r) => ({
      scope: r.scope,
      source: r.source,
      texts: { en: `${r.source} en`.slice(0, 60) },
      exported: null,
      usageCount: r.usageCount,
      row: 0,
    }));
    const read1 = read(xlsx({ source: 'de', targets: ['en'], rows }));
    const other = editor();
    const result = other.execute(
      createTranslationImportCommand(read1, { acceptKeys: [], projectInfo: info }),
    );
    expect(result.ok).toBe(true);
    expect(other.getState().translations.size).toBe(rows.length);
    expect(rows.length).toBeGreaterThan(5);
  });
});
