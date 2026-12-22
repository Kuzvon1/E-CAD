import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  buildPlcExchangeInfo,
  computeConnectivity,
  computePlcAssignments,
  createDocumentState,
  exportPlcExchange,
} from '@ecad/core';
import { PlcExchangeLimits, type PlcExchangeModel } from '@ecad/core/contracts';
import { buildGoldenPlcDocument } from '@ecad/core/test-support';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validatePlcExport } from '../ipc/plcValidators';
import { createLogger, createMemorySink } from '../logging/logger';
import { createPlcFiles, nodePlcFileSystem, type PlcFileSystem } from './plcFiles';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';

const model = JSON.parse(
  readFileSync(
    resolve(
      import.meta.dirname,
      '../../../../../packages/core/test/fixtures/m7/foerderband.plc-exchange.expected.json',
    ),
    'utf8',
  ),
) as PlcExchangeModel;

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecad-plcfiles-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function setup(
  options: {
    readonly save?: readonly (string | null)[];
    readonly open?: string | null;
    readonly fs?: PlcFileSystem;
  } = {},
) {
  const save = [...(options.save ?? [])];
  const pickPlcExportPath = vi.fn(() => Promise.resolve(save.shift() ?? null));
  const files = createPlcFiles({
    io: createInlineIoClient(),
    dialogs: {
      pickPlcExportPath,
      pickPlcImportPath: () => Promise.resolve(options.open ?? null),
    },
    appVersion: '1.2.3',
    now: () => '2026-01-02T03:04:05Z',
    ...(options.fs === undefined ? {} : { fs: options.fs }),
    logger: createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'plc' }),
  });
  return { files, pickPlcExportPath };
}

const amlRequest = { format: 'aml', model, suggestedName: 'SPS_Test' } as const;
const csvRequest = {
  format: 'csv',
  model,
  suggestedName: 'SPS_Test',
  dialect: 'excelDe',
  language: 'de',
  addressStyle: 'german',
  info: {},
} as const;

describe('Export', () => {
  it('schreibt AML mit Dateiname, Version und Schreibzeitpunkt aus Main', async () => {
    const path = join(dir, 'a.aml');
    const { files, pickPlcExportPath } = setup({ save: [path] });
    expect((await files.exportFile(amlRequest)).ok).toBe(true);
    expect(pickPlcExportPath).toHaveBeenCalledWith('SPS_Test.aml', 'aml');
    const text = readFileSync(path, 'utf8');
    expect(text).toContain('FileName="a.aml"');
    expect(text).toContain('2026-01-02T03:04:05Z');
    expect(text).toContain('1.2.3');
    expect(readdirSync(dir)).toEqual(['a.aml']);
  });

  it('CSV: ergänzt die Endung', async () => {
    const { files } = setup({ save: [join(dir, 'b')] });
    expect((await files.exportFile(csvRequest)).ok).toBe(true);
    expect(existsSync(join(dir, 'b.csv'))).toBe(true);
  });

  it('fragt vor dem Überschreiben mit dem vollen Namen erneut', async () => {
    writeFileSync(join(dir, 'c.csv'), 'alt');
    const { files, pickPlcExportPath } = setup({ save: [join(dir, 'c'), null] });
    const r = await files.exportFile(csvRequest);
    expect(!r.ok && r.error.code).toBe('CANCELLED');
    expect(pickPlcExportPath).toHaveBeenLastCalledWith(join(dir, 'c.csv'), 'csv');
    expect(readFileSync(join(dir, 'c.csv'), 'utf8')).toBe('alt');
  });

  it('Abbruch und Schreibfehler', async () => {
    const cancelled = await setup({ save: [null] }).files.exportFile(amlRequest);
    expect(!cancelled.ok && cancelled.error.code).toBe('CANCELLED');
    const failed = await setup({ save: [join(dir, 'fehlt', 'a.aml')] }).files.exportFile(
      amlRequest,
    );
    expect(!failed.ok && failed.error.code).toBe('SAVE_FAILED');
  });
});

