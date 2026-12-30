/**
 * Berichts-PDF mit vielen Blättern: statt einer Anfrage `report:export-pdf`, bei der Main alle Seiten am Stück
 * prüft, läuft es als Exportauftrag in Stücken (ADR 0051). Die Datei ist dieselbe.
 */
import { ecadError, err, ok } from '@ecad/core';
import type { EcadReportApi, EcadExchangeApi, ReportPdfExportRequest } from '@ecad/core/contracts';
import { pageImageRefs } from './exportImages';
import { runExportJob } from './exportJob';

/** Bis hierher genügt eine Anfrage (Main steht dabei nur wenige Millisekunden). */
export const PiecewisePdfFrom = 200;

export interface PiecewiseApi {
  readonly reports?: EcadReportApi | undefined;
  readonly exchange?: EcadExchangeApi | undefined;
}

async function exportInPieces(api: EcadExchangeApi, request: ReportPdfExportRequest) {
  const outcome = await runExportJob(
    api,
    {
      target: 'pdf',
      title: request.title,
      suggestedName: request.suggestedName,
      sheets: request.pages.map((page) => ({
        pageId: null,
        linkId: page.pageId,
        label: '',
        fileName: '',
        size: { width: page.sheetWidth, height: page.sheetHeight },
        build: () => page,
      })),
      bookmarks: request.bookmarks,
      dxf: null,
      dpi: null,
      imageHashes: pageImageRefs(request.pages).map((ref) => ref.hash),
    },
    { isCancelled: () => false, onProgress: () => undefined },
  );
  if (outcome.status === 'done') return ok(null);
  return err(outcome.status === 'cancelled' ? ecadError('CANCELLED') : outcome.error);
}

/**
 * Dieselbe API; nur `reports.exportPdf` teilt große Aufträge auf. `reports` und `exchange` gibt es erst ab M5
 * bzw. M9; fehlt eines, bleibt alles wie es ist.
 */
export function withPiecewisePdf<T extends object>(api: T): T {
  const { reports, exchange } = api as PiecewiseApi;
  if (reports === undefined || exchange === undefined) return api;
  return {
    ...api,
    reports: {
      ...reports,
      exportPdf: (request: ReportPdfExportRequest) =>
        request.pages.length > PiecewisePdfFrom
          ? exportInPieces(exchange, request)
          : reports.exportPdf(request),
    },
  };
}
