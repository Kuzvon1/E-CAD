/**
 * Druckauftrag in Schritten (ADR 0092): `begin` hält die Bilder fest und wählt bei „Datei“ das Ziel, `append` nimmt
 * Blätter an und baut je Auftrag im Worker das Dokument, erst `finish` gibt etwas an den Drucker oder in die Datei.
 * Höchstens ein Auftrag; Abbruch, Ablauf und neu geladenes Fenster beenden ihn und geben seinen Speicher frei.
 */
import { randomUUID } from 'node:crypto';
import { ecadError, err, ok } from '@ecad/core';
import {
  PrintLimits,
  type EcadResult,
  type ImageAsset,
  type ImageBytesProvider,
  type IoWorkerClient,
  type Logger,
  type PageDisplayList,
  type PrintBackend,
  type PrinterChoice,
  type PrintIpcInvokeMap,
} from '@ecad/core/contracts';
import { pathExists, pickSaveTarget } from '../exchange/saveTarget';
import { imageHashesOf } from '../images/imageService';
import { usableImages } from '../images/usableImages';
import { writeBytesAtomic } from '../reports/reportFiles';
import { combinePrintDocuments } from './printDocuments';

export interface PrintDialogs {
  pickPrintFilePath(suggestedFileName: string): Promise<string | null>;
}

export interface PrintFileSystem {
  readonly exists: (path: string) => Promise<boolean>;
  readonly writeBytes: (path: string, content: Uint8Array) => Promise<void>;
}

export interface PrintJobsDeps {
  /** Je Aufruf gefragt, damit Tests den Druckweg ersetzen können. */
  readonly backend: () => PrintBackend;
  readonly dialogs: PrintDialogs;
  readonly io: IoWorkerClient;
  /** Vorhandene Bilder zu den Prüfsummen (fehlende: Rahmen mit Kreuz). */
  readonly images: (hashes: readonly string[]) => Promise<EcadResult<readonly ImageAsset[]>>;
  readonly fs?: PrintFileSystem;
  readonly logger: Logger;
  readonly newToken?: () => string;
  readonly ttlMs?: number;
}

export interface PrintJobs {
  printers(): Promise<EcadResult<readonly PrinterChoice[]>>;
  begin(
    request: PrintIpcInvokeMap['print:begin']['request'],
  ): Promise<EcadResult<PrintIpcInvokeMap['print:begin']['response']>>;
  /** Jeder Fehler (außer unbekanntem Token) beendet den Auftrag. */
  append(request: PrintIpcInvokeMap['print:append']['request']): Promise<EcadResult<null>>;
  finish(token: string): Promise<EcadResult<PrintIpcInvokeMap['print:finish']['response']>>;
  cancel(token: string): Promise<EcadResult<null>>;
  abortAll(): Promise<void>;
}

interface Job {
  readonly token: string;
  readonly request: PrintIpcInvokeMap['print:begin']['request'];
  readonly total: number;
  /** Ziel bei „Datei“. */
  readonly path: string | null;
  /** Bilddaten, ab `begin` festgehalten; leer nach dem Ende. */
  images: Map<string, Uint8Array>;
  /** Bilder der Blätter, an deren Stelle der Rahmen mit Kreuz steht. */
  readonly broken: Set<string>;
  /** Blätter des noch unvollständigen Auftrags. */
  pages: PageDisplayList[];
  documents: string[];
  received: number;
  timer: ReturnType<typeof setTimeout> | null;
  dead: boolean;
  /** Bricht den laufenden Druck- oder PDF-Schritt ab. */
  readonly abort: AbortController;
  queue: Promise<unknown>;
}