describe('mit echtem core', () => {
  it('Anfrage der Fixture passiert den Validator; CSV nennt Betriebsmittel und Pfad', async () => {
    const state = createDocumentState(buildGoldenPlcDocument());
    if (!state.ok) throw new Error('state');
    const exported = exportPlcExchange(state.value);
    if (!exported.ok) throw new Error(exported.error.detail);
    const assignments = computePlcAssignments(state.value, computeConnectivity(state.value));
    const request = validatePlcExport({
      ...csvRequest,
      model: exported.value,
      info: buildPlcExchangeInfo(state.value, assignments),
    });
    if (!request.ok) throw new Error(request.error.detail);
    const path = join(dir, 'g.csv');
    expect((await setup({ save: [path] }).files.exportFile(request.value)).ok).toBe(true);
    const csv = readFileSync(path, 'utf8');
    expect(csv).toContain('+M1-B1');
    expect(csv).toContain('/3.1');
    const r = await setup({ open: path }).files.importFile();
    expect(r.ok && r.value.outcome.ok).toBe(true);
  });
});

describe('Import', () => {
  it('liest AML und CSV zurück und nennt nur den Dateinamen', async () => {
    for (const request of [amlRequest, csvRequest]) {
      const path = join(dir, `r.${request.format}`);
      await setup({ save: [path] }).files.exportFile(request);
      const r = await setup({ open: path }).files.importFile();
      if (!r.ok) throw new Error(r.error.code);
      expect(r.value.fileName).toBe(`r.${request.format}`);
      expect(r.value.format).toBe(request.format);
      expect(r.value.outcome.ok).toBe(true);
    }
  });

  it('unbekannte Endung: XML am Inhalt erkannt', async () => {
    const path = join(dir, 'x.dat');
    writeFileSync(path, '\uFEFF <?xml version="1.0"?><a/>');
    const r = await setup({ open: path }).files.importFile();
    expect(r.ok && r.value.format).toBe('aml');
    expect(r.ok && r.value.outcome.ok).toBe(false);
  });

  it('Abbruch und nicht lesbare Datei', async () => {
    const cancelled = await setup().files.importFile();
    expect(!cancelled.ok && cancelled.error.code).toBe('CANCELLED');
    const missing = await setup({ open: join(dir, 'fehlt.csv') }).files.importFile();
    expect(!missing.ok && missing.error.code).toBe('FILE_ACCESS_DENIED');
  });

  it('zu große Datei: vor dem Lesen und nach dem Lesen', async () => {
    const readBytes = vi.fn(() =>
      Promise.resolve(new Uint8Array(PlcExchangeLimits.maxFileBytes + 1)),
    );
    for (const size of [PlcExchangeLimits.maxFileBytes + 1, 10]) {
      readBytes.mockClear();
      const fs = { ...nodePlcFileSystem, fileSize: () => Promise.resolve(size), readBytes };
      const r = await setup({ open: join(dir, 'g.csv'), fs }).files.importFile();
      const outcome = r.ok ? r.value.outcome : null;
      expect(outcome?.ok === false && outcome.problems[0]?.code).toBe('fileTooLarge');
      expect(readBytes).toHaveBeenCalledTimes(size === 10 ? 1 : 0);
    }
  });
});

describe('AutomationML nach AR APC', () => {
  const request = {
    format: 'arApc',
    suggestedName: 'SPS_Test',
    model: {
      projectName: 'Förderband',
      devices: [{ name: 'SPS1', controller: null, modules: [] }],
      subnets: [],
    },
  } as const;

  it('schreibt .aml (CAEX 2.15) und liest es mit erkanntem Profil zurück', async () => {
    const { files, pickPlcExportPath } = setup({ save: [join(dir, 'p'), join(dir, 'p.aml')] });
    expect((await files.exportFile(request)).ok).toBe(true);
    expect(pickPlcExportPath).toHaveBeenCalledWith('SPS_Test.aml', 'aml');
    expect(readdirSync(dir)).toEqual(['p.aml']);
    const text = readFileSync(join(dir, 'p.aml'), 'utf8');
    expect(text).toContain('SchemaVersion="2.15"');
    expect(text).toContain('FileName="p.aml"');
    const r = await setup({ open: join(dir, 'p.aml') }).files.importFile();
    if (!r.ok || r.value.format !== 'aml' || !r.value.outcome.ok) throw new Error('import');
    expect(r.value.outcome.value.profile).toBe('arApc');
  });

  it('Fehler des Schreibers: nichts wird geschrieben', async () => {
    const r = await setup({ save: [join(dir, 'x.aml')] }).files.exportFile({
      ...request,
      model: { ...request.model, projectName: 'a\u0001' },
    });
    expect(!r.ok && r.error.params?.['reason']).toBe('invalidXmlChar');
    expect(readdirSync(dir)).toEqual([]);
  });
});
