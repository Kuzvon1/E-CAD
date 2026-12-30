import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { parseFunctionNotation } from '@ecad/core';
import {
  ArticleIpcLimits,
  TabularImportLimits,
  type ArticleImportMapping,
} from '@ecad/core/contracts';
import { createArticleLibraryStore } from '@ecad/db';
import { proposeArticleImportMapping } from '@ecad/io';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildXlsxFile } from '../../../test/xlsxFile';
import { createLogger, createMemorySink } from '../logging/logger';
import {
  boundedInflateRaw,
  createArticleImport,
  type ArticleImportFileSystem,
} from './articleImport';
import { createArticleLibraryService } from './articleLibraryService';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';

const logger = () => createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 't' });
const dirs: string[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(files: Record<string, Uint8Array>, picked: string | null) {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-imp-'));
  dirs.push(dir);
  const library = createArticleLibraryService({
    store: createArticleLibraryStore({ logger: logger(), now: () => new Date(0) }),
    defaultPath: join(dir, 'articles.ecadparts'),
    getConfiguredPath: () => null,
    setConfiguredPath: () => undefined,
    dialogs: {
      pickArticleLibraryOpenPath: () => Promise.resolve(null),
      pickArticleLibraryCreatePath: () => Promise.resolve(null),
    },
    logger: logger(),
  });
  closers.push(() => {
    library.close();
  });
  const fs: ArticleImportFileSystem = {
    fileSize: (p) => Promise.resolve(files[p]?.length ?? 0),
    readBytes: (p) => Promise.resolve(files[p] ?? new Uint8Array()),
  };
  let n = 0;
  let clock = 0;
  const imp = createArticleImport({
    io: createInlineIoClient(),
    library,
    dialogs: { pickArticleImportPath: () => Promise.resolve(picked) },
    fs,
    language: () => 'de',
    logger: logger(),
    now: () => clock,
    newToken: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    setTimer: () => 0,
    clearTimer: () => undefined,
  });
  return { library, imp, advance: (ms: number) => void (clock += ms) };
}

const header = ['Hersteller', 'Bestellnummer', 'Typ', 'Bezeichnung', 'Preis'];
const rows = [
  header,
  ['Beispiel AG', 'A-100', 'Typ A', 'Schütz 24 V', '12,50'],
  ['Beispiel AG', 'A-101', 'Typ B', 'Schütz 230 V', '14,00'],
  ['Beispiel AG', '', 'Typ C', 'ohne Nummer', '1,00'],
];
const csv = (lines: string[][]): Uint8Array =>
  new Uint8Array(Buffer.from(lines.map((l) => l.join(';')).join('\r\n'), 'utf8'));

describe('createArticleImport', () => {
  it('CSV: öffnet, schlägt Zuordnung vor, zeigt Fehler, importiert in den Stamm', async () => {
    const { imp, library } = setup({ '/x/liste.csv': csv(rows) }, '/x/liste.csv');
    const opened = await imp.open();
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.fileName).toBe('liste.csv');
    expect(JSON.stringify(opened.value)).not.toContain('/x/');
    expect(opened.value.sheets[0]?.rowCount).toBe(4);
    const mapping = opened.value.proposedMapping;
    expect(mapping.columns.orderNumber).toBe(1);

    const preview = await imp.preview({ token: opened.value.token, mapping });
    if (!preview.ok) throw new Error('preview failed');
    expect(preview.value.validCount).toBe(2);
    expect(preview.value.errorCount).toBe(1);
    expect(preview.value.errors[0]).toMatchObject({ row: 4, reason: 'missingOrderNumber' });
    expect(preview.value.existingCount).toBe(0);

    const applied = await imp.apply({ token: opened.value.token, mapping });
    expect(applied).toEqual({
      ok: true,
      value: { added: 2, updated: 0, unchanged: 0, skipped: 0 },
    });
    const found = library.search({ text: 'Schütz', offset: 0, limit: 10 });
    expect(found.ok && found.value.total).toBe(2);
    // Token ist danach verbraucht.
    expect(await imp.apply({ token: opened.value.token, mapping })).toMatchObject({
      ok: false,
      error: { params: { reason: 'importExpired' } },
    });
  });

  it('XLSX mit mehreren Blättern; Vorschau zählt vorhandene Schlüssel', async () => {
    const xlsx = buildXlsxFile([
      { name: 'Leer', rows: [] },
      { name: 'Artikel', rows },
    ]);
    const { imp, library } = setup({ '/x/a.xlsx': xlsx }, '/x/a.xlsx');
    const opened = await imp.open();
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.format).toBe('xlsx');
    expect(opened.value.sheets.map((s) => s.name)).toEqual(['Leer', 'Artikel']);
    const sheet = opened.value.sheets[1];
    if (sheet === undefined) throw new Error('sheet missing');
    const mapping: ArticleImportMapping = {
      ...proposeArticleImportMapping(
        { name: sheet.name, rows: sheet.rows, columnCount: sheet.columnCount },
        'de',
      ),
      sheetIndex: 1,
    };
    library.upsert(
      [
        {
          manufacturer: 'Beispiel AG',
          orderNumber: 'A-100',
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
        },
      ],
      'addNew',
    );
    const preview = await imp.preview({ token: opened.value.token, mapping });
    expect(preview).toMatchObject({ ok: true, value: { validCount: 2, existingCount: 1 } });
    const applied = await imp.apply({
      token: opened.value.token,
      mapping: { ...mapping, mode: 'addNew' },
    });
    expect(applied).toMatchObject({ ok: true, value: { added: 1, skipped: 1 } });
  });

  it('Windows-1252-CSV wird erkannt (Umlaute bleiben erhalten)', async () => {
    const bytes = new Uint8Array(
      Buffer.from('Hersteller;Bestellnummer;Bezeichnung\r\nM;1;Sch\xfctz', 'latin1'),
    );
    const { imp, library } = setup({ '/x/w.csv': bytes }, '/x/w.csv');
    const opened = await imp.open();
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.warnings.map((w) => w.code)).toContain('decodedAsWindows1252');
    await imp.apply({ token: opened.value.token, mapping: opened.value.proposedMapping });
    const found = library.search({ text: 'Schütz', offset: 0, limit: 5 });
    expect(found.ok && found.value.total).toBe(1);
  });

  it('Abbruch, unbekannte Endung, .xls und zu große Datei werden verständlich abgelehnt', async () => {
    expect(await setup({}, null).imp.open()).toMatchObject({
      ok: false,
      error: { code: 'CANCELLED' },
    });
    expect(await setup({ '/x/a.pdf': csv(rows) }, '/x/a.pdf').imp.open()).toMatchObject({
      ok: false,
      error: { params: { reason: 'importFormat' } },
    });
    expect(await setup({ '/x/a.xls': csv(rows) }, '/x/a.xls').imp.open()).toMatchObject({
      ok: false,
      error: { params: { reason: 'importFormatXls' } },
    });
    const big = new Uint8Array(TabularImportLimits.maxFileBytes + 1);
    expect(await setup({ '/x/b.csv': big }, '/x/b.csv').imp.open()).toMatchObject({
      ok: false,
      error: { params: { reason: 'importTooLarge' } },
    });
  });

  it('N15: nennt den Grund des Tabellenlesers, sonst bleibt es bei „nicht lesbar“', async () => {
    const wide = 'a;'.repeat(21) + '\n';
    const cases: [Uint8Array, object][] = [
      [
        new Uint8Array(Buffer.from(wide.repeat(TabularImportLimits.maxCells / 20))),
        { reason: 'importTooManyCells', limit: TabularImportLimits.maxCells },
      ],
      [
        new Uint8Array(Buffer.from('a\n'.repeat(TabularImportLimits.maxRows + 1))),
        { reason: 'importTooManyRows', limit: TabularImportLimits.maxRows },
      ],
      [
        new Uint8Array(Buffer.from('a;'.repeat(TabularImportLimits.maxColumns + 1))),
        { reason: 'importTooManyColumns', limit: TabularImportLimits.maxColumns },
      ],
      [new Uint8Array(Buffer.from('a;"b')), { reason: 'importUnterminatedQuote', row: 1 }],
      [new Uint8Array([0xff, 0xfe, 0x61, 0]), { reason: 'importUtf16' }],
      [new Uint8Array([0x61, 0]), { reason: 'importUnreadable' }],
    ];
    for (const [bytes, params] of cases) {
      const { imp } = setup({ '/x/a.csv': bytes }, '/x/a.csv');
      expect(await imp.open()).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED', params },
      });
    }
  });

  it('Datei, die nach `stat` wächst, wird nach dem Lesen abgelehnt', async () => {
    const big = new Uint8Array(TabularImportLimits.maxFileBytes + 1);
    const dir = mkdtempSync(join(tmpdir(), 'ecad-imp-'));
    dirs.push(dir);
    const imp = createArticleImport({
      io: createInlineIoClient(),
      library: { getByKeys: vi.fn(), upsert: vi.fn() },
      dialogs: { pickArticleImportPath: () => Promise.resolve('/x/g.csv') },
      fs: { fileSize: () => Promise.resolve(10), readBytes: () => Promise.resolve(big) },
      language: () => 'de',
      logger: logger(),
    });
    expect(await imp.open()).toMatchObject({
      ok: false,
      error: { params: { reason: 'importTooLarge' } },
    });
  });

  it('XLSX-Zip-Bombe: boundedInflateRaw wirft über der Grenze, Import meldet VALIDATION_FAILED', async () => {
    const raw = new Uint8Array(Buffer.alloc(100_000, 0));
    const packed = new Uint8Array(deflateRawSync(raw));
    expect(() => boundedInflateRaw(packed, 1_000)).toThrow();
    expect(boundedInflateRaw(packed, 200_000)).toHaveLength(100_000);
    const { imp } = setup({ '/x/c.xlsx': new Uint8Array([1, 2, 3, 4]) }, '/x/c.xlsx');
    expect(await imp.open()).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });

  it('höchstens ein offener Import; Token läuft nach 10 Minuten ab', async () => {
    const { imp, advance } = setup({ '/x/liste.csv': csv(rows) }, '/x/liste.csv');
    const a = await imp.open();
    const b = await imp.open();
    if (!a.ok || !b.ok) throw new Error('open failed');
    expect(
      await imp.preview({ token: a.value.token, mapping: a.value.proposedMapping }),
    ).toMatchObject({ ok: false, error: { params: { reason: 'importExpired' } } });
    expect(
      await imp.preview({ token: b.value.token, mapping: b.value.proposedMapping }),
    ).toMatchObject({ ok: true });
    advance(ArticleIpcLimits.importTokenTtlMs + 1);
    expect(
      await imp.preview({ token: b.value.token, mapping: b.value.proposedMapping }),
    ).toMatchObject({ ok: false, error: { params: { reason: 'importExpired' } } });
  });

  it('discard verwirft den Import; falsches Blatt wird abgelehnt', async () => {
    const { imp } = setup({ '/x/liste.csv': csv(rows) }, '/x/liste.csv');
    const a = await imp.open();
    if (!a.ok) throw new Error('open failed');
    expect(
      await imp.preview({
        token: a.value.token,
        mapping: { ...a.value.proposedMapping, sheetIndex: 3 },
      }),
    ).toMatchObject({ ok: false });
    expect(imp.discard(a.value.token)).toEqual({ ok: true, value: null });
    expect(
      await imp.preview({ token: a.value.token, mapping: a.value.proposedMapping }),
    ).toMatchObject({ ok: false });
  });

  describe('Funktionen des Stamms (ADR 0088)', () => {
    const notation = (text: string) => {
      const r = parseFunctionNotation(text);
      if (!r.ok) throw new Error(r.error.reason);
      return r.functions ?? undefined;
    };
    /** Stamm mit drei Artikeln, Import der Zeilen, danach die Datensätze K-1 bis K-4. */
    const run = async (lines: string[][], mode: 'addNew' | 'addAndUpdate') => {
      const { imp, library } = setup({ '/x/p.csv': csv(lines) }, '/x/p.csv');
      const base = {
        manufacturer: 'Beispiel AG',
        typeDesignation: '',
        description: 'alt',
        category: '',
        unit: 'piece' as const,
        price: null,
        dimensions: { width: null, height: null, depth: null },
        datasheetUrl: '',
        eclassCode: '',
        eclassVersion: '',
        accessories: [],
        properties: {},
      };
      const stocked = library.upsert(
        [
          { ...base, orderNumber: 'K-1', functions: notation('Spule A1/A2; S 13/14') },
          { ...base, orderNumber: 'K-2', functions: [] },
          { ...base, orderNumber: 'K-3' },
        ],
        'addNew',
      );
      if (!stocked.ok) throw new Error('stock');
      const opened = await imp.open();
      if (!opened.ok) throw new Error('open');
      const applied = await imp.apply({
        token: opened.value.token,
        mapping: { ...opened.value.proposedMapping, mode },
      });
      if (!applied.ok) throw new Error(JSON.stringify(applied.error));
      const found = library.getByKeys(
        ['K-1', 'K-2', 'K-3', 'K-4'].map((orderNumber) => ({
          manufacturer: 'Beispiel AG',
          orderNumber,
        })),
      );
      if (!found.ok) throw new Error('keys');
      return new Map(found.value.map((r) => [r.orderNumber, r]));
    };
    const priceList = (extra: string[] = [], cells: string[] = ['', '', '', '']) => [
      ['Hersteller', 'Bestellnummer', 'Bezeichnung', ...extra],
      ...cells.map((c, i) => [
        'Beispiel AG',
        `K-${String(i + 1)}`,
        'neu',
        ...(extra.length === 0 ? [] : [c]),
      ]),
    ];

    it('Preisliste ohne Spalte: Funktionen bleiben, der Rest wird aktualisiert', async () => {
      const r = await run(priceList(), 'addAndUpdate');
      expect(r.get('K-1')).toMatchObject({
        description: 'neu',
        functions: notation('Spule A1/A2; S 13/14'),
      });
      expect(r.get('K-2')).toMatchObject({ description: 'neu', functions: [] });
      expect(r.get('K-3')?.functions).toBeUndefined();
      expect(r.get('K-4')?.functions).toBeUndefined();
    });

    it('leere Zelle behält, „-“ löscht, eine Angabe ersetzt', async () => {
      const r = await run(
        priceList(['Funktionen'], ['', '"S 53/54"', '"W 11/12/14"', '-']),
        'addAndUpdate',
      );
      expect(r.get('K-1')?.functions).toEqual(notation('Spule A1/A2; S 13/14'));
      expect(r.get('K-2')?.functions).toEqual(notation('S 53/54'));
      expect(r.get('K-3')?.functions).toEqual(notation('W 11/12/14'));
      expect(r.get('K-4')?.functions).toEqual([]);
      const cleared = await run(priceList(['Funktionen'], ['-']), 'addAndUpdate');
      expect(cleared.get('K-1')?.functions).toEqual([]);
    });

    it('nur neue hinzufügen: vorhandene bleiben ganz', async () => {
      const r = await run(priceList(['Funktionen'], ['-', '-', '-', 'S 13/14']), 'addNew');
      expect(r.get('K-1')).toMatchObject({
        description: 'alt',
        functions: notation('Spule A1/A2; S 13/14'),
      });
      expect(r.get('K-4')?.functions).toEqual(notation('S 13/14'));
    });

    it('Wechsler in ungewöhnlicher Reihenfolge: Hinweis in der Vorschau, übernommen wird er trotzdem', async () => {
      const lines = priceList(
        ['Funktionen'],
        ['"W 11/14/12 21/22/24"', '"W COM/NO/NC"', '"W 15/18/16"'],
      );
      const { imp } = setup({ '/x/p.csv': csv(lines) }, '/x/p.csv');
      const opened = await imp.open();
      if (!opened.ok) throw new Error('open');
      const r = await imp.preview({
        token: opened.value.token,
        mapping: opened.value.proposedMapping,
      });
      expect(r).toMatchObject({
        value: {
          errorCount: 0,
          changeoverHints: {
            count: 2,
            items: [
              { orderNumber: 'K-1', found: '11/14/12', expected: '11/12/14' },
              { orderNumber: 'K-3', found: '15/18/16', expected: '15/16/18' },
            ],
          },
        },
      });
    });

    it('W6: Anschlüsse mit fremden Namen werden gezählt und genannt, übernommen trotzdem', async () => {
      const lines = priceList(
        ['Funktionen'],
        ['@proximitySensor(-) BN/BU/BK', 'Netzteil +/-/L/N', '"Spule 1/2; Netzteil +V/-V/L1/N1"'],
      );
      const { imp } = setup({ '/x/p.csv': csv(lines) }, '/x/p.csv');
      const opened = await imp.open();
      if (!opened.ok) throw new Error('open');
      const r = await imp.preview({
        token: opened.value.token,
        mapping: opened.value.proposedMapping,
      });
      expect(r).toMatchObject({
        value: {
          errorCount: 0,
          uncertainHints: {
            count: 2,
            items: [
              { orderNumber: 'K-1', names: 'BN/BU/BK' },
              { orderNumber: 'K-3', names: '+V/-V/L1/N1' },
            ],
          },
        },
      });
    });
  });
});
