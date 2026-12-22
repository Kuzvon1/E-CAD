import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { Logger, PageDisplayList } from '@ecad/core/contracts';
import { serializeCsv } from '@ecad/io';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createBundledFontLoader,
  createReportFiles,
  reportDeflate,
  toReportFileName,
  writeBytesAtomic,
} from './reportFiles';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';

const logs: { level: string; message: string }[] = [];
const logger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: (message) => void logs.push({ level: 'warn', message }),
  error: (message) => void logs.push({ level: 'error', message }),
  child: () => logger,
};

const fontPath = join(import.meta.dirname, '../../renderer/assets/fonts/NotoSans-Regular.ttf');
const font = new Uint8Array(readFileSync(fontPath));

const page: PageDisplayList = {
  pageId: 'report:terminalPlan:1',
  sheetWidth: 42000,
  sheetHeight: 29700,
  items: [
    {
      source: { type: 'report' },
      layerId: null,
      bounds: { minX: 1000, minY: 1000, maxX: 9000, maxY: 2000 },
      commands: [
        {
          op: 'line',
          x1: 1000,
          y1: 1000,
          x2: 9000,
          y2: 1000,
          stroke: { color: '#000000', width: 18, lineType: 'solid' },
        },
        {
          op: 'text',
          x: 1000,
          y: 2000,
          text: 'Klemmenplan',
          height: 350,
          rotation: 0,
          hAlign: 'left',
          vAlign: 'baseline',
          scaleX: 1,
          color: '#000000',
          font: 'standard',
        },
      ],
    },
  ],
};

const dirs: string[] = [];
afterEach(() => {
  logs.length = 0;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(options: { path?: string | null; failWrite?: boolean; noFont?: boolean } = {}) {
  const writes: { path: string; bytes: Uint8Array }[] = [];
  const suggested: string[] = [];
  const pick = (name: string) => {
    suggested.push(name);
    return Promise.resolve(options.path === undefined ? 'C:/out/bericht' : options.path);
  };
  const files = createReportFiles({
    io: createInlineIoClient(),
    dialogs: { pickReportPdfPath: pick, pickReportCsvPath: pick },
    loadFont: () =>
      options.noFont === true ? Promise.reject(new Error('ENOENT')) : Promise.resolve(font),
    fs: {
      writeBytes: (path, bytes) => {
        if (options.failWrite === true) return Promise.reject(new Error('disk full'));
        writes.push({ path, bytes });
        return Promise.resolve();
      },
    },
    now: () => null,
    logger,
  });
  return { files, writes, suggested };
}

const latin1 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');

describe('reportFiles', () => {
  it('PDF: schreibt PDF 1.7 mit eingebetteter Schrift, Lesezeichen und komprimierten Strömen', async () => {
    const { files, writes, suggested } = setup();
    const result = await files.exportPdf({
      pages: [page, { ...page, pageId: 'report:terminalPlan:2' }],
      title: 'Klemmenplan',
      bookmarks: [{ title: '=A1+S1-X1', pageIndex: 0 }],
      suggestedName: 'Klemmenplan_Förderband',
    });
    expect(result).toEqual({ ok: true, value: null });
    expect(suggested).toEqual(['Klemmenplan_Förderband.pdf']);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.path).toBe('C:/out/bericht.pdf');
    const text = latin1(writes[0]?.bytes ?? new Uint8Array());
    expect(text.startsWith('%PDF-1.7')).toBe(true);
    expect(text).toContain('/FontFile2');
    expect(text).toContain('/Outlines');
    expect(text.match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
    expect(text).toContain('/FlateDecode');
    // Ströme lassen sich entpacken (Kompression über zlib.deflateSync, Stufe fest)
    const start = text.indexOf('stream\n') + 'stream\n'.length;
    const end = text.indexOf('endstream', start);
    const raw = writes[0]?.bytes.slice(start, end) ?? new Uint8Array();
    expect(() => inflateSync(raw)).not.toThrow();
  });

  it('PDF: fehlende Schrift → INTERNAL mit Log, kein Dialog', async () => {
    const { files, writes, suggested } = setup({ noFont: true });
    const result = await files.exportPdf({
      pages: [page],
      title: 'x',
      bookmarks: [],
      suggestedName: 'x',
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(suggested).toEqual([]);
    expect(writes).toEqual([]);
    expect(logs).toContainEqual({ level: 'error', message: 'report font missing' });
  });

  it('CSV: serialisiert selbst (io), bytegleich zu serializeCsv, Endung .csv', async () => {
    const table = {
      header: ['Klemmenleiste', 'Klemme'],
      rows: [
        ['=A1+S1-X1', '1'],
        ['=A1+S1-X1', 'PE'],
      ],
    };
    const { files, writes, suggested } = setup({ path: 'C:/out/plan.CSV' });
    expect(
      await files.exportCsv({ table, dialect: 'excelDe', suggestedName: 'Klemmenplan' }),
    ).toEqual({ ok: true, value: null });
    expect(suggested).toEqual(['Klemmenplan.csv']);
    expect(writes[0]?.path).toBe('C:/out/plan.CSV');
    const expected = serializeCsv(table, 'excelDe');
    if (!expected.ok) throw new Error('serializeCsv');
    expect(writes[0]?.bytes).toEqual(expected.value);
  });

  it('Abbruch im Dialog, Schreibfehler, ungültige Tabelle', async () => {
    const table = { header: ['a'], rows: [['1']] };
    const cancelled = await setup({ path: null }).files.exportCsv({
      table,
      dialect: 'rfc4180',
      suggestedName: 'x',
    });
    expect(cancelled).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    const failed = await setup({ failWrite: true }).files.exportCsv({
      table,
      dialect: 'rfc4180',
      suggestedName: 'x',
    });
    expect(failed).toMatchObject({
      ok: false,
      error: { code: 'SAVE_FAILED', params: { reason: 'reportWrite' } },
    });
    const bad = setup();
    const invalid = await bad.files.exportCsv({
      table: { header: ['a', 'b'], rows: [['1']] },
      dialect: 'rfc4180',
      suggestedName: 'x',
    });
    expect(invalid).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(bad.suggested).toEqual([]);
  });

  it('Dateiname, Kompression und atomares Schreiben', async () => {
    expect(toReportFileName('  ', 'pdf')).toBe('report.pdf');
    expect(toReportFileName('Kabelplan_A', 'csv')).toBe('Kabelplan_A.csv');
    const data = new TextEncoder().encode('abc'.repeat(100));
    expect(new Uint8Array(inflateSync(reportDeflate(data)))).toEqual(data);
    const dir = mkdtempSync(join(tmpdir(), 'ecad-report-'));
    dirs.push(dir);
    const target = join(dir, 'a.csv');
    writeFileSync(target, 'alt');
    await writeBytesAtomic(target, data);
    expect(new Uint8Array(readFileSync(target))).toEqual(data);
    expect(readdirSync(dir)).toEqual(['a.csv']);
  });

  it('Schriftlader liest neben dem Main-Bundle und meldet fehlende Dateien', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-font-'));
    dirs.push(dir);
    await expect(createBundledFontLoader(dir)()).rejects.toThrow();
    const fontsDir = join(dir, 'fonts');
    (await import('node:fs')).mkdirSync(fontsDir);
    writeFileSync(join(fontsDir, 'NotoSans-Regular.ttf'), font);
    expect(await createBundledFontLoader(dir)()).toEqual(font);
  });
});
