/**
 * M10 T11, Befund: Beim Ablegen eines Stands blockiert Main weit länger als 100 ms (T6 Abnahme 6,
 * „Leistungsbudgets“). Die Messung dauert und braucht ein großes Projekt, deshalb nur auf Verlangen:
 * `ECAD_QA_PERF=1 npx vitest run apps/desktop/test/m10qaMainBlocking`.
 */
import {
  createDocumentEditor,
  createDocumentState,
  createPage,
  toDocumentSnapshot,
} from '@ecad/core';
import { buildEmptySnapshot, generatePerfObjects } from '@ecad/core/test-support';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp, value } from './m10qaApp';

declare const process: { env: Record<string, string | undefined> };

describe.runIf(process.env['ECAD_QA_PERF'] === '1')('Main beim Ablegen eines Stands', () => {
  // Befund: `session.loadDocument` (db) liest und prüft alles in einem Stück, rund 0,8 s.
  it.fails(
    '500 Seiten, 76 500 Objekte: Schnappschuss lesen höchstens 100 ms je Stück',
    async () => {
      const editor = createDocumentEditor(value(createDocumentState(buildEmptySnapshot())), {
        generateId: randomUUID,
      });
      const tx = value(editor.beginTransaction('commands.createPage'));
      for (let i = 0; i < 500; i++) value(tx.execute(createPage()));
      value(tx.commit());
      const snapshot = toDocumentSnapshot(editor.getState(), '', 0);
      const pageObjects = snapshot.pages.flatMap((p, i) =>
        generatePerfObjects(p.id, 153, i + 1).map((o) => ({ ...o, id: randomUUID() })),
      );
      const a = createApp();
      try {
        value(
          await a.controller.importContent(() =>
            Promise.resolve({
              ok: true,
              value: { name: 'P', description: '', snapshot: { ...snapshot, pageObjects } },
            }),
          ),
        );
        const times: number[] = [];
        for (let i = 0; i < 3; i++) {
          const start = performance.now();
          value(await a.controller.getSnapshot());
          times.push(performance.now() - start);
        }
        expect(times.sort((x, y) => x - y)[1]).toBeLessThanOrEqual(100);
      } finally {
        await a.dispose();
      }
    },
    300_000,
  );
});
