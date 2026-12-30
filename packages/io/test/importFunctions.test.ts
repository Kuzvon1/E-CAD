/** M14 T3: Spalte „Funktionen“ in CSV und XLSX (ADR 0088), Abnahme 3, 5 und 6; Gesamtabnahme B4. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ArticleFunctionBudget,
  ArticleImportRowErrorReasons,
  FunctionNotationErrorReasons,
  parseFunctionNotation,
  type ArticleImportPreview,
  type EcadResult,
  type TabularCell,
  type TabularSheet,
  type TabularWorkbook,
} from '@ecad/core';
import {
  mapArticleRows,
  parseCsvFile,
  proposeArticleImportMapping,
  readXlsxFile,
} from '../src/index';
import { buildXlsx, enc, inflateRaw } from './xlsxBuilder';

const value = <T>(r: EcadResult<T>): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};
const sheet = (w: EcadResult<TabularWorkbook>): TabularSheet => {
  const s = value(w).sheets[0];
  if (s === undefined) throw new Error('no sheet');
  return s;
};
const preview = (s: TabularSheet): ArticleImportPreview =>
  value(mapArticleRows(s, proposeArticleImportMapping(s, 'de')));

const quote = (s: string): string => `"${s.replaceAll('"', '""')}"`;
const csv = (rows: readonly (readonly string[])[]): TabularSheet =>
  sheet(
    parseCsvFile(enc(rows.map((r) => r.map(quote).join(';')).join('\r\n')), { sheetName: 'A' }),
  );
const xlsx = (rows: readonly (readonly string[])[]): TabularSheet =>
  sheet(readXlsxFile(buildXlsx([{ name: 'A', rows: rows.map((r) => [...r]) }]), inflateRaw));

const Head = ['Hersteller', 'Bestellnummer', 'Funktionen'];

const Good = [
  'Spule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22; W 11/12/14',
  'NO 53/54; NC 61/62 "Rückmeldung; Tür"',
  'Relaisspule A1/A2\nW 11/12/14 21/22/24',
  '-',
];
/** Grund, Stelle, Zelle und gemeldetes Stück: 8 Fälle, je fünfmal = 40 fehlerhafte Zeilen. */
const Bad: readonly (readonly [string, number, string, string])[] = [
  ['unknownKeyword', 10, 'S 13/14; Schließer 23/24', 'Schließer'],
  ['missingNames', 10, 'S 13/14; Ö', 'Ö'],
  ['wrongNameCount', 3, 'W 11/12', '11/12'],
  ['invalidName', 6, 'S 13/12345678901234567', '12345678901234567'],
  ['duplicateName', 13, 'Haupt 1/2 3/2', '2'],
  ['unclosedText', 9, 'S 13/14 "offen', '"offen'],
  ['textTooLong', 9, `S 13/14 "${'x'.repeat(61)}"`, `"${'x'.repeat(39)}`],
  ['unexpectedText', 9, 'S 13/14;; Ö 21/22', ';'],
];

/** 1 000 Zeilen, jede 25. fehlerhaft. */
const table = (() => {
  const rows: string[][] = [Head];
  const expected: object[] = [];
  for (let i = 1; i <= 1_000; i++) {
    const bad = i % 25 === 0 ? Bad[(i / 25) % Bad.length] : undefined;
    rows.push(['Muster', `F-${String(i)}`, bad?.[2] ?? Good[i % Good.length] ?? '']);
    if (bad !== undefined) {
      expected.push({
        row: i + 1,
        field: 'functions',
        reason: 'invalidFunctions',
        position: bad[1],
        notation: bad[0],
        found: bad[3],
      });
    }
  }
  return { rows, expected };
})();

describe('1 000 Zeilen, 40 fehlerhaft (Abnahme 3)', () => {
  it.each([
    ['CSV', csv],
    ['XLSX', xlsx],
  ])('%s: 960 kommen an, 40 mit Zeile, Stelle und Grund', (_name, read) => {
    const p = preview(read(table.rows));
    expect(p.records).toHaveLength(960);
    expect(p.errorCount).toBe(40);
    expect(p.errors).toEqual(table.expected);
    for (const r of p.records) {
      const source = table.rows[Number(r.orderNumber.slice(2))]?.[2] ?? '';
      const parsed = parseFunctionNotation(source);
      expect(r.functions, source).toEqual(parsed.ok ? parsed.functions : 'Fehler');
    }
  });

  it('Vorschau im Budget (Abnahme 6)', () => {
    const s = csv(table.rows);
    const times = Array.from({ length: 5 }, () => {
      const started = performance.now();
      preview(s);
      return performance.now() - started;
    }).sort((a, b) => a - b);
    expect(times[2]).toBeLessThan(ArticleFunctionBudget.import1000Ms);
  });
});

