import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  ExportJobLimits,
  PdfLimits,
  type EcadResult,
  type ImageAsset,
  type Logger,
  type ReportCsvExportRequest,
  type ReportPdfExportRequest,
} from '@ecad/core/contracts';
import { serializeCsv } from '@ecad/io';
import { imageHashesOf } from '../images/imageService';
import { usableImages } from '../images/usableImages';
import type { MainIoClient } from '../worker/client';

export { reportDeflate } from '../worker/zlib';

/** Speichern-Dialoge der Berichte (Pfade bleiben in Main, ADR 0013/0033). */
export interface ReportFileDialogs {
  pickReportPdfPath(suggestedFileName: string): Promise<string | null>;
  pickReportCsvPath(suggestedFileName: string): Promise<string | null>;
}

export interface ReportFileSystem {
  writeBytes(path: string, content: Uint8Array): Promise<void>;
}

/** Liefert die Bytes der gebündelten Schrift oder wirft (fehlende Ressource). */
export type ReportFontLoader = () => Promise<Uint8Array>;

export interface ReportFiles {
  /**
   * Fehler: CANCELLED, VALIDATION_FAILED (`exportBusy`: ein PDF-Export läuft), SAVE_FAILED,
   * INTERNAL (Schrift fehlt, `workerFailed`).
   */
  exportPdf(request: ReportPdfExportRequest): Promise<EcadResult<null>>;
  /** Fehler: CANCELLED, VALIDATION_FAILED, SAVE_FAILED. */
  exportCsv(request: ReportCsvExportRequest): Promise<EcadResult<null>>;
}

/** Erzeugendes Programm in den PDF-Metadaten. */
export const ReportPdfCreator = 'ECAD Studio';

/** Relativ zum Main-Bundle (`out/main`), siehe electron.vite.config.ts. */
export const ReportFontRelativePath = 'fonts/NotoSans-Regular.ttf';

/** Lädt die Schrift aus den App-Ressourcen neben dem Main-Bundle (Dev und Build, auch aus asar). */
export function createBundledFontLoader(mainDir: string): ReportFontLoader {
  const path = join(mainDir, ReportFontRelativePath);
  let cached: Uint8Array | null = null;
  return async () => {
    if (cached === null) {
      const bytes = await readFile(path);
      if (bytes.length > PdfLimits.maxFontBytes) throw new Error('font too large');
      cached = new Uint8Array(bytes);
    }
    return cached;
  };
}

/** Schreibt in eine Temp-Datei im Zielordner und benennt sie um: ein Abbruch lässt das Ziel intakt. */
export async function writeBytesAtomic(path: string, content: Uint8Array): Promise<void> {
  const temp = join(dirname(path), `.${basename(path)}.${String(process.pid)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, content);
    await rename(temp, path);
  } catch (cause) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw cause;
  }
}

export const nodeReportFileSystem: ReportFileSystem = { writeBytes: writeBytesAtomic };

/** Dateiname mit Endung; der Vorschlag ist bereits vom Validator geprüft (sonst `report`). */
export function toReportFileName(suggestedName: string, extension: 'pdf' | 'csv'): string {
  const trimmed = suggestedName.trim();
  return `${trimmed.length > 0 ? trimmed : 'report'}.${extension}`;
}

function withExtension(path: string, extension: 'pdf' | 'csv'): string {
  return path.toLowerCase().endsWith(`.${extension}`) ? path : `${path}.${extension}`;
}

export function createReportFiles(deps: {
  readonly dialogs: ReportFileDialogs;
  readonly loadFont: ReportFontLoader;
  readonly fs?: ReportFileSystem;
  /** Das PDF wird im Worker erzeugt (ADR 0055). */
  readonly io: MainIoClient;
  /** Datum der PDF-Metadaten (ISO-8601) oder `null`; Standard: jetzt. */
  readonly now?: () => string | null;
  /** M15: vorhandene Bilder zu den Prüfsummen (fehlende: Rahmen mit Kreuz). */
  readonly images?: (hashes: readonly string[]) => Promise<EcadResult<readonly ImageAsset[]>>;
  readonly logger: Logger;
}): ReportFiles {
  const fs = deps.fs ?? nodeReportFileSystem;
  const now = deps.now ?? (() => new Date().toISOString());

  const save = async (
    bytes: Uint8Array,
    suggestedName: string,
    extension: 'pdf' | 'csv',
  ): Promise<EcadResult<null>> => {
    const name = toReportFileName(suggestedName, extension);
    const picked =
      extension === 'pdf'
        ? await deps.dialogs.pickReportPdfPath(name)
        : await deps.dialogs.pickReportCsvPath(name);
    if (picked === null) return err(ecadError('CANCELLED'));
    try {
      await fs.writeBytes(withExtension(picked, extension), bytes);
    } catch (cause) {
      deps.logger.warn('report export failed', { extension, cause });
      return err(ecadError('SAVE_FAILED', { reason: 'reportWrite' }, 'write failed'));
    }
    return ok(null);
  };

  /** In Schritten wie der Projektexport, damit Main nie das ganze Dokument auf einmal übergibt. */
  const buildPdf = async (
    request: ReportPdfExportRequest,
    font: Uint8Array,
  ): Promise<EcadResult<Uint8Array>> => {
    const release = deps.io.pdfSlot.tryAcquire();
    if (release === null) {
      return err(ecadError('VALIDATION_FAILED', { reason: 'exportBusy' }, 'pdf export running'));
    }
    let finished = false;
    try {
      // M15: Bilder der Seiten aus dem Projekt; Sprünge brauchen die Seiten in ihrer Folge.
      const hashes = imageHashesOf(request.pages);
      let images: readonly ImageAsset[] = [];
      if (hashes.length > 0 && deps.images !== undefined) {
        const assets = await deps.images(hashes);
        if (!assets.ok) return assets;
        const readable = await usableImages(deps.io, assets.value);
        if (!readable.ok) return readable;
        images = readable.value;
      }
      const linked = request.pages.some((page) => (page.links?.length ?? 0) > 0);
      const begun = await deps.io.run('pdfBegin', {
        metadata: {
          title: request.title,
          author: '',
          subject: request.title,
          creator: ReportPdfCreator,
          creationDate: now(),
        },
        font,
        ...(linked ? { pageIds: request.pages.map((page) => page.pageId) } : {}),
        ...(images.length === 0 ? {} : { images }),
      });
      if (!begun.ok) return begun;
      const step = ExportJobLimits.maxPagesPerAppend;
      for (let i = 0; i < request.pages.length; i += step) {
        const added = await deps.io.run('pdfAppend', { pages: request.pages.slice(i, i + step) });
        if (!added.ok) return added;
      }
      const pdf = await deps.io.run('pdfFinish', { bookmarks: request.bookmarks });
      finished = pdf.ok;
      return pdf;
    } finally {
      // Sonst gälte der Auftrag im Worker als offen, und die Ruhezeit liefe nie an.
      if (!finished) await deps.io.run('pdfAbort', null);
      release();
    }
  };

  return {
    async exportPdf(request) {
      let font: Uint8Array;
      try {
        font = await deps.loadFont();
      } catch (cause) {
        deps.logger.error('report font missing', { cause });
        return err(ecadError('INTERNAL', undefined, 'report font missing'));
      }
      const pdf = await buildPdf(request, font);
      if (!pdf.ok) return pdf;
      return save(pdf.value, request.suggestedName, 'pdf');
    },
    async exportCsv(request) {
      const csv = serializeCsv(request.table, request.dialect);
      if (!csv.ok) return csv;
      return save(csv.value, request.suggestedName, 'csv');
    },
  };
}
