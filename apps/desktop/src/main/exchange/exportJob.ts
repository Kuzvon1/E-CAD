import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  ExportJobLimits,
  type EcadResult,
  type ExchangeIpcInvokeMap,
  type ExchangeIpcRequest,
  type ExportTarget,
  type ImageAsset,
  type Logger,
  type PageDisplayList,
} from '@ecad/core/contracts';
import { imageHashesOf } from '../images/imageService';
import { usableImages } from '../images/usableImages';
import { ReportPdfCreator, writeBytesAtomic, type ReportFontLoader } from '../reports/reportFiles';
import type { MainIoClient } from '../worker/client';
import { pathExists, pickSaveTarget, uniqueFileNames } from './saveTarget';

export interface ExportDialogs {
  pickExportFilePath(suggestedFileName: string, target: ExportTarget): Promise<string | null>;
  pickExportFolder(): Promise<string | null>;
  /** `count` vorhandene Dateien überschreiben? */
  confirmOverwriteFiles(count: number): Promise<boolean>;
}

export interface ExportFileSystem {
  readonly exists: (path: string) => Promise<boolean>;
  readonly writeBytes: (path: string, content: Uint8Array) => Promise<void>;
}

export const nodeExportFileSystem: ExportFileSystem = {
  exists: pathExists,
  writeBytes: writeBytesAtomic,
};

export interface ExportJobs {
  /** Fehler: CANCELLED, VALIDATION_FAILED (`exportBusy`), INTERNAL. */
  begin(
    request: ExchangeIpcRequest<'export:begin'>,
  ): Promise<EcadResult<ExchangeIpcInvokeMap['export:begin']['response']>>;
  /** Jeder Fehler (außer unbekanntem Token) beendet den Auftrag. */
  append(request: ExchangeIpcRequest<'export:append'>): Promise<EcadResult<null>>;
  finish(
    request: ExchangeIpcRequest<'export:finish'>,
  ): Promise<EcadResult<ExchangeIpcInvokeMap['export:finish']['response']>>;
  cancel(token: string): Promise<EcadResult<null>>;
  /** Beendet den Auftrag ohne Token (Fenster neu geladen oder abgestürzt), auch während `begin`. */
  abortAll(): Promise<void>;
}

/** Sicht auf `webContents`, damit die Bindung ohne Electron testbar ist. */
export interface RendererEvents {
  on(
    event: 'did-start-navigation',
    listener: (details: { isMainFrame: boolean; isSameDocument: boolean }) => void,
  ): unknown;
  on(event: 'render-process-gone', listener: () => void): unknown;
}

/** Ein neu geladener oder abgestürzter Renderer kennt das Token nicht mehr: Auftrag beenden. */
export function abortExportsWithRenderer(
  contents: RendererEvents,
  jobs: Pick<ExportJobs, 'abortAll'>,
): void {
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) void jobs.abortAll();
  });
  contents.on('render-process-gone', () => {
    void jobs.abortAll();
  });
}

export interface ExportJobDeps {
  readonly dialogs: ExportDialogs;
  readonly io: MainIoClient;
  readonly loadFont: ReportFontLoader;
  /** M15: vorhandene Bilder zu den Prüfsummen (fehlende: Rahmen mit Kreuz). */
  readonly images?: (hashes: readonly string[]) => Promise<EcadResult<readonly ImageAsset[]>>;
  readonly fs?: ExportFileSystem;
  readonly logger: Logger;
  /** Datum der PDF-Metadaten (ISO-8601) oder `null`. */
  readonly now?: () => string | null;
  readonly newToken?: () => string;
  readonly ttlMs?: number;
}

interface Job {
  readonly token: string;
  readonly request: ExchangeIpcRequest<'export:begin'>;
  /** Zielpfad je Seite; bei PDF genau einer. */
  readonly paths: readonly string[];
  /** Einzeldatei: erst `finish` schreibt. Ordner: jede Seite sofort. */
  readonly single: boolean;
  /** Bilddaten, ab `begin` festgehalten; nach dem Ende leer. */
  images: Map<string, ImageAsset>;
  /** Prüfsummen der lesbaren Bilder; `null`: ohne Bildquelle nicht bekannt. */
  readonly usable: ReadonlySet<string> | null;
  /** Bilder der Seiten, an deren Stelle der Rahmen mit Kreuz steht. */
  readonly broken: Set<string>;
  readonly release: () => void;
  received: number;
  written: number;
  buffered: Uint8Array | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** Abgebrochen, verfallen oder fertig: laufende Schritte schreiben nichts mehr. */
  dead: boolean;
  /** Schritte eines Auftrags laufen nacheinander. */
  queue: Promise<unknown>;
}

