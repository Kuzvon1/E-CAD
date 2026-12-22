import type { IoWorkerRequest, IoWorkerResponse } from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { createArticleImport } from '../articles/articleImport';
import { createLogger, createMemorySink } from '../logging/logger';
import { createReportFiles } from '../reports/reportFiles';
import { createIoWorkerClient, type WorkerLike } from './client';
import { createIoTaskHandler, transferableResult } from './tasks';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'io' });

describe('Aufgaben des Workers', () => {
  it('eine geworfene Ausnahme wird zum Fehlerwert, PDF ohne begin ebenso', () => {
    const handle = createIoTaskHandler();
    const broken = { id: 1, task: 'writeSvg', input: { pages: null } };
    expect(handle(broken as unknown as IoWorkerRequest)).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
    expect(handle({ id: 2, task: 'pdfAppend', input: { pages: [] } })).toMatchObject({
      ok: false,
    });
  });

  it('überträgt ganze Puffer und kopiert Ausschnitte vorher', () => {
    const whole = new Uint8Array([1, 2, 3]);
    const part = new Uint8Array([0, 4, 5, 0]).subarray(1, 3);
    const { result, transfer } = transferableResult({ ok: true, value: [whole, part] });
    expect(transfer).toHaveLength(2);
    expect(transfer[0]).toBe(whole.buffer);
    expect(transfer.map((b) => b.byteLength)).toEqual([3, 2]);
    expect(result).toEqual({ ok: true, value: [whole, new Uint8Array([4, 5])] });
  });

  it('Ausfall des Workers beim Artikelimport ist kein „Datei unlesbar“', async () => {
    const failure = {
      ok: false as const,
      error: {
        code: 'INTERNAL' as const,
        messageKey: 'errors.INTERNAL',
        params: { reason: 'workerFailed' },
      },
    };
    const imports = createArticleImport({
      io: { ...createInlineIoClient(), run: () => Promise.resolve(failure) },
      library: { getByKeys: () => failure, upsert: () => failure },
      dialogs: { pickArticleImportPath: () => Promise.resolve('a.csv') },
      fs: {
        fileSize: () => Promise.resolve(3),
        readBytes: () => Promise.resolve(new Uint8Array([97, 59, 98])),
      },
      language: () => 'de',
      logger,
    });
    expect(await imports.open()).toEqual(failure);
  });

  it('N5: nach einem Fehler in pdfAppend geht der Worker in die Ruhezeit', async () => {
    const terminate = vi.fn(() => Promise.resolve());
    const tasks: string[] = [];
    let reply: (response: IoWorkerResponse) => void = () => undefined;
    const worker: WorkerLike = {
      postMessage: (value) => {
        const { id, task } = value as IoWorkerRequest;
        tasks.push(task);
        const result =
          task === 'pdfAppend'
            ? { ok: false as const, error: { code: 'INTERNAL' as const, messageKey: 'x' } }
            : { ok: true as const, value: null };
        queueMicrotask(() => {
          reply({ id, result });
        });
      },
      on: (event: string, listener: unknown) => {
        if (event === 'message') reply = listener as typeof reply;
      },
      terminate,
    };
    const io = createIoWorkerClient({ spawn: () => worker, logger, idleMs: 10 });
    const reports = createReportFiles({
      io,
      dialogs: {
        pickReportPdfPath: () => Promise.resolve(null),
        pickReportCsvPath: () => Promise.resolve(null),
      },
      loadFont: () => Promise.resolve(new Uint8Array(1)),
      logger,
    });
    const page = { pageId: 'p', sheetWidth: 1, sheetHeight: 1, items: [] };
    const request = { pages: [page], title: 'x', bookmarks: [], suggestedName: 'x' };
    expect((await reports.exportPdf(request)).ok).toBe(false);
    expect(tasks).toEqual(['pdfBegin', 'pdfAppend', 'pdfAbort']);
    await new Promise((done) => setTimeout(done, 50));
    expect(terminate).toHaveBeenCalledOnce();
    expect(io.pdfSlot.tryAcquire()).not.toBeNull();
  });

  it('Berichts-PDF während eines laufenden PDF-Exports: exportBusy', async () => {
    const io = createInlineIoClient();
    io.pdfSlot.tryAcquire();
    const reports = createReportFiles({
      io,
      dialogs: {
        pickReportPdfPath: () => Promise.resolve(null),
        pickReportCsvPath: () => Promise.resolve(null),
      },
      loadFont: () => Promise.resolve(new Uint8Array(1)),
      logger,
    });
    expect(
      await reports.exportPdf({ pages: [], title: 'x', bookmarks: [], suggestedName: 'x' }),
    ).toMatchObject({ ok: false, error: { params: { reason: 'exportBusy' } } });
  });
});

describe('readPlc: Profil am Inhalt (ADR 0057)', () => {
  const read = (xml: string) =>
    createIoTaskHandler()({
      id: 1,
      task: 'readPlc',
      input: { bytes: new TextEncoder().encode(xml), format: 'aml' },
    });

  it('fremde AML-Datei ohne Rollen der Empfehlung: foreignLibrary', () => {
    const r = read('<?xml version="1.0"?><CAEXFile SchemaVersion="2.15" FileName="x.aml"/>');
    expect(r).toMatchObject({
      ok: true,
      value: { ok: false, problems: [{ code: 'foreignLibrary' }] },
    });
  });
});
