import { ecadError } from '@ecad/core';
import {
  ExportJobLimits,
  type DxfWriteOptions,
  type EcadError,
  type EcadExchangeApi,
  type ExportTarget,
  type PageDisplayList,
  type PdfBookmark,
  type PngResolution,
} from '@ecad/core/contracts';
import { countDxfOmittedImages } from '@ecad/io';
import type { ExportSheet } from './exportSheets';

/** Ein Exportauftrag, vollständig beim Start festgelegt. */
export interface ExportJob {
  readonly target: ExportTarget;
  readonly title: string;
  readonly suggestedName: string;
  readonly sheets: readonly ExportSheet[];
  /** Nur bei `pdf`. */
  readonly bookmarks: readonly PdfBookmark[];
  /** Nur bei `dxf`. */
  readonly dxf: DxfWriteOptions | null;
  /** Nur bei `png`. */
  readonly dpi: PngResolution | null;
  /** M15: Bilder des Projekts; Main hält ihre Daten für PDF und SVG fest. */
  readonly imageHashes?: readonly string[];
}

export type ExportOutcome =
  /** `omittedImages`: Bilder, die im DXF fehlen (M15). */
  /** `brokenImages`: Bilder, an deren Stelle der Rahmen mit Kreuz steht. */
  | {
      readonly status: 'done';
      readonly fileCount: number;
      readonly omittedImages?: number;
      readonly brokenImages?: number;
    }
  /** `writtenCount`: schon geschriebene Dateien, die liegen bleiben (Seiten in einen Ordner). */
  | { readonly status: 'cancelled'; readonly writtenCount: number }
  | { readonly status: 'error'; readonly error: EcadError };

export interface ExportRunOptions {
  readonly isCancelled: () => boolean;
  readonly onProgress: (done: number, total: number) => void;
  /** Zeichnet eine Seite als PNG (nur Ziel `png`). */
  readonly renderPng?: (page: PageDisplayList, dpi: PngResolution) => Promise<Uint8Array>;
  /** Gibt die Oberfläche frei. */
  readonly pause?: () => Promise<void>;
}

const nextTask = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

const commandCount = (page: PageDisplayList): number =>
  page.items.reduce((sum, item) => sum + item.commands.length, 0);

/** `begin` → `append` in Stücken → `finish`; bei Abbruch oder Fehler `cancel`. */
export async function runExportJob(
  api: EcadExchangeApi,
  job: ExportJob,
  options: ExportRunOptions,
): Promise<ExportOutcome> {
  const { isCancelled, onProgress, pause = nextTask } = options;
  const total = job.sheets.length;
  // Vor Dialog und Arbeit: Main wiese den Auftrag nur als „ungültig“ ab.
  if (total > ExportJobLimits.maxPages) {
    return {
      status: 'error',
      error: ecadError('VALIDATION_FAILED', {
        reason: 'exportTooManyPages',
        count: total,
        limit: ExportJobLimits.maxPages,
      }),
    };
  }
  // M15: Sprünge brauchen die Seiten in Ausgabefolge, schon bevor die erste gebaut ist.
  const pageIds = job.sheets.flatMap((s) => (s.linkId === undefined ? [] : [s.linkId]));
  const begun = await api.exportBegin({
    target: job.target,
    pageCount: total,
    title: job.title,
    suggestedName: job.suggestedName,
    fileNames: job.target === 'pdf' ? [] : job.sheets.map((s) => s.fileName),
    dxf: job.dxf,
    ...((job.target === 'pdf' || job.target === 'svg') && (job.imageHashes?.length ?? 0) > 0
      ? { imageHashes: job.imageHashes }
      : {}),
    ...(job.target === 'pdf' && pageIds.length === total && total > 0 ? { pageIds } : {}),
  });
  if (!begun.ok) {
    return begun.error.code === 'CANCELLED'
      ? { status: 'cancelled', writtenCount: 0 }
      : { status: 'error', error: begun.error };
  }
  const { token } = begun.value;
  const abort = async (outcome: ExportOutcome): Promise<ExportOutcome> => {
    await api.exportCancel(token);
    return outcome;
  };
  let done = 0;
  let omittedImages = 0;
  // Mehrere Bild- oder DXF-Seiten schreibt Main sofort; PDF und Einzeldatei erst am Ende.
  const cancelled = (): Promise<ExportOutcome> =>
    abort({ status: 'cancelled', writtenCount: job.target !== 'pdf' && total > 1 ? done : 0 });
  try {
    let carried: PageDisplayList | null = null;
    onProgress(0, total);
    while (done < total) {
      await pause();
      if (isCancelled()) return await cancelled();
      let appended: Awaited<ReturnType<EcadExchangeApi['exportAppend']>>;
      let count = 1;
      if (job.target === 'png') {
        const sheet = job.sheets[done];
        if (sheet === undefined || job.dpi === null || options.renderPng === undefined) {
          return await abort({ status: 'error', error: ecadError('INTERNAL') });
        }
        const image = await options.renderPng(sheet.build(), job.dpi);
        if (isCancelled()) return await cancelled();
        appended = await api.exportAppend({ token, type: 'png', images: [image] });
      } else {
        const pages: PageDisplayList[] = [];
        let commands = 0;
        while (pages.length < ExportJobLimits.maxPagesPerAppend && done + pages.length < total) {
          const page: PageDisplayList | undefined =
            carried ?? job.sheets[done + pages.length]?.build();
          carried = null;
          if (page === undefined) break;
          const size = commandCount(page);
          if (pages.length > 0 && commands + size > ExportJobLimits.maxCommandsPerAppend) {
            carried = page;
            break;
          }
          commands += size;
          pages.push(page);
        }
        count = pages.length;
        if (job.target === 'dxf') omittedImages += countDxfOmittedImages(pages);
        appended = await api.exportAppend({ token, type: 'pages', pages });
      }
      if (!appended.ok) return await abort({ status: 'error', error: appended.error });
      done += count;
      onProgress(done, total);
    }
    await pause();
    if (isCancelled()) return await cancelled();
    const finished = await api.exportFinish({
      token,
      bookmarks: job.target === 'pdf' ? job.bookmarks : [],
    });
    if (!finished.ok) return await abort({ status: 'error', error: finished.error });
    const { fileCount, brokenImages } = finished.value;
    return {
      status: 'done',
      fileCount,
      ...(brokenImages === undefined ? {} : { brokenImages }),
      ...(omittedImages === 0 ? {} : { omittedImages }),
    };
  } catch (cause) {
    return await abort({
      status: 'error',
      error: ecadError('INTERNAL', undefined, cause instanceof Error ? cause.message : ''),
    });
  }
}
