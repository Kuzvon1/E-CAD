/**
 * M10 T11, Befund: Beim Ablegen eines Stands blockierte Main weit länger als 100 ms. Seit M12 (ADR 0076) liest der
 * Worker die Arbeitskopie selbst. Gemessen wird mit echtem Worker-Thread die längste Pause der Ereignisschleife.
 * Die Messung dauert und braucht ein großes Projekt, deshalb nur auf Verlangen:
 * `ECAD_QA_PERF=1 npx vitest run apps/desktop/test/m10qaMainBlocking`.
 */
import {
  createDocumentEditor,
  createDocumentState,
  createPage,
  toDocumentSnapshot,
} from '@ecad/core';
import { IoWorkerLimits } from '@ecad/core/contracts';
import { buildEmptySnapshot, generatePerfObjects } from '@ecad/core/test-support';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { createLogger, createMemorySink } from '../src/main/logging/logger';
import { createIoWorkerClient } from '../src/main/worker/client';
import { bundleForNode } from './fakes/bundleForNode';
import { createApp, value } from './m10qaApp';

declare const process: { env: Record<string, string | undefined> };
declare const console: { log(message: string): void };

/** Längste Pause zwischen zwei Durchläufen der Ereignisschleife während `run`. */
async function longestPause(run: () => Promise<unknown>): Promise<number> {
  let last = performance.now();
  let longest = 0;
  let running = true;
  const tick = (): void => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (running) setImmediate(tick);
  };
  setImmediate(tick);
  await run();
  running = false;
  return Math.max(longest, performance.now() - last);
}

describe.runIf(process.env['ECAD_QA_PERF'] === '1')('Main beim Ablegen eines Stands', () => {
  it('500 Seiten, 76 500 Objekte: Freigeben hält Main höchstens 100 ms je Stück an', async () => {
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
    const out = mkdtempSync(join(tmpdir(), 'ecad-worker-'));
    const script = await bundleForNode(
      new URL('../src/main/worker/ioWorker.ts', import.meta.url),
      out,
      'ioWorker.mjs',
    );
    const io = createIoWorkerClient({
      spawn: () =>
        new Worker(script, {
          resourceLimits: { maxOldGenerationSizeMb: IoWorkerLimits.maxOldGenerationSizeMb },
        }),
      logger: createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'qa' }),
    });
    const a = createApp({ io });
    try {
      value(
        await a.controller.importContent(() =>
          Promise.resolve({
            ok: true,
            value: { name: 'P', description: '', snapshot: { ...snapshot, pageObjects } },
          }),
        ),
      );
      const pauses: number[] = [];
      const times: number[] = [];
      for (let i = 0; i < 3; i++) {
        // Jedes Mal ein neuer Stand, damit wirklich geschrieben wird.
        value(await a.controller.updateInfo({ name: `P${String(i)}` }));
        const start = performance.now();
        pauses.push(
          await longestPause(async () => {
            value(await a.states.archive(a.controller.getRevision() ?? -1));
          }),
        );
        times.push(performance.now() - start);
      }
      console.log(
        `Freigeben: längste Pause in Main ${pauses.map((p) => p.toFixed(0)).join('/')} ms, ` +
          `Dauer ${times.map((t) => t.toFixed(0)).join('/')} ms`,
      );
      expect(Math.max(...pauses)).toBeLessThanOrEqual(100);
    } finally {
      await a.dispose();
      await io.dispose();
      rmSync(out, { recursive: true, force: true });
    }
  }, 600_000);
});
