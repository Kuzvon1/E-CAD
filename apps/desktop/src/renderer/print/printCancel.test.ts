// M15-Review W2: „Abbrechen“ wirkt auch, während Main schon druckt.
import { describe, expect, it, vi } from 'vitest';
import { ecadError, err, ok } from '@ecad/core';
import type { EcadPrintApi, PageDisplayList } from '@ecad/core/contracts';
import { runPrint, type PrintRequest } from './printJob';

const request = {
  jobs: [{ paper: 'A4', orientation: 'landscape', sheets: [{ index: 0 }] }],
  target: { type: 'printer', printerName: 'P', color: true, copies: 1, duplex: 'simplex' },
  build: () => ({ items: [] }) as unknown as PageDisplayList,
  imageHashes: [],
} as unknown as PrintRequest;

function setup() {
  let finish: (value: Awaited<ReturnType<EcadPrintApi['finishPrint']>>) => void = () => undefined;
  const cancelPrint = vi.fn<EcadPrintApi['cancelPrint']>(() => {
    finish(err(ecadError('CANCELLED', { count: 3 })));
    return Promise.resolve(ok(null));
  });
  const finishPrint = vi.fn<EcadPrintApi['finishPrint']>(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const api = {
    beginPrint: () => Promise.resolve(ok({ token: 't' })),
    appendPrint: () => Promise.resolve(ok(null)),
    finishPrint,
    cancelPrint,
  } as unknown as EcadPrintApi;
  return { api, cancelPrint, finishPrint };
}

describe('Drucken abbrechen', () => {
  it('bricht während finishPrint sofort ab und nennt die gesendeten Blätter', async () => {
    const h = setup();
    const controller = new AbortController();
    const running = runPrint(h.api, request, {
      isCancelled: () => controller.signal.aborted,
      signal: controller.signal,
      onProgress: () => undefined,
    });
    await vi.waitFor(() => {
      expect(h.finishPrint).toHaveBeenCalled();
    });
    controller.abort();
    expect(h.cancelPrint).toHaveBeenCalledWith({ token: 't' });
    expect(await running).toEqual({ status: 'cancelled', printedSheets: 3 });
  });

  it('meldet einen Abbruch während des Anfügens als Abbruch, nicht als Fehler', async () => {
    const h = setup();
    const controller = new AbortController();
    const api = {
      ...h.api,
      appendPrint: () => {
        controller.abort();
        return Promise.resolve(err(ecadError('VALIDATION_FAILED', { reason: 'exportExpired' })));
      },
    } as unknown as EcadPrintApi;
    expect(
      await runPrint(api, request, {
        isCancelled: () => controller.signal.aborted,
        signal: controller.signal,
        onProgress: () => undefined,
      }),
    ).toEqual({ status: 'cancelled' });
  });
});
