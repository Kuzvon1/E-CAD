/** M15 T8, Druckauftrag im Renderer: Angaben im Dialog, Reihenfolge der Blätter, Abbruch und Fehler. */
import { ecadError, err, ok, planPrint } from '@ecad/core';
import type { EcadPrintApi, PageDisplayList } from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { runPrint } from './printJob';
import { paperUse, shrinkRange } from './printPlan';

const a3 = { width: 42_000, height: 29_700 };
const a4 = { width: 21_000, height: 29_700 };

describe('Angaben im Dialog', () => {
  it('Bogen je Papier, mit Exemplaren und beidseitig', () => {
    const jobs = planPrint([a3, a3, a3, a4], { mode: 'actual', paper: 'A4' });
    expect(paperUse(jobs, 2, 'simplex')).toEqual([
      { paper: 'A3', orientation: 'landscape', sheets: 6 },
      { paper: 'A4', orientation: 'portrait', sheets: 2 },
    ]);
    expect(paperUse(jobs, 1, 'longEdge').map((u) => u.sheets)).toEqual([2, 1]);
  });

  it('Maßstab: wirkliche Größe wird nie verkleinert, A3 auf A4 schon', () => {
    expect(shrinkRange(planPrint([a3], { mode: 'actual', paper: 'A4' }))).toBeNull();
    expect(shrinkRange(planPrint([a3, a4], { mode: 'fit', paper: 'A4' }))).toEqual({
      min: 67.3,
      max: 95.2,
    });
    expect(shrinkRange(planPrint([a4], { mode: 'fit', paper: 'A3' }))).toBeNull();
  });
});

const page = (id: string): PageDisplayList => ({
  pageId: id,
  sheetWidth: 42_000,
  sheetHeight: 29_700,
  items: [],
});

function api(overrides: Partial<EcadPrintApi> = {}) {
  const appended: string[] = [];
  const cancel = vi.fn(() => Promise.resolve(ok(null)));
  const value: EcadPrintApi = {
    listPrinters: () => Promise.resolve(ok([])),
    beginPrint: () => Promise.resolve(ok({ token: 't' })),
    appendPrint: ({ pages }) => {
      appended.push(...pages.map((p) => p.pageId));
      return Promise.resolve(ok(null));
    },
    finishPrint: () => Promise.resolve(ok({ printedSheets: appended.length })),
    cancelPrint: cancel,
    ...overrides,
  };
  return { value, appended, cancel };
}

const request = {
  jobs: planPrint([a3, a4, a3], { mode: 'actual', paper: 'A4' }),
  target: { type: 'file', suggestedName: 'x' } as const,
  build: (i: number) => page(String(i)),
  imageHashes: [],
};
const options = { isCancelled: () => false, onProgress: () => undefined };

describe('runPrint', () => {
  it('schickt die Blätter in der Reihenfolge der Aufträge', async () => {
    const h = api();
    expect(await runPrint(h.value, request, options)).toEqual({
      status: 'done',
      printedSheets: 3,
    });
    expect(h.appended).toEqual(['0', '1', '2']);
    expect(h.cancel).not.toHaveBeenCalled();
  });

  it('Abbruch und Fehler beenden den Auftrag in Main', async () => {
    const cancelled = api();
    expect(
      await runPrint(cancelled.value, request, { ...options, isCancelled: () => true }),
    ).toEqual({ status: 'cancelled' });
    expect(cancelled.cancel).toHaveBeenCalledOnce();
    const failed = api({ appendPrint: () => Promise.resolve(err(ecadError('INTERNAL'))) });
    expect((await runPrint(failed.value, request, options)).status).toBe('error');
    expect(failed.cancel).toHaveBeenCalledOnce();
  });

  it('abgebrochener Speichern-Dialog ist kein Fehler', async () => {
    const h = api({ beginPrint: () => Promise.resolve(err(ecadError('CANCELLED'))) });
    expect(await runPrint(h.value, request, options)).toEqual({ status: 'cancelled' });
  });
});
