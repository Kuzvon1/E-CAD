/** M15 T5: Druckauftrag mit ersetztem Drucker. Kein Test schickt etwas an einen Drucker oder öffnet ein Fenster. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planPrint } from '@ecad/core';
import type {
  ImageAsset,
  PageDisplayList,
  PrintBackend,
  PrintIpcInvokeMap,
  PrintTarget,
} from '@ecad/core/contracts';
import { samplePng } from '@ecad/core/test-support';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { outputRequestValidators } from '../src/main/ipc/outputValidators';
import { combinePrintDocuments } from '../src/main/printing/printDocuments';
import { printFile, printResponse, type PrintContent } from '../src/main/printing/printFiles';
import { createPrintJobs } from '../src/main/printing/printJobs';
import { createInlineIoClient } from './fakes/inlineIoClient';
import { logger, reasonOf, value } from './m15MainHelpers';

const dir = mkdtempSync(join(tmpdir(), 'ecad-print-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const image = samplePng(1);
const A4 = { width: 21_000, height: 29_700 };
const A3 = { width: 42_000, height: 29_700 };

function page(size: { width: number; height: number }, withImage = false): PageDisplayList {
  return {
    pageId: 'p',
    sheetWidth: size.width,
    sheetHeight: size.height,
    items: withImage
      ? [
          {
            source: { type: 'frame' },
            layerId: null,
            bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
            commands: [
              {
                op: 'image',
                x: 0,
                y: 0,
                width: 100,
                height: 100,
                quarterTurns: 0,
                mirrored: false,
                image: image.ref,
              },
            ],
          },
        ]
      : [],
  };
}

const printer: PrintTarget = {
  type: 'printer',
  printerName: 'Testdrucker',
  copies: 2,
  color: false,
  duplex: 'simplex',
};
const file: PrintTarget = { type: 'file', suggestedName: 'plan' };

function setup(options: { assets?: readonly ImageAsset[]; ttlMs?: number } = {}) {
  const sent: { paper: string; html: string; image: Uint8Array | null; copies: number }[] = [];
  const pdfs: string[] = [];
  const print = vi.fn<PrintBackend['print']>((job, html, images, target) => {
    sent.push({ paper: job.paper, html, image: images(image.ref.hash), copies: target.copies });
    return Promise.resolve({ ok: true, value: null });
  });
  const backend: PrintBackend = {
    printers: () => Promise.resolve([{ name: 'Testdrucker', displayName: 'Testdrucker' }]),
    print,
    toPdf: vi.fn<PrintBackend['toPdf']>((_job, html) => {
      pdfs.push(html);
      return Promise.resolve({ ok: true, value: new TextEncoder().encode('%PDF-test') });
    }),
  };
  const target = join(dir, `${String(Math.random()).slice(2)}.pdf`);
  const images = vi.fn(() =>
    Promise.resolve({ ok: true as const, value: options.assets ?? [image] }),
  );
  const jobs = createPrintJobs({
    backend: () => backend,
    dialogs: { pickPrintFilePath: () => Promise.resolve(target) },
    io: createInlineIoClient(),
    images,
    logger,
    ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
  });
  return { jobs, backend, print, sent, pdfs, target, images };
}

const request = (
  sizes: readonly { width: number; height: number }[],
  target: PrintTarget,
): PrintIpcInvokeMap['print:begin']['request'] => ({
  jobs: planPrint(sizes, { mode: 'actual', paper: 'A4' }),
  target,
  imageHashes: [image.ref.hash],
});

describe('Druckauftrag', () => {
  it('erst finish gibt je Auftrag ein Dokument an den Drucker, mit den Bildern von begin', async () => {
    const t = setup();
    const { token } = value(await t.jobs.begin(request([A4, A3], printer)));
    value(await t.jobs.append({ token, pages: [page(A4, true)] }));
    value(await t.jobs.append({ token, pages: [page(A3)] }));
    expect(t.sent).toEqual([]);
    expect(value(await t.jobs.finish(token))).toEqual({ printedSheets: 2 });
    expect(t.sent.map((s) => [s.paper, s.copies])).toEqual([
      ['A4', 2],
      ['A3', 2],
    ]);
    expect(t.sent[0]?.image).toEqual(image.bytes);
    expect(t.sent[0]?.html).toContain(`image/${image.ref.hash}`);
    expect(t.sent[1]?.html).toContain('@page { size: 420mm 297mm; margin: 0; }');
    expect(reasonOf(await t.jobs.finish(token))).toBe('exportExpired');
  });

  it('Datei: mehrere Papiere werden ein Dokument mit benannten Seiten, atomar geschrieben', async () => {
    const t = setup();
    const { token } = value(await t.jobs.begin(request([A4, A3, A4], file)));
    value(await t.jobs.append({ token, pages: [page(A4), page(A3), page(A4)] }));
    expect(value(await t.jobs.finish(token))).toEqual({ printedSheets: 3 });
    expect(readFileSync(t.target, 'utf8')).toBe('%PDF-test');
    const [html = ''] = t.pdfs;
    expect(t.pdfs).toHaveLength(1);
    expect(html.match(/<section class="p[01]">/g)).toEqual([
      '<section class="p0">',
      '<section class="p1">',
      '<section class="p0">',
    ]);
    expect(html).toContain('@page p1 { size: 420mm 297mm; margin: 0; }');
    expect(html.match(/<\/html>/g)).toHaveLength(1);
    expect(t.sent).toEqual([]);
  });

  it('ein Dokument bleibt unverändert; ohne Gerüst wird abgebrochen', () => {
    const job = planPrint([A4], { mode: 'actual', paper: 'A4' })[0];
    if (job === undefined) throw new Error('plan');
    expect(combinePrintDocuments([{ job, html: 'x' }])).toBe('x');
    expect(() =>
      combinePrintDocuments([
        { job, html: 'x' },
        { job, html: 'y' },
      ]),
    ).toThrow();
  });

  it('unbekannter Drucker, zweiter Auftrag, falsche Blattzahl', async () => {
    const t = setup();
    expect(reasonOf(await t.jobs.begin(request([A4], { ...printer, printerName: 'fremd' })))).toBe(
      'printerUnknown',
    );
    const { token } = value(await t.jobs.begin(request([A4], printer)));
    expect(reasonOf(await t.jobs.begin(request([A4], printer)))).toBe('exportBusy');
    expect(reasonOf(await t.jobs.append({ token, pages: [page(A4), page(A4)] }))).toBe(
      'exportPageCount',
    );
    expect(reasonOf(await t.jobs.finish(token))).toBe('exportExpired');
    const next = value(await t.jobs.begin(request([A4, A4], printer)));
    value(await t.jobs.append({ token: next.token, pages: [page(A4)] }));
    expect(reasonOf(await t.jobs.finish(next.token))).toBe('exportPageCount');
    expect(t.sent).toEqual([]);
  });

  it('Abbruch, Fensterabsturz und Ablauf beenden das Token; danach geht nichts hinaus', async () => {
    for (const stop of ['cancel', 'abortAll', 'expire'] as const) {
      const t = setup(stop === 'expire' ? { ttlMs: 20 } : {});
      const { token } = value(await t.jobs.begin(request([A4], printer)));
      value(await t.jobs.append({ token, pages: [page(A4)] }));
      if (stop === 'cancel') value(await t.jobs.cancel(token));
      else if (stop === 'abortAll') await t.jobs.abortAll();
      else await new Promise((done) => setTimeout(done, 80));
      expect(reasonOf(await t.jobs.finish(token))).toBe('exportExpired');
      expect(t.sent).toEqual([]);
      // Der Platz ist wieder frei.
      value(await t.jobs.begin(request([A4], printer)));
      await t.jobs.abortAll();
    }
  });

  it('Neuladen während begin legt keinen Auftrag an', async () => {
    const t = setup();
    const begun = t.jobs.begin(request([A4], printer));
    await t.jobs.abortAll();
    expect(reasonOf(await begun)).toBe('CANCELLED');
  });

  it('Abbruch während des Druckens schickt keinen weiteren Auftrag', async () => {
    const t = setup();
    const { token } = value(await t.jobs.begin(request([A4, A3], printer)));
    value(await t.jobs.append({ token, pages: [page(A4), page(A3)] }));
    t.print.mockImplementationOnce(async () => {
      await t.jobs.cancel(token);
      return { ok: true, value: null };
    });
    expect(reasonOf(await t.jobs.finish(token))).toBe('CANCELLED');
    expect(t.print).toHaveBeenCalledTimes(1);
  });

  it('ohne Drucker und bei Fehler der Liste: leere Liste', async () => {
    const t = setup();
    t.backend.printers = () => Promise.reject(new Error('spooler'));
    expect(value(await t.jobs.printers())).toEqual([]);
  });
});

describe('Sitzung des Druckfensters', () => {
  const content: PrintContent = {
    html: '<!DOCTYPE html>',
    font: new Uint8Array([1]),
    images: (hash) => (hash === image.ref.hash ? image.bytes : null),
  };

  it('liefert nur Dokument, Schrift und die Bilder des Auftrags', async () => {
    for (const url of ['index.html', 'font.ttf', `image/${image.ref.hash}`]) {
      const response = printResponse(content, { method: 'GET', url: `app://ecad/${url}` });
      expect(response.status, url).toBe(200);
      expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    }
    for (const url of [
      'app://ecad/assets/index.js',
      'app://ecad/index.html?x=1',
      'app://ecad/image/../index.html',
      `app://ecad/image/${'0'.repeat(64)}`,
      'app://ecad/image/con',
      'app://anders/index.html',
      'https://example.invalid/',
      'file:///C:/x',
      'data:text/html,x',
    ]) {
      expect(printFile(content, url), url).toBeNull();
    }
    expect(printFile(null, 'app://ecad/index.html')).toBeNull();
    expect(printResponse(content, { method: 'POST', url: 'app://ecad/index.html' }).status).toBe(
      405,
    );
    await Promise.resolve();
  });
});

describe('Prüfer print:*', () => {
  const check = (channel: 'print:begin' | 'print:append', payload: unknown) =>
    outputRequestValidators[channel](payload).ok;

  it('nimmt den Plan aus core an und lehnt Abweichungen ab', () => {
    const good = request([A4, A3], printer);
    expect(check('print:begin', good)).toBe(true);
    expect(check('print:begin', request([A4], file))).toBe(true);
    const [job] = good.jobs;
    const bad: unknown[] = [
      { ...good, extra: 1 },
      { ...good, jobs: [] },
      { ...good, jobs: [{ ...job, paper: 'Letter' }] },
      { ...good, jobs: [{ ...job, sheets: [{ index: 0, factor: 1.5, offsetX: 0, offsetY: 0 }] }] },
      { ...good, jobs: Array.from({ length: 1001 }, () => job) },
      { ...good, target: { ...printer, copies: 100 } },
      { ...good, target: { ...printer, printerName: '' } },
      { ...good, target: { ...file, path: 'C:/x.pdf' } },
      { ...good, imageHashes: ['abc'] },
      { ...good, imageHashes: [image.ref.hash, image.ref.hash] },
    ];
    for (const payload of bad) expect(check('print:begin', payload)).toBe(false);
  });

  it('append: höchstens so viele Blätter wie erlaubt, keine fremden Felder', () => {
    expect(check('print:append', { token: 't', pages: [page(A4, true)] })).toBe(true);
    expect(check('print:append', { token: 't', pages: [{ ...page(A4), html: '<script>' }] })).toBe(
      false,
    );
    expect(check('print:append', { token: 't', pages: [] })).toBe(false);
  });
});
