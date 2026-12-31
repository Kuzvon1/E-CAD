// M15-Review G4: Der JSON-Export mit fehlendem Bild nennt den Ort.
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createProjectStore } from '@ecad/db';
import { afterAll, describe, expect, it } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { describeError } from '../../renderer/errors';
import { createLogger, createMemorySink } from '../logging/logger';
import { ProjectController, type Dialogs } from './ProjectController';

const fixture = resolve(
  import.meta.dirname,
  '../../../../../packages/db/test/fixtures/schema-v13.ecad',
);
const root = mkdtempSync(join(tmpdir(), 'ecad-missing-'));
const open: ProjectController[] = [];
afterAll(async () => {
  for (const controller of open) await controller.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const dialogs: Dialogs = {
  confirmUnsaved: () => Promise.resolve('discard'),
  confirmOverwriteExternal: () => Promise.resolve(false),
  pickOpenPath: () => Promise.resolve(null),
  pickTemplatePath: () => Promise.resolve(null),
  pickSavePath: () => Promise.resolve(null),
  showError: () => Promise.resolve(),
};
const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'test' });

/** Die Fixture ohne die Daten der Bilder, die `source` nennt. */
async function exportWithout(name: string, source: string) {
  const path = join(root, `${name}.ecad`);
  copyFileSync(fixture, path);
  const db = new DatabaseSync(path);
  const removed = db.prepare(`DELETE FROM image_blob WHERE hash IN (${source})`).run();
  db.close();
  expect(Number(removed.changes)).toBeGreaterThan(0);
  const controller = new ProjectController({
    store: createProjectStore({ workDir: root, appVersion: '0.0.0', logger }),
    dialogs,
    logger,
    defaultProjectName: () => 'Neu',
    onStateChanged: () => undefined,
  });
  open.push(controller);
  expect((await controller.openPath(path)).ok).toBe(true);
  const result = await controller.exportContent();
  if (result.ok) throw new Error('unerwartet');
  const i18n = createI18n('de');
  return describeError(
    (key, params) => i18n.t(key, params ?? {}),
    (key) => i18n.exists(key),
    result.error,
  );
}

describe('JSON-Export mit fehlendem Bild', () => {
  it('nennt die Seite', async () => {
    const text = await exportWithout(
      'seite',
      "SELECT json_extract(data, '$.image.hash') FROM page_object WHERE kind = 'image'",
    );
    expect(text).toMatch(/Auf Seite \d+/);
    expect(text).not.toContain('{{');
  });

  it('nennt die Vorlage', async () => {
    const text = await exportWithout(
      'vorlage',
      `SELECT json_extract(g.value, '$.image.hash')
         FROM title_block_template AS t, json_each(t.definition, '$.titleBlock.graphics') AS g
         WHERE json_extract(g.value, '$.kind') = 'image'`,
    );
    expect(text).toMatch(/Vorlage „.+“/);
    expect(text).not.toContain('{{');
  });
});
