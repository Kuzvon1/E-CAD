import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DefaultBomOptions,
  articleCommandFactories,
  computeConnectivity,
  createDocumentEditor,
  createDocumentState,
  resolveArticleUsages,
  type DocumentState,
  type Logger,
} from '@ecad/core';
import { createProjectStore } from '@ecad/db';
import {
  buildBillOfMaterials,
  buildProjectPageOrder,
  createReportBuildContext,
} from '@ecad/reports';

/** M6-Abnahme (T12): Projekte aller alten Schemaversionen öffnen und eine Stückliste bilden. */
const fixtures = resolve(import.meta.dirname, '../../../../packages/db/test/fixtures');

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ecad-m6acc-'));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

function billOfMaterials(state: DocumentState) {
  const context = createReportBuildContext(state, computeConnectivity(state));
  return buildBillOfMaterials(
    {
      ...context,
      usages: resolveArticleUsages(state, {}),
      pageOrder: buildProjectPageOrder(state, new Map()),
      projectInfo: {
        projectId: 'alt',
        name: 'alt',
        description: '',
        createdAt: '2026-01-01T00:00:00.000Z',
        modifiedAt: '2026-01-01T00:00:00.000Z',
        createdWithAppVersion: '0.0.0',
      },
    },
    DefaultBomOptions,
  );
}

describe('ältere Projekte: öffnen und Stückliste bilden', () => {
  it.each([1, 2, 3, 4, 5, 6])(
    'Schema v%i: leere Stückliste; nach Artikelzuordnung eine Position, Undo/Redo',
    async (version) => {
      const file = join(root, `v${String(version)}.ecad`);
      await copyFile(join(fixtures, `schema-v${String(version)}.ecad`), file);
      const store = createProjectStore({
        workDir: join(root, `work${String(version)}`),
        appVersion: '0.0.0',
        logger: silent,
      });
      const opened = await store.open(file);
      if (!opened.ok) throw new Error(opened.error.code);
      const snapshot = await opened.value.session.loadDocument();
      await opened.value.session.close();
      if (!snapshot.ok) throw new Error(snapshot.error.code);
      const loaded = createDocumentState(snapshot.value);
      if (!loaded.ok) throw new Error(loaded.error.code);

      expect(billOfMaterials(loaded.value).groups.flatMap((g) => g.lines)).toEqual([]);

      const device = [...loaded.value.devices.values()][0];
      // Ältere Stände ohne Betriebsmittel: die leere Stückliste ist das Ergebnis.
      if (device === undefined) return;
      let id = 0;
      const editor = createDocumentEditor(loaded.value, {
        generateId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}`,
      });
      const assigned = editor.execute(
        articleCommandFactories.assignArticle({
          owners: [{ kind: 'device', id: device.id }],
          article: {
            manufacturer: 'Beispiel AG',
            orderNumber: 'ALT-1',
            typeDesignation: '',
            description: '',
            category: '',
            unit: 'piece',
            price: { amount: 12_500, currency: 'EUR' },
            dimensions: { width: null, height: null, depth: null },
            datasheetUrl: '',
            eclassCode: '',
            eclassVersion: '',
            accessories: [],
            properties: {},
          },
          quantity: 2000,
        }),
      );
      expect(assigned.ok).toBe(true);
      const amounts = () => billOfMaterials(editor.getState()).totals.map((t) => t.amount);
      expect(amounts()).toEqual([25_000]);
      editor.undo();
      expect(amounts()).toEqual([]);
      editor.redo();
      expect(amounts()).toEqual([25_000]);
    },
  );
});