describe('Meldungstexte', () => {
  it.each(['de', 'en'])('%s: je Grund ein Text, jeder Platzhalter hat einen Wert', (language) => {
    const file = `../../../apps/desktop/src/shared/i18n/locales/${language}.json`;
    const locale = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as {
      articles: { import: { notation: Record<string, string> } };
    };
    const texts = locale.articles.import.notation;
    expect(Object.keys(texts).sort()).toEqual([...FunctionNotationErrorReasons].sort());
    const errors = preview(csv(table.rows)).errors;
    for (const text of Object.values(texts)) {
      const names = [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] ?? '');
      expect(names).toEqual(['position', 'found']);
      for (const e of errors) {
        for (const n of names) expect(e[n as 'position' | 'found'], n).toBeTruthy();
      }
    }
  });
});

describe('Spaltenkopf', () => {
  it.each(['Funktionen', 'Kontakte', 'functions', 'Contacts', 'FUNKTIONEN (Kurzform)'])(
    '%s',
    (head) => {
      const m = proposeArticleImportMapping(csv([['Bestellnummer', head]]), 'de');
      expect(m.columns.functions).toBe(1);
    },
  );
});

describe('Angabe und keine Angabe', () => {
  const cell = (c: TabularCell | null): ArticleImportPreview =>
    preview({
      name: 'A',
      columnCount: 3,
      rows: [
        Head.map((value) => ({ kind: 'text', value })),
        [{ kind: 'text', value: 'Muster' }, { kind: 'text', value: 'F-1' }, c],
      ],
    });

  it('leere Zelle und fehlende Spalte: das Feld fehlt; - ergibt die leere Liste', () => {
    for (const c of [null, { kind: 'text', value: '  ' } as const]) {
      const [record] = cell(c).records;
      expect(record && 'functions' in record).toBe(false);
    }
    const [without] = preview(csv([Head.slice(0, 2), ['Muster', 'F-1']])).records;
    expect(without && 'functions' in without).toBe(false);
    expect(cell({ kind: 'text', value: '-' }).records[0]?.functions).toEqual([]);
  });

  it('Stelle zählt führende Leerzeichen der Zelle mit', () => {
    expect(cell({ kind: 'text', value: '   S 13' }).errors).toEqual([
      {
        row: 2,
        field: 'functions',
        reason: 'invalidFunctions',
        position: 6,
        notation: 'wrongNameCount',
        found: '13',
      },
    ]);
  });

  it('Zahl und Fehlerwert der Tabelle werden gemeldet, nicht übergangen', () => {
    expect(cell({ kind: 'number', value: '13' }).errors).toEqual([
      {
        row: 2,
        field: 'functions',
        reason: 'invalidFunctions',
        position: 1,
        notation: 'unknownKeyword',
        found: '13',
      },
    ]);
    expect(cell({ kind: 'error', value: '#NAME?' }).errors).toEqual([
      { row: 2, field: 'functions', reason: 'invalidFunctions' },
    ]);
  });

  it('andere Spaltenfehler tragen weder Stelle noch Grund noch Stück', () => {
    const p = preview(
      csv([
        [...Head, 'Einheit'],
        ['Muster', 'F-1', 'S 13/14', 'kg'],
      ]),
    );
    expect(p.errors).toEqual([{ row: 2, field: 'unit', reason: 'invalidUnit' }]);
    expect(ArticleImportRowErrorReasons).toContain('invalidFunctions');
    expect(FunctionNotationErrorReasons).not.toContain('invalidUnit');
  });
});

describe('Feindliche Zellen (Abnahme 5)', () => {
  it('Zeilen mit übergroßen Zellen und Trennern scheitern einzeln und schnell', () => {
    const evil = [
      'S'.repeat(9_000),
      'S 13/14;'.repeat(1_000),
      ';'.repeat(1_000),
      `S ${'/'.repeat(3_000)}`,
      '__proto__ 1/2',
    ];
    const rows = Array.from({ length: 1_000 }, (_, i) => [
      'Muster',
      `F-${String(i)}`,
      evil[i % evil.length] ?? '',
    ]);
    const s = csv([Head, ...rows, ['Muster', 'gut', 'S 13/14']]);
    const started = performance.now();
    const p = preview(s);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(p.errorCount).toBe(1_000);
    expect(p.errors.slice(0, 5).map((e) => [e.notation, e.position])).toEqual([
      ['tooMany', 4_001],
      ['tooMany', 4_001],
      ['unexpectedText', 1],
      ['invalidName', 3],
      ['unknownKeyword', 1],
    ]);
    expect(p.records.map((r) => r.orderNumber)).toEqual(['gut']);
  });
});
