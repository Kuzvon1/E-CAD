import { copyFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProjectStore } from '../src/index';
import { makeTempDir, memoryLogger, removeDir, storeOptions, type LogEntry } from './helpers';

const v6Fixture = join(
  resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures'),
  'schema-v6.ecad',
);

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

describe('reports.templateId beim Laden (ADR 0010 Nachtrag / 0023)', () => {
  it('Verweis auf fehlende Vorlage → null, Datei öffnet, Warnung', async () => {
    const path = join(root, 'template.ecad');
    await copyFile(v6Fixture, path);
    const db = new DatabaseSync(path);
    db.prepare(
      `UPDATE project_settings SET data = json_set(data, '$.reports.templateId', '00000000-0000-4000-8000-00000000dead') WHERE id = 1`,
    ).run();
    db.close();
    const logs: LogEntry[] = [];
    const opened = await createProjectStore(
      storeOptions(root, { logger: memoryLogger(logs) }),
    ).open(path);
    if (!opened.ok) throw new Error(JSON.stringify(opened.error));
    const snap = await opened.value.session.loadDocument();
    if (!snap.ok) throw new Error(JSON.stringify(snap.error));
    expect(snap.value.settings.reports.templateId).toBeNull();
    const warnings = logs
      .filter((l) => l.level === 'warn' && l.message === 'project settings repaired on load')
      .map((l) => l.context?.['warning']);
    expect(warnings).toContain('settings.reports.templateId: unknownReference');
    await opened.value.session.close();
  });
});
