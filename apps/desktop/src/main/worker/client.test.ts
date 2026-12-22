import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { createIoWorkerClient, createPdfSlot, type WorkerLike } from './client';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'io' });

/** Echter Thread mit Kunst-Aufgaben: `bytes[0]` wählt das Verhalten. */
const script = `
const { parentPort, threadId } = require('node:worker_threads');
parentPort.on('message', ({ id, task, input }) => {
  const mode = input && input.bytes ? input.bytes[0] : 0;
  if (mode === 1) throw new Error('crash');
  if (mode === 2) for (;;) {}
  if (mode === 3) { const all = []; for (;;) all.push(new Array(1e5).fill({})); }
  if (mode === 4) process.exit(7);
  parentPort.postMessage({ id, result: { ok: true, value: threadId } });
});
`;

const clients: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.dispose()));
});

function setup(options: { timeoutMs?: number; idleMs?: number; heapMb?: number } = {}) {
  const spawn = vi.fn(
    (): WorkerLike =>
      new Worker(script, {
        eval: true,
        ...(options.heapMb === undefined
          ? {}
          : { resourceLimits: { maxOldGenerationSizeMb: options.heapMb } }),
      }),
  );
  const client = createIoWorkerClient({ spawn, logger, ...options });
  clients.push(client);
  const run = (mode: number) =>
    client.run('readDxf', { bytes: new Uint8Array([mode]) }) as Promise<unknown>;
  return { client, spawn, run };
}

const failed = {
  ok: false,
  error: { code: 'INTERNAL', params: { reason: 'workerFailed' } },
};

describe('IoWorkerClient', () => {
  it('nutzt einen Worker für aufeinanderfolgende Aufgaben', async () => {
    const { run, spawn } = setup();
    const [a, b] = await Promise.all([run(0), run(0)]);
    expect(a).toEqual(b);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Absturz', 1, {}],
    ['Ende des Threads', 4, {}],
    ['Zeitüberschreitung', 2, { timeoutMs: 1_000 }],
    ['Speichergrenze', 3, { heapMb: 32 }],
  ])('%s → Fehler für alle offenen Anfragen, die nächste geht', async (_name, mode, options) => {
    const { run, spawn } = setup(options);
    const [first, queued] = await Promise.all([run(mode), run(0)]);
    expect(first).toMatchObject(failed);
    expect(queued).toMatchObject(failed);
    expect(await run(0)).toMatchObject({ ok: true });
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('beendet den Worker nach Ruhe, aber nicht während eines PDF-Auftrags', async () => {
    const { run, spawn, client } = setup({ idleMs: 20 });
    const wait = () => new Promise((resolve) => setTimeout(resolve, 80));
    await run(0);
    await wait();
    await run(0);
    expect(spawn).toHaveBeenCalledTimes(2);
    await client.run('pdfBegin', {} as never);
    await wait();
    await run(0);
    expect(spawn).toHaveBeenCalledTimes(2);
    await client.run('pdfAbort', null);
    await wait();
    await run(0);
    expect(spawn).toHaveBeenCalledTimes(3);
  });

  it('pdfAbort startet keinen Worker; nach dispose schlägt alles fehl', async () => {
    const { client, spawn, run } = setup();
    expect(await client.run('pdfAbort', null)).toEqual({ ok: true, value: null });
    expect(spawn).not.toHaveBeenCalled();
    await client.dispose();
    expect(await run(0)).toMatchObject(failed);
  });

  it('PDF-Platz gibt es nur einmal', () => {
    const slot = createPdfSlot();
    const release = slot.tryAcquire();
    expect(slot.tryAcquire()).toBeNull();
    release?.();
    const next = slot.tryAcquire();
    release?.();
    expect(next).not.toBeNull();
    expect(slot.tryAcquire()).toBeNull();
  });
});
