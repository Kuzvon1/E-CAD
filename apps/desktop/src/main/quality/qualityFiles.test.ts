import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DefaultRuleCheckSettings,
  RuleFileFormat,
  TabularImportLimits,
  type RuleFile,
  type TranslationTable,
} from '@ecad/core/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { createLogger, createMemorySink } from '../logging/logger';
import { createQualityFiles } from './qualityFiles';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'q' });

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecad-quality-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const pick = () => vi.fn<() => Promise<string | null>>(() => Promise.resolve(null));
  const dialogs = {
    pickTranslationExportPath: pick(),
    pickTranslationImportPath: pick(),
    pickRulesExportPath: pick(),
    pickRulesImportPath: pick(),
  };
  const files = createQualityFiles({
    dialogs,
    io: createInlineIoClient(),
    csvDialect: () => 'excelDe',
    logger,
  });
  return { files, dialogs };
}

const table: TranslationTable = {
  source: 'de',
  targets: ['en'],
  rows: [
    {
      scope: 'all',
      source: '=Motor;\nzweite Zeile',
      texts: { en: 'Motor' },
      exported: { en: '' },
      usageCount: 2,
      row: 0,
    },
  ],
};

const rules: RuleFile = {
  format: RuleFileFormat.id,
  formatVersion: RuleFileFormat.version,
  settings: DefaultRuleCheckSettings,
  customRules: [],
};

const rejected = (reason: string) => ({ ok: false, error: { params: { reason } } });

describe('Übersetzungen exportieren und importieren', () => {
  it.each(['csv', 'xlsx'] as const)('%s: Export → Import, nur der Dateiname', async (format) => {
    const { files, dialogs } = setup();
    const path = join(dir, `t.${format}`);
    dialogs.pickTranslationExportPath.mockResolvedValue(path);
    dialogs.pickTranslationImportPath.mockResolvedValue(path);
    expect(
      await files.exportTranslations({ table, format, language: 'de', suggestedName: 't' }),
    ).toEqual({ ok: true, value: null });
    const imported = await files.importTranslations();
    expect(imported).toMatchObject({
      ok: true,
      value: {
        fileName: `t.${format}`,
        outcome: {
          ok: true,
          table: { targets: ['en'], rows: [{ source: table.rows[0]?.source }] },
        },
      },
    });
    expect(JSON.stringify(imported)).not.toContain(JSON.stringify(dir).slice(1, -1));
  });

  it('abgeschnitten, übergroß, fehlend, Abbruch', async () => {
    const { files, dialogs } = setup();
    const cancelled = { ok: false, error: { code: 'CANCELLED' } };
    expect(await files.importTranslations()).toMatchObject(cancelled);
    expect(
      await files.exportTranslations({
        table,
        format: 'csv',
        language: 'de',
        suggestedName: 't',
      }),
    ).toMatchObject(cancelled);

    const path = join(dir, 't.xlsx');
    dialogs.pickTranslationExportPath.mockResolvedValue(path);
    await files.exportTranslations({ table, format: 'xlsx', language: 'de', suggestedName: 't' });
    writeFileSync(path, readFileSync(path).subarray(0, 100));
    dialogs.pickTranslationImportPath.mockResolvedValue(path);
    expect(await files.importTranslations()).toMatchObject({
      ok: true,
      value: { outcome: { ok: false, problems: [{ code: 'unreadable' }] } },
    });

    writeFileSync(path, Buffer.alloc(TabularImportLimits.maxFileBytes + 1));
    expect(await files.importTranslations()).toMatchObject({
      ok: true,
      value: { outcome: { ok: false, problems: [{ params: { reason: 'fileTooLarge' } }] } },
    });

    dialogs.pickTranslationImportPath.mockResolvedValue(join(dir, 'fehlt.csv'));
    expect(await files.importTranslations()).toMatchObject({
      ok: false,
      error: { code: 'FILE_ACCESS_DENIED' },
    });
  });
});

describe('Regeldatei exportieren und importieren', () => {
  it('Export ergänzt die Endung, Import liefert dieselbe Datei', async () => {
    const { files, dialogs } = setup();
    dialogs.pickRulesExportPath.mockResolvedValue(join(dir, 'r'));
    expect(await files.exportRules({ file: rules, suggestedName: 'r' })).toEqual({
      ok: true,
      value: null,
    });
    const path = join(dir, 'r.ecadrules.json');
    expect(existsSync(path)).toBe(true);
    dialogs.pickRulesImportPath.mockResolvedValue(path);
    expect(await files.importRules()).toEqual({
      ok: true,
      value: { fileName: 'r.ecadrules.json', file: rules, warnings: [] },
    });
  });

  it('unbekannte Felder werden gemeldet, begrenzt', async () => {
    const { files, dialogs } = setup();
    const path = join(dir, 'w.json');
    const extra = Object.fromEntries(
      Array.from({ length: 500 }, (_, i) => [`x${String(i)}${'y'.repeat(300)}`, 1]),
    );
    writeFileSync(path, `\uFEFF${JSON.stringify({ ...rules, ...extra })}`);
    dialogs.pickRulesImportPath.mockResolvedValue(path);
    const result = await files.importRules();
    if (!result.ok) throw new Error(result.error.detail);
    expect(result.value.warnings).toHaveLength(100);
    expect(result.value.warnings[0]?.length).toBeLessThanOrEqual(200);
  });

  it('abgeschnitten, falsches Format, übergroß, kein UTF-8 → Fehlerwert', async () => {
    const { files, dialogs } = setup();
    const path = join(dir, 'bad.json');
    dialogs.pickRulesImportPath.mockResolvedValue(path);
    const text = JSON.stringify(rules);
    const cases: [string | Buffer, string][] = [
      [text.slice(0, 40), 'ruleFileUnreadable'],
      [Buffer.from([0x22, 0xff, 0x22]), 'ruleFileUnreadable'],
      ['{"format":"x"}', 'ruleFileFormat'],
      [Buffer.alloc(RuleFileFormat.maxFileBytes + 1, 0x20), 'ruleFileTooLarge'],
    ];
    for (const [content, reason] of cases) {
      writeFileSync(path, content);
      expect(await files.importRules(), reason).toMatchObject(rejected(reason));
    }
  });
});