const invalid = (reason: string, detail: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

const expired = () => invalid('exportExpired', 'no such export job');

const PngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Signatur, erster Block IHDR, Maße und Dateigröße. */
export function isAcceptablePng(bytes: Uint8Array): boolean {
  if (bytes.length < 33 || bytes.length > ExportJobLimits.maxPngBytes) return false;
  if (!PngSignature.every((value, i) => bytes[i] === value)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return false;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 && width * height <= ExportJobLimits.maxPngPixels;
}

/**
 * Exportauftrag in Schritten (ADR 0051): höchstens einer; `begin` wählt das Ziel und fragt vor dem ersten
 * Schreiben nach, `append` nimmt Seiten an, `finish` schließt ab. Die Pfade bleiben hier.
 */
export function createExportJobs(deps: ExportJobDeps): ExportJobs {
  const fs = deps.fs ?? nodeExportFileSystem;
  const now = deps.now ?? (() => new Date().toISOString());
  const newToken = deps.newToken ?? randomUUID;
  const ttlMs = deps.ttlMs ?? ExportJobLimits.tokenTtlMs;
  let job: Job | null = null;
  /** `begin` wartet auf Dialoge: in dieser Zeit ist der Platz schon belegt. */
  let starting = false;
  /** Zählt `abortAll`: ein `begin`, das davor anfing, legt keinen Auftrag mehr an. */
  let generation = 0;

  const stopTimer = (target: Job): void => {
    if (target.timer !== null) clearTimeout(target.timer);
    target.timer = null;
  };

  const end = async (target: Job): Promise<void> => {
    if (target.dead) return;
    target.dead = true;
    stopTimer(target);
    target.buffered = null;
    target.images = new Map();
    if (job === target) job = null;
    if (target.request.target === 'pdf') {
      await deps.io.run('pdfAbort', null);
    }
    target.release();
  };

  /** Erst nach dem letzten Schritt wieder verfallen lassen; ein beendeter Auftrag bekommt keinen Zeitgeber. */
  const startTimer = (target: Job): void => {
    stopTimer(target);
    if (target.dead) return;
    target.timer = setTimeout(() => {
      deps.logger.info('export job expired');
      void end(target);
    }, ttlMs);
    target.timer.unref();
  };

  /** Führt einen Schritt nach den vorherigen aus; ein Fehler beendet den Auftrag. */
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
        if (!result.ok) await end(target);
        return result;
      } catch (cause) {
        deps.logger.error('export step failed', { cause });
        await end(target);
        return err(ecadError('INTERNAL', undefined, 'export step failed'));
      } finally {
        startTimer(target);
      }
    });
    target.queue = next;
    return next;
  };

  const write = async (target: Job, path: string, bytes: Uint8Array): Promise<EcadResult<null>> => {
    try {
      await fs.writeBytes(path, bytes);
    } catch (cause) {
      deps.logger.warn('export write failed', { cause, written: target.written });
      return err(
        ecadError('SAVE_FAILED', { reason: 'exportWrite', count: target.written }, 'write failed'),
      );
    }
    target.written++;
    return ok(null);
  };

  /** Fertige Dateien eines `append`: sofort schreiben bzw. bei einer Einzeldatei bis `finish` halten. */
  const accept = async (target: Job, files: readonly Uint8Array[]): Promise<EcadResult<null>> => {
    for (const bytes of files) {
      if (target.dead) return expired();
      if (target.single) {
        target.buffered = bytes;
      } else {
        const written = await write(target, target.paths[target.received] ?? '', bytes);
        if (!written.ok) return written;
      }
      target.received++;
    }
    return ok(null);
  };

  /** Nur die Bilder dieser Seiten, damit nicht jeder Schritt alle Daten an den Worker kopiert. */
  const imagesFor = (target: Job, pages: readonly PageDisplayList[]): ImageAsset[] =>
    imageHashesOf(pages).flatMap((hash) => target.images.get(hash) ?? []);

  /** PDF und SVG brauchen die Daten; DXF lässt Bilder weg, PNG zeichnet die Oberfläche selbst. */
  const imagesToHold = (request: ExchangeIpcRequest<'export:begin'>): readonly string[] =>
    request.target === 'pdf' || request.target === 'svg' ? (request.imageHashes ?? []) : [];

  /** Ziel wählen; bei Ordnern vorhandene Dateien erst nach Rückfrage, für alle zusammen. */
  const pickPaths = async (
    request: ExchangeIpcRequest<'export:begin'>,
  ): Promise<{ paths: string[]; single: boolean } | null> => {
    const { target, pageCount, suggestedName } = request;
    if (target === 'pdf' || pageCount === 1) {
      const path = await pickSaveTarget(
        (suggestion) => deps.dialogs.pickExportFilePath(suggestion, target),
        fs.exists,
        suggestedName,
        target,
      );
      return path === null ? null : { paths: [path], single: true };
    }
    const folder = await deps.dialogs.pickExportFolder();
    if (folder === null) return null;
    const paths = uniqueFileNames(request.fileNames, target).map((name) => join(folder, name));
    let existing = 0;
    for (const path of paths) if (await fs.exists(path)) existing++;
    if (existing > 0 && !(await deps.dialogs.confirmOverwriteFiles(existing))) return null;
    return { paths, single: false };
  };

  return {
    async begin(request) {
      if (job !== null || starting) return invalid('exportBusy', 'an export job is running');
      const release = request.target === 'pdf' ? deps.io.pdfSlot.tryAcquire() : () => undefined;
      if (release === null) return invalid('exportBusy', 'pdf export running');
      starting = true;
      const own = generation;
      let started = false;
      try {
        let font: Uint8Array | null = null;
        if (request.target === 'pdf') {
          try {
            font = await deps.loadFont();
          } catch (cause) {
            deps.logger.error('report font missing', { cause });
            return err(ecadError('INTERNAL', undefined, 'report font missing'));
          }
        }
        // Vor den Dialogen festhalten: Danach darf das Projekt geschlossen werden.
        const hashes = imagesToHold(request);
        let assets: readonly ImageAsset[] = [];
        if (hashes.length > 0 && deps.images !== undefined) {
          const held = await deps.images(hashes);
          if (!held.ok) return held;
          const readable = await usableImages(deps.io, held.value);
          if (!readable.ok) return readable;
          assets = readable.value;
        }
        const picked = await pickPaths(request);
        if (picked === null || own !== generation) return err(ecadError('CANCELLED'));
        if (font !== null) {
          const begun = await deps.io.run('pdfBegin', {
            metadata: {
              title: request.title,
              author: '',
              subject: request.title,
              creator: ReportPdfCreator,
              creationDate: now(),
            },
            font,
            ...(request.pageIds === undefined ? {} : { pageIds: request.pageIds }),
            ...(assets.length === 0 ? {} : { images: assets }),
          });
          if (!begun.ok) return begun;
          if (own !== generation) {
            await deps.io.run('pdfAbort', null);
            return err(ecadError('CANCELLED'));
          }
        }
        job = {
          token: newToken(),
          request,
          ...picked,
          // Das PDF hat seine Bilder schon im Worker.
          images: new Map(
            request.target === 'svg' ? assets.map((asset) => [asset.ref.hash, asset]) : [],
          ),
          usable: deps.images === undefined ? null : new Set(assets.map((a) => a.ref.hash)),
          broken: new Set(),
          release,
          received: 0,
          written: 0,
          buffered: null,
          timer: null,
          dead: false,
          queue: Promise.resolve(),
        };
        startTimer(job);
        started = true;
        return ok({ token: job.token });
      } finally {
        starting = false;
        if (!started) release();
      }
    },

    append(request) {
      return step(request.token, async (target) => {
        const { target: format, pageCount, dxf } = target.request;
        const count = request.type === 'png' ? request.images.length : request.pages.length;
        if ((format === 'png') !== (request.type === 'png')) {
          return invalid('exportType', 'wrong payload type for this export');
        }
        if (target.received + count > pageCount) {
          return invalid('exportPageCount', 'more pages than announced');
        }
        if (request.type === 'png') {
          if (!request.images.every(isAcceptablePng)) {
            return invalid('exportImage', 'not an acceptable png');
          }
          return accept(target, request.images);
        }
        if ((format === 'pdf' || format === 'svg') && target.usable !== null) {
          for (const hash of imageHashesOf(request.pages)) {
            if (!target.usable.has(hash)) target.broken.add(hash);
          }
        }
        if (format === 'pdf') {
          const added = await deps.io.run('pdfAppend', { pages: request.pages });
          if (!added.ok) return added;
          target.received += count;
          return ok(null);
        }
        const files =
          format === 'dxf' && dxf !== null
            ? await deps.io.run('writeDxf', { pages: request.pages, options: dxf })
            : await deps.io.run('writeSvg', {
                pages: request.pages,
                images: imagesFor(target, request.pages),
              });
        return files.ok ? accept(target, files.value) : files;
      });
    },

    finish(request) {
      return step(request.token, async (target) => {
        const { target: format, pageCount } = target.request;
        if (target.received !== pageCount) {
          return invalid('exportPageCount', 'page count does not match');
        }
        if (format === 'pdf') {
          const pdf = await deps.io.run('pdfFinish', { bookmarks: request.bookmarks });
          if (!pdf.ok) return pdf;
          if (target.dead) return expired();
          const written = await write(target, target.paths[0] ?? '', pdf.value);
          if (!written.ok) return written;
        } else {
          if (request.bookmarks.length > 0) {
            return invalid('exportType', 'bookmarks are only allowed for pdf');
          }
          if (target.buffered !== null) {
            const written = await write(target, target.paths[0] ?? '', target.buffered);
            if (!written.ok) return written;
          }
        }
        const fileCount = target.written;
        const brokenImages = target.broken.size;
        await end(target);
        return ok(brokenImages === 0 ? { fileCount } : { fileCount, brokenImages });
      });
    },

    async abortAll() {
      generation++;
      if (job !== null) await end(job);
    },

    async cancel(token) {
      if (job?.token === token) await end(job);
      return ok(null);
    },
  };
}
