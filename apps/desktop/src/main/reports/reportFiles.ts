import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { ecadError, err, ok } from '@ecad/core';
import {
  PdfLimits,
  type DeflateFunction,
  type EcadResult,
  type Logger,
  type ReportCsvExportRequest,
  type ReportPdfExportRequest,
} from '@ecad/core/contracts';
import { serializeCsv, writePdf } from '@ecad/io';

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
  /** Fehler: CANCELLED, VALIDATION_FAILED, SAVE_FAILED, INTERNAL (Schrift fehlt). */
  exportPdf(request: ReportPdfExportRequest): Promise<EcadResult<null>>;
  /** Fehler: CANCELLED, VALIDATION_FAILED, SAVE_FAILED. */
  exportCsv(request: ReportCsvExportRequest): Promise<EcadResult<null>>;
}

/** Feste Kompressionsstufe (ADR 0033, Nachtrag T3). */
export const reportDeflate: DeflateFunction = (d) => new Uint8Array(deflateSync(d, { level: 6 }));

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
  readonly deflate?: DeflateFunction | null;
  /** Datum der PDF-Metadaten (ISO-8601) oder `null`; Standard: jetzt. */
  readonly now?: () => string | null;
  readonly logger: Logger;
}): ReportFiles {
  const fs = deps.fs ?? nodeReportFileSystem;
  const deflate = deps.deflate === undefined ? reportDeflate : deps.deflate;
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

  return {
    async exportPdf(request) {
      let font: Uint8Array;
      try {
        font = await deps.loadFont();
      } catch (cause) {
        deps.logger.error('report font missing', { cause });
        return err(ecadError('INTERNAL', undefined, 'report font missing'));
      }
      const pdf = writePdf({
        pages: request.pages,
        metadata: {
          title: request.title,
          author: '',
          subject: request.title,
          creator: ReportPdfCreator,
          creationDate: now(),
        },
        font: { bytes: font },
        subsetFont: true,
        deflate,
        bookmarks: request.bookmarks,
      });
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