const invalid = (reason: string, detail: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

const expired = () => invalid('exportExpired', 'no such print job');

export function createPrintJobs(deps: PrintJobsDeps): PrintJobs {
  const fs = deps.fs ?? { exists: pathExists, writeBytes: writeBytesAtomic };
  const newToken = deps.newToken ?? randomUUID;
  const ttlMs = deps.ttlMs ?? PrintLimits.tokenTtlMs;
  let job: Job | null = null;
  let starting = false;
  /** Zählt `abortAll`: ein `begin`, das davor anfing, legt keinen Auftrag mehr an. */
  let generation = 0;

  const stopTimer = (target: Job): void => {
    if (target.timer !== null) clearTimeout(target.timer);
    target.timer = null;
  };

  const end = (target: Job): void => {
    target.dead = true;
    target.abort.abort();
    stopTimer(target);
    target.images = new Map();
    target.pages = [];
    target.documents = [];
    if (job === target) job = null;
  };

  const startTimer = (target: Job): void => {
    stopTimer(target);
    if (target.dead) return;
    target.timer = setTimeout(() => {
      deps.logger.info('print job expired');
      end(target);
    }, ttlMs);
    target.timer.unref();
  };

  const step = <T>(
    token: string,
    run: (target: Job) => Promise<EcadResult<T>>,
  ): Promise<EcadResult<T>> => {
    const target = job;
    if (target?.token !== token) return Promise.resolve(expired());
    const next = target.queue.then(async (): Promise<EcadResult<T>> => {
      if (target.dead) return expired();
      stopTimer(target);
      try {
        const result = await run(target);
        if (!result.ok) end(target);
        return result;
      } catch (cause) {
        deps.logger.error('print step failed', { cause });
        end(target);
        const reason = target.path === null ? 'printFailed' : 'printFileFailed';
        return err(ecadError('INTERNAL', { reason }, 'print step failed'));
      } finally {
        startTimer(target);
      }
    });
    target.queue = next;
    return next;
  };

  const provider =
    (images: ReadonlyMap<string, Uint8Array>): ImageBytesProvider =>
    (hash) =>
      images.get(hash) ?? null;

  /** Fertige Aufträge sofort zum Dokument machen; die Blätter werden danach nicht mehr gehalten. */
  async function build(target: Job): Promise<EcadResult<null>> {
    for (;;) {
      const next = target.request.jobs[target.documents.length];
      if (next === undefined || target.pages.length < next.sheets.length) return ok(null);
      const pages = target.pages.splice(0, next.sheets.length);
      const html = await deps.io.run('buildPrintDocument', {
        job: next,
        pages,
        availableImages: [...target.images.keys()],
      });
      if (!html.ok) return html;
      if (target.dead) return expired();
      target.documents.push(html.value);
    }
  }

  async function toPrinter(
    target: Job,
  ): Promise<EcadResult<PrintIpcInvokeMap['print:finish']['response']>> {
    const printer = target.request.target;
    if (printer.type !== 'printer') return invalid('exportType', 'not a printer job');
    let printedSheets = 0;
    const { documents, images } = target;
    for (const [i, part] of target.request.jobs.entries()) {
      // Abgebrochen: Was schon beim Drucker ist, bleibt dort; nichts Weiteres geht hinaus.
      if (target.dead) return err(ecadError('CANCELLED', { count: printedSheets }));
      const html = documents[i] ?? '';
      const { signal } = target.abort;
      const sent = await deps.backend().print(part, html, provider(images), printer, signal);
      if (!sent.ok) {
        return err({ ...sent.error, params: { ...sent.error.params, count: printedSheets } });
      }
      printedSheets += part.sheets.length;
    }
    return ok({ printedSheets });
  }

  async function toFile(
    target: Job,
    path: string,
  ): Promise<EcadResult<PrintIpcInvokeMap['print:finish']['response']>> {
    const { jobs } = target.request;
    const [first] = jobs;
    if (first === undefined) return invalid('noPages', 'no print job');
    const html = combinePrintDocuments(
      jobs.map((part, i) => ({ job: part, html: target.documents[i] ?? '' })),
    );
    const pdf = await deps
      .backend()
      .toPdf(first, html, provider(target.images), target.abort.signal);
    if (!pdf.ok) return pdf;
    if (target.dead) return err(ecadError('CANCELLED'));
    try {
      await fs.writeBytes(path, pdf.value);
    } catch (cause) {
      deps.logger.warn('print file write failed', { cause });
      return err(ecadError('SAVE_FAILED', { reason: 'exportWrite' }, 'write failed'));
    }
    return ok({ printedSheets: target.total });
  }

  return {
    async printers() {
      try {
        return ok(await deps.backend().printers());
      } catch (cause) {
        deps.logger.warn('listing printers failed', { cause });
        return ok([]);
      }
    },

    async begin(request) {
      if (job !== null || starting) return invalid('exportBusy', 'a print job is running');
      starting = true;
      const own = generation;
      try {
        const total = request.jobs.reduce((sum, part) => sum + part.sheets.length, 0);
        if (total > PrintLimits.maxSheets) return invalid('tooManyPages', 'too many sheets');
        const assets = await deps.images(request.imageHashes);
        if (!assets.ok) return assets;
        const readable = await usableImages(deps.io, assets.value);
        if (!readable.ok) return readable;
        const { target } = request;
        let path: string | null = null;
        if (target.type === 'file') {
          path = await pickSaveTarget(
            (suggestion) => deps.dialogs.pickPrintFilePath(suggestion),
            fs.exists,
            target.suggestedName,
            'pdf',
          );
          if (path === null) return err(ecadError('CANCELLED'));
        } else {
          const printers = await deps.backend().printers();
          if (!printers.some((printer) => printer.name === target.printerName)) {
            return invalid('printerUnknown', 'printer not found');
          }
        }
        if (own !== generation) return err(ecadError('CANCELLED'));
        job = {
          token: newToken(),
          request,
          total,
          path,
          images: new Map(readable.value.map((asset) => [asset.ref.hash, asset.bytes])),
          broken: new Set(),
          pages: [],
          documents: [],
          received: 0,
          timer: null,
          dead: false,
          abort: new AbortController(),
          queue: Promise.resolve(),
        };
        startTimer(job);
        return ok({ token: job.token });
      } finally {
        starting = false;
      }
    },

    append(request) {
      return step(request.token, async (target) => {
        if (target.received + request.pages.length > target.total) {
          return invalid('exportPageCount', 'more sheets than planned');
        }
        target.received += request.pages.length;
        for (const page of request.pages) target.pages.push(page);
        for (const hash of imageHashesOf(request.pages)) {
          if (!target.images.has(hash)) target.broken.add(hash);
        }
        return build(target);
      });
    },

    finish(token) {
      return step(token, async (target) => {
        if (target.received !== target.total) {
          return invalid('exportPageCount', 'sheet count does not match');
        }
        const result =
          target.path === null ? await toPrinter(target) : await toFile(target, target.path);
        if (!result.ok) return result;
        const brokenImages = target.broken.size;
        end(target);
        return brokenImages === 0 ? result : ok({ ...result.value, brokenImages });
      });
    },

    cancel(token) {
      if (job?.token === token) end(job);
      return Promise.resolve(ok(null));
    },

    abortAll() {
      generation++;
      if (job !== null) end(job);
      return Promise.resolve();
    },
  };
}
