import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DxfImportLimits, TabularImportLimits } from '@ecad/core/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { createLogger, createMemorySink } from '../logging/logger';
import { createFileExchange, nodeFileExchangeSystem } from './fileExchange';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'x' });
let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecad-xchg-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function setup(open: string | null = null, save?: string | null) {
  const pickSave = (name: string) => Promise.resolve(save === undefined ? join(dir, name) : save);
  const pickOpen = () => Promise.resolve(open);
  return createFileExchange({
    dialogs: {
      pickXlsxPath: pickSave,
      pickLabelsExportPath: pickSave,
      pickDxfImportPath: pickOpen,
      pickLabelsImportPath: pickOpen,
    },
    io: createInlineIoClient(),
    logger,
  });
}

const entry = {
  kind: 'device',
  id: '00000000-0000-4000-8000-000000000001',
  designation: '-K1',
  info: '',
  text: 'Pumpe',
} as const;

describe('Excel, Beschriftungen, DXF', () => {
  it('schreibt ein Berichtsblatt', async () => {
    const result = await setup().exportXlsx({
      sheet: { name: 'S', columns: [{ header: 'A', width: 10 }], rows: [] },
      suggestedName: 'Bericht',
    });
    expect(result).toEqual({ ok: true, value: null });
    expect(readFileSync(join(dir, 'Bericht.xlsx')).subarray(0, 2).toString()).toBe('PK');
  });

  it('Beschriftungen schreiben und wieder lesen', async () => {
    await setup().exportLabels({
      model: { entries: [entry] },
      language: 'de',
      suggestedName: 'B',
    });
    expect(await setup(join(dir, 'B.xlsx')).importLabels()).toMatchObject({
      ok: true,
      value: { fileName: 'B.xlsx', outcome: { ok: true, entries: [{ text: 'Pumpe' }] } },
    });
  });

  it('Abbruch schreibt nichts', async () => {
    const result = await setup(null, null).exportLabels({
      model: { entries: [] },
      language: 'en',
      suggestedName: 'B',
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(readdirSync(dir)).toEqual([]);
    expect(await setup().importDxf()).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  });

  it('liest DXF und meldet Unlesbares, Fehlendes und zu Großes', async () => {
    const path = join(dir, 'a.dxf');
    writeFileSync(
      path,
      '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n5\n21\n5\n0\nENDSEC\n0\nEOF\n',
    );
    expect(await setup(path).importDxf()).toMatchObject({
      ok: true,
      value: { fileName: 'a.dxf', drawing: { entities: [{ kind: 'line' }] } },
    });
    writeFileSync(path, 'AutoCAD Binary DXF\r\n');
    expect(await setup(path).importDxf()).toMatchObject({
      ok: false,
      error: { params: { reason: 'dxfBinary' } },
    });
    expect(await setup(join(dir, 'fehlt.dxf')).importDxf()).toMatchObject({
      ok: false,
      error: { code: 'FILE_ACCESS_DENIED' },
    });
  });

  it('prüft die Dateigröße vor dem Lesen', async () => {
    const huge = (limit: number) =>
      createFileExchange({
        dialogs: {
          pickXlsxPath: () => Promise.resolve(null),
          pickLabelsExportPath: () => Promise.resolve(null),
          pickDxfImportPath: () => Promise.resolve('x.dxf'),
          pickLabelsImportPath: () => Promise.resolve('x.xlsx'),
        },
        io: createInlineIoClient(),
        fs: {
          ...nodeFileExchangeSystem,
          fileSize: () => Promise.resolve(limit + 1),
          readBytes: () => Promise.reject(new Error('must not read')),
        },
        logger,
      });
    expect(await huge(DxfImportLimits.maxFileBytes).importDxf()).toMatchObject({
      ok: false,
      error: { params: { reason: 'dxfTooLarge' } },
    });
    expect(await huge(TabularImportLimits.maxFileBytes).importLabels()).toMatchObject({
      ok: true,
      value: { outcome: { ok: false, problems: [{ code: 'fileTooLarge' }] } },
    });
  });
});
