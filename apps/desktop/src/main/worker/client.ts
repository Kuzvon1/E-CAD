import { ecadError, err, ok } from '@ecad/core';
import {
  IoWorkerLimits,
  type EcadResult,
  type IoWorkerClient,
  type IoWorkerRequest,
  type IoWorkerResponse,
  type IoWorkerTask,
  type IoWorkerTaskMap,
  type Logger,
} from '@ecad/core/contracts';

/** Der PDF-Auftrag im Worker gibt es nur einmal (Contract `pdfBegin`); wer ihn nutzt, belegt ihn. */
export interface PdfSlot {
  /** `null`: belegt. Sonst die Freigabe (mehrfacher Aufruf schadet nicht). */
  tryAcquire(): (() => void) | null;
}

export function createPdfSlot(): PdfSlot {
  let held: symbol | null = null;
  return {
    tryAcquire() {
      if (held !== null) return null;
      const mine = Symbol('pdf');
      held = mine;
      return () => {
        if (held === mine) held = null;
      };
    },
  };
}

export type MainIoClient = IoWorkerClient & { readonly pdfSlot: PdfSlot };

/** Sicht auf `worker_threads.Worker`, damit der Client ohne echten Thread testbar ist. */
export interface WorkerLike {
  postMessage(value: unknown): void;
  on(event: 'message', listener: (value: IoWorkerResponse) => void): unknown;
  on(event: 'error', listener: (cause: Error) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  terminate(): Promise<unknown>;
}

export interface IoWorkerClientOptions {
  /** Startet einen neuen Worker (mit `IoWorkerLimits.maxOldGenerationSizeMb`). */
  readonly spawn: () => WorkerLike;
  readonly logger: Logger;
  readonly timeoutMs?: number;
  readonly idleMs?: number;
}

interface Job {
  readonly request: IoWorkerRequest;
  readonly resolve: (result: EcadResult<IoWorkerTaskMap[IoWorkerTask]['output']>) => void;
}

const workerFailed = (detail: string): EcadResult<never> =>
  err(ecadError('INTERNAL', { reason: 'workerFailed' }, detail));

/**
 * Ein Worker bei Bedarf, Anfragen nacheinander. Absturz, Speichergrenze oder Zeitüberschreitung beenden den
 * Worker und alle offenen Anfragen; die nächste startet einen neuen. Ohne Anfrage wird er nach `idleMs`
 * beendet, außer ein PDF-Auftrag liegt noch in ihm.
 */
export function createIoWorkerClient(options: IoWorkerClientOptions): MainIoClient {
  const timeoutMs = options.timeoutMs ?? IoWorkerLimits.timeoutMs;
  const idleMs = options.idleMs ?? IoWorkerLimits.idleMs;
  const queue: Job[] = [];
  let worker: WorkerLike | null = null;
  let current: Job | null = null;
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let pdfOpen = false;
  let nextId = 0;
  let disposed = false;

  const clearTimers = (): void => {
    if (timeout !== null) clearTimeout(timeout);
    if (idle !== null) clearTimeout(idle);
    timeout = null;
    idle = null;
  };

  const stopWorker = (): Promise<unknown> => {
    const old = worker;
    worker = null;
    pdfOpen = false;
    return old === null
      ? Promise.resolve()
      : old.terminate().catch((cause: unknown) => {
          options.logger.warn('io worker: terminate failed', { cause });
        });
  };

  const fail = (detail: string): void => {
    clearTimers();
    void stopWorker();
    const open = current === null ? queue.splice(0) : [current, ...queue.splice(0)];
    current = null;
    for (const job of open) job.resolve(workerFailed(detail));
  };

  const start = (): WorkerLike => {
    const next = options.spawn();
    worker = next;
    // Meldungen eines bereits ersetzten Workers zählen nicht.
    next.on('message', (response) => {
      if (worker !== next || current?.request.id !== response.id) return;
      const job = current;
      current = null;
      if (timeout !== null) clearTimeout(timeout);
      timeout = null;
      const { task } = job.request;
      if (task === 'pdfBegin') pdfOpen = response.result.ok;
      if (task === 'pdfAbort' || task === 'pdfFinish') pdfOpen = false;
      job.resolve(response.result);
      pump();
    });
    next.on('error', (cause) => {
      if (worker !== next) return;
      options.logger.error('io worker failed', { task: current?.request.task, cause });
      fail('worker error');
    });
    next.on('exit', (code) => {
      if (worker !== next) return;
      options.logger.error('io worker exited', { task: current?.request.task, code });
      fail(`worker exited with code ${String(code)}`);
    });
    return next;
  };

  function pump(): void {
    if (current !== null) return;
    if (idle !== null) clearTimeout(idle);
    idle = null;
    const job = queue.shift();
    if (job === undefined) {
      if (worker !== null && !pdfOpen) {
        idle = setTimeout(() => {
          idle = null;
          void stopWorker();
        }, idleMs);
      }
      return;
    }
    current = job;
    let target: WorkerLike;
    try {
      target = worker ?? start();
    } catch (cause) {
      options.logger.error('io worker: start failed', { cause });
      fail('worker start failed');
      return;
    }
    timeout = setTimeout(() => {
      options.logger.error('io worker: timeout', { task: job.request.task });
      fail('worker timeout');
    }, timeoutMs);
    try {
      target.postMessage(job.request);
    } catch (cause) {
      // Nicht übertragbare Eingabe: nur diese Anfrage scheitert.
      options.logger.error('io worker: post failed', { task: job.request.task, cause });
      clearTimeout(timeout);
      timeout = null;
      current = null;
      job.resolve(workerFailed('post failed'));
      pump();
    }
  }

  return {
    pdfSlot: createPdfSlot(),
    run<T extends IoWorkerTask>(task: T, input: IoWorkerTaskMap[T]['input']) {
      type Output = EcadResult<IoWorkerTaskMap[T]['output']>;
      if (disposed) return Promise.resolve<Output>(workerFailed('disposed'));
      // Ohne Worker gibt es keinen Auftrag abzubrechen: keinen starten.
      if (task === 'pdfAbort' && worker === null && current === null) {
        return Promise.resolve(ok(null) as Output);
      }
      return new Promise<Output>((resolve) => {
        const request = { id: ++nextId, task, input } as unknown as IoWorkerRequest;
        queue.push({ request, resolve });
        pump();
      });
    },
    async dispose() {
      disposed = true;
      clearTimers();
      const open = current === null ? queue.splice(0) : [current, ...queue.splice(0)];
      current = null;
      for (const job of open) job.resolve(workerFailed('disposed'));
      await stopWorker();
    },
  };
}
