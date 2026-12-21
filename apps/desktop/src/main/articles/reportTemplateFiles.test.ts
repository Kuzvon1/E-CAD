import {
  ReportTemplateFileFormat,
  ReportTemplateFileVersion,
  ReportTemplateLimits,
  type ReportTemplateFile,
} from '@ecad/core/contracts';
import { getBuiltinReportTemplate } from '@ecad/reports';
import { describe, expect, it } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import {
  createReportTemplateFiles,
  toReportTemplateFileName,
  type ReportTemplateFileSystem,
} from './reportTemplateFiles';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 't' });

const file: ReportTemplateFile = {
  format: ReportTemplateFileFormat,
  version: ReportTemplateFileVersion,
  name: 'Meine Liste',
  description: 'x',
  template: getBuiltinReportTemplate('terminalPlan', 'de'),
};

function setup(path: string | null, content?: string, existing: string[] = [], picks?: string[]) {
  const suggestions: string[] = [];
  const written: { path: string; text: string }[] = [];
  const fs: ReportTemplateFileSystem = {
    fileSize: () => Promise.resolve(Buffer.byteLength(content ?? '')),
    readText: () => Promise.resolve(content ?? ''),
    exists: (p) => Promise.resolve(existing.includes(p)),
    writeBytes: (p, bytes) => {
      written.push({ path: p, text: Buffer.from(bytes).toString('utf8') });
      return Promise.resolve();
    },
  };
  const files = createReportTemplateFiles({
    dialogs: {
      pickReportTemplateImportPath: () => Promise.resolve(path),
      pickReportTemplateExportPath: (suggestion) => {
        suggestions.push(suggestion);
        return Promise.resolve(picks === undefined ? path : (picks.shift() ?? null));
      },
    },
    fs,
    logger,
  });
  return { files, written, suggestions };
}

describe('reportTemplateFiles', () => {
  it('Export schreibt *.ecadreport.json, Import liest sie zurück', async () => {
    const out = setup('C:/x/liste');
    expect(await out.files.exportFile(file, 'Meine Liste')).toEqual({ ok: true, value: null });
    expect(out.written[0]?.path).toBe('C:/x/liste.ecadreport.json');
    const back = setup('C:/x/liste.ecadreport.json', out.written[0]?.text);
    expect(await back.files.importFile()).toMatchObject({
      ok: true,
      value: { file, warnings: [] },
    });
    expect(toReportTemplateFileName(' Meine Liste ')).toBe('Meine Liste.ecadreport.json');
    expect(toReportTemplateFileName('')).toBe('template.ecadreport.json');
    const json = setup('C:/x/liste.json');
    await json.files.exportFile(file, 'a');
    expect(json.written[0]?.path).toBe('C:/x/liste.ecadreport.json');
  });
  it('ergänzte Endung trifft vorhandene Datei: Dialog erneut statt stillem Überschreiben', async () => {
    const full = 'C:/x/liste.ecadreport.json';
    const ok = setup(null, undefined, [full], ['C:/x/liste.json', full]);
    expect(await ok.files.exportFile(file, 'a')).toEqual({ ok: true, value: null });
    expect(ok.suggestions).toEqual(['a.ecadreport.json', full]);
    expect(ok.written.map((w) => w.path)).toEqual([full]);
    const cancelled = setup(null, undefined, [full], ['C:/x/liste']);
    expect(await cancelled.files.exportFile(file, 'a')).toMatchObject({
      ok: false,
      error: { code: 'CANCELLED' },
    });
    expect(cancelled.written).toEqual([]);
  });
  it('Abbruch und ungültige Dateien', async () => {
    expect(await setup(null).files.importFile()).toMatchObject({
      ok: false,
      error: { code: 'CANCELLED' },
    });
    expect(await setup(null).files.exportFile(file, 'a')).toMatchObject({
      ok: false,
      error: { code: 'CANCELLED' },
    });
    for (const text of [
      '{kaputt',
      '{}',
      JSON.stringify({ ...file, format: 'x' }),
      JSON.stringify({ ...file, version: 9 }),
    ]) {
      expect(await setup('C:/x/a.json', text).files.importFile()).toMatchObject({
        ok: false,
        error: { code: 'INVALID_TEMPLATE_FILE' },
      });
    }
    const big = 'x'.repeat(ReportTemplateLimits.maxFileBytes + 1);
    expect(await setup('C:/x/a.json', big).files.importFile()).toMatchObject({
      ok: false,
      error: { code: 'INVALID_TEMPLATE_FILE', detail: 'file too large' },
    });
  });
  it('unbekannte Felder werden mit Warnung entfernt (Ladetoleranz)', async () => {
    const text = JSON.stringify({ ...file, extra: 1 });
    const r = await setup('C:/x/a.json', text).files.importFile();
    expect(r).toMatchObject({ ok: true, value: { file } });
    expect(r.ok && r.value.warnings.length).toBeGreaterThan(0);
  });
});
