import { ecadError, err, ok } from '@ecad/core';
import {
  ExportJobLimits,
  type EcadExchangeApi,
  type EcadResult,
  type PageDisplayList,
  type ReportPdfExportRequest,
} from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { runExportJob, type ExportJob } from './exportJob';
import { freshReportPages } from './freshReportPages';
import { PiecewisePdfFrom, withPiecewisePdf } from './piecewisePdf';

const page: PageDisplayList = {
  pageId: 'p',
  sheetWidth: 42000,
  sheetHeight: 29700,
  items: [],
};

const request = (count: number): ReportPdfExportRequest => ({
  title: 'T',
  suggestedName: 't',
  pages: Array.from({ length: count }, () => page),
  bookmarks: [{ title: 'a', pageIndex: 0 }],
});

function fakeExchange() {
  return {
    exportBegin: vi.fn((_request: unknown) => Promise.resolve(ok({ token: 'x' }))),
    exportAppend: vi.fn((_request: unknown) => Promise.resolve(ok(null))),
    exportFinish: vi.fn((_request: unknown) => Promise.resolve(ok({ fileCount: 1 }))),
    exportCancel: vi.fn((_token: unknown) => Promise.resolve(ok(null))),
  };
}

const apiWith = (exchange: ReturnType<typeof fakeExchange>) => {
  const exportPdf = vi.fn((_request: ReportPdfExportRequest): Promise<EcadResult<null>> =>
    Promise.resolve(ok(null)),
  );
  return {
    exportPdf,
    api: withPiecewisePdf({
      reports: { exportPdf, exportCsv: vi.fn() },
      exchange: exchange as unknown as EcadExchangeApi,
    }),
  };
};

describe('Berichts-PDF in Stücken', () => {
  it('kleine Aufträge gehen wie bisher in einer Anfrage', async () => {
    const exchange = fakeExchange();
    const { api, exportPdf } = apiWith(exchange);
    await api.reports.exportPdf(request(PiecewisePdfFrom));
    expect(exportPdf).toHaveBeenCalledTimes(1);
    expect(exchange.exportBegin).not.toHaveBeenCalled();
  });

  it('große laufen als Auftrag mit allen Seiten und Lesezeichen', async () => {
    const exchange = fakeExchange();
    const { api, exportPdf } = apiWith(exchange);
    expect(await api.reports.exportPdf(request(PiecewisePdfFrom + 1))).toEqual(ok(null));
    expect(exportPdf).not.toHaveBeenCalled();
    expect(exchange.exportAppend).toHaveBeenCalledTimes(
      Math.ceil((PiecewisePdfFrom + 1) / ExportJobLimits.maxPagesPerAppend),
    );
    expect(exchange.exportFinish).toHaveBeenCalledWith({
      token: 'x',
      bookmarks: [{ title: 'a', pageIndex: 0 }],
    });
  });

  it('Abbruch im Speicherdialog und Fehler kommen als Ergebnis an', async () => {
    const exchange = fakeExchange();
    exchange.exportBegin.mockResolvedValue(err(ecadError('CANCELLED')) as never);
    const { api } = apiWith(exchange);
    const result = await api.reports.exportPdf(request(PiecewisePdfFrom + 1));
    expect(result.ok ? '' : result.error.code).toBe('CANCELLED');
  });
});

describe('Grenze der Blätter', () => {
  const job = (count: number): ExportJob => ({
    target: 'pdf',
    title: 'T',
    suggestedName: 't',
    sheets: Array.from({ length: count }, () => ({
      pageId: null,
      label: '',
      fileName: '',
      size: { width: 1, height: 1 },
      build: () => page,
    })),
    bookmarks: [],
    dxf: null,
    dpi: null,
  });
  const run = (count: number, exchange = fakeExchange()) =>
    runExportJob(exchange as unknown as EcadExchangeApi, job(count), {
      isCancelled: () => false,
      onProgress: () => undefined,
      pause: () => Promise.resolve(),
    });

  it('lässt das Lastprojekt mit Reserve durch', async () => {
    expect(ExportJobLimits.maxPages).toBe(20_000);
    expect(await run(8502)).toEqual({ status: 'done', fileCount: 1 });
  });

  it('nennt darüber Zahl und Grenze, ohne einen Auftrag zu beginnen', async () => {
    const exchange = fakeExchange();
    const outcome = await run(ExportJobLimits.maxPages + 1, exchange);
    expect(outcome).toMatchObject({
      status: 'error',
      error: { params: { reason: 'exportTooManyPages', count: 20_001, limit: 20_000 } },
    });
    expect(exchange.exportBegin).not.toHaveBeenCalled();
  });
});

describe('Berichtsseiten in Stücken', () => {
  it('wartet, bis der Dienst fertig ist', async () => {
    let left = 3;
    const set = { order: { entries: [] }, pages: new Map() };
    const refresh = vi.fn();
    const result = await freshReportPages({
      refresh,
      get stale() {
        return left-- > 0;
      },
      getSnapshot: () => ({ set, state: null, revision: 1 }),
    });
    expect(refresh).toHaveBeenCalledWith(true);
    expect(result).toBe(set);
    expect(left).toBeLessThan(0);
  });
});
