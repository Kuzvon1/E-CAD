import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ExchangeIpcRequest, PageDisplayList } from '@ecad/core/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { createLogger, createMemorySink } from '../logging/logger';
import {
  abortExportsWithRenderer,
  createExportJobs,
  isAcceptablePng,
  type ExportJobDeps,
  type RendererEvents,
} from './exportJob';

const font = new Uint8Array(
  readFileSync(resolve(import.meta.dirname, '../../renderer/assets/fonts/NotoSans-Regular.ttf')),
);
const logger = createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'export' });

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecad-export-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const page = (id: string): PageDisplayList => ({
  pageId: id,
  sheetWidth: 29_700,
  sheetHeight: 21_000,
  items: [
    {
      source: { type: 'frame' },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
      commands: [
        {
          op: 'line',
          x1: 0,
          y1: 0,
          x2: 100,
          y2: 100,
          stroke: { color: '#000000', width: 25, lineType: 'solid' },
        },
      ],
    },
  ],
});

function png(width = 2, height = 3): Uint8Array {
  const bytes = new Uint8Array(45);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

type Begin = ExchangeIpcRequest<'export:begin'>;
const request = (target: Begin['target'], pageCount: number, names?: string[]): Begin => ({
  target,
  pageCount,
  title: 'Projekt',
  suggestedName: 'Projekt',
  fileNames: target === 'pdf' ? [] : (names ?? Array.from({ length: pageCount }, () => 'Seite')),
  dxf: target === 'dxf' ? { layerNames: {}, frameLayerName: 'Rahmen', scale: 1 } : null,
});

function setup(options: Partial<ExportJobDeps> & { file?: string | null; confirm?: boolean } = {}) {
  const dialogs = {
    pickExportFilePath: vi.fn((name: string) =>
      Promise.resolve(options.file === undefined ? join(dir, name) : options.file),
    ),
    pickExportFolder: vi.fn(() => Promise.resolve(dir)),
    confirmOverwriteFiles: vi.fn(() => Promise.resolve(options.confirm ?? true)),
  };
  let n = 0;
  const io = options.io ?? createInlineIoClient();
  const jobs = createExportJobs({
    dialogs,
    io,
    loadFont: () => Promise.resolve(font),
    logger,
    now: () => null,
    newToken: () => `t${String(++n)}`,
    ...options,
  });
  return { jobs, dialogs, io };
}

async function begin(jobs: ReturnType<typeof setup>['jobs'], value: Begin): Promise<string> {
  const result = await jobs.begin(value);
  if (!result.ok) throw new Error(result.error.detail);
  return result.value.token;
}

const reason = (value: string) => ({ ok: false, error: { params: { reason: value } } });
const pages = (token: string, ...ids: string[]) =>
  ({ token, type: 'pages', pages: ids.map(page) }) as const;

describe('Exportauftrag', () => {
  it('PDF in Schritten: erst finish schreibt, mit Lesezeichen', async () => {
    const { jobs } = setup();
    const token = await begin(jobs, request('pdf', 3));
    expect((await jobs.append(pages(token, 'a', 'b'))).ok).toBe(true);
    expect((await jobs.append(pages(token, 'c'))).ok).toBe(true);
    expect(readdirSync(dir)).toEqual([]);
    const bookmarks = [{ title: 'Ordner', pageIndex: 0, children: [{ title: 'S', pageIndex: 2 }] }];
    expect(await jobs.finish({ token, bookmarks })).toEqual({ ok: true, value: { fileCount: 1 } });
    const text = readFileSync(join(dir, 'Projekt.pdf'), 'latin1');
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).toContain('/Count 3');
    expect(await jobs.finish({ token, bookmarks: [] })).toMatchObject(reason('exportExpired'));
  });

  it('höchstens ein Auftrag, auch während der Dialog offen ist', async () => {
    let choose: (path: string | null) => void = () => undefined;
    const { jobs, dialogs, io } = setup();
    dialogs.pickExportFilePath.mockImplementationOnce(
      () => new Promise<string | null>((done) => (choose = done)),
    );
    const first = jobs.begin(request('pdf', 1));
    expect(await jobs.begin(request('svg', 1))).toMatchObject(reason('exportBusy'));
    choose(null);
    expect(await first).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    // Nach dem Abbruch ist alles wieder frei.
    const token = await begin(jobs, request('pdf', 1));
    expect(io.pdfSlot.tryAcquire()).toBeNull();
    expect(await jobs.begin(request('pdf', 1))).toMatchObject(reason('exportBusy'));
    await jobs.cancel(token);
    expect(io.pdfSlot.tryAcquire()).not.toBeNull();
  });

  it('falsche Reihenfolge und falsche Seitenzahl beenden den Auftrag ohne PDF', async () => {
    const { jobs } = setup();
    expect(await jobs.append(pages('nix', 'a'))).toMatchObject(reason('exportExpired'));
    let token = await begin(jobs, request('pdf', 2));
    expect(await jobs.finish({ token, bookmarks: [] })).toMatchObject(reason('exportPageCount'));
    expect(await jobs.append(pages(token, 'a'))).toMatchObject(reason('exportExpired'));
    token = await begin(jobs, request('pdf', 1));
    expect(await jobs.append(pages(token, 'a', 'b'))).toMatchObject(reason('exportPageCount'));
    token = await begin(jobs, request('pdf', 1));
    expect(await jobs.append({ token, type: 'png', images: [png()] })).toMatchObject(
      reason('exportType'),
    );
    token = await begin(jobs, request('pdf', 1));
    await jobs.append(pages(token, 'a'));
    const bad = [{ title: 'x', pageIndex: 5 }];
    expect((await jobs.finish({ token, bookmarks: bad })).ok).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
    token = await begin(jobs, request('pdf', 1));
    expect((await jobs.append(pages(token, 'a'))).ok).toBe(true);
    expect((await jobs.finish({ token, bookmarks: [] })).ok).toBe(true);
  });

  it('Token verfällt ohne Schritte', async () => {
    const { jobs, io } = setup({ ttlMs: 30 });
    const token = await begin(jobs, request('pdf', 1));
    await new Promise((done) => setTimeout(done, 90));
    expect(await jobs.append(pages(token, 'a'))).toMatchObject(reason('exportExpired'));
    expect(io.pdfSlot.tryAcquire()).not.toBeNull();
  });

  it('Abbruch: kein PDF, cancel ist immer erfolgreich', async () => {
    const { jobs } = setup();
    const token = await begin(jobs, request('pdf', 2));
    await jobs.append(pages(token, 'a'));
    expect(await jobs.cancel(token)).toEqual({ ok: true, value: null });
    expect(await jobs.cancel(token)).toEqual({ ok: true, value: null });
    expect(await jobs.append(pages(token, 'b'))).toMatchObject(reason('exportExpired'));
    expect(readdirSync(dir)).toEqual([]);
  });

  it('N6: Neuladen oder Absturz des Renderers beendet den Auftrag', async () => {
    const { jobs, io, dialogs } = setup();
    const listeners = new Map<string, (details?: unknown) => void>();
    abortExportsWithRenderer(
      {
        on: (event: string, listener: (details?: unknown) => void) =>
          listeners.set(event, listener),
      } as unknown as RendererEvents,
      jobs,
    );
    const navigate = (isMainFrame: boolean, isSameDocument: boolean) =>
      listeners.get('did-start-navigation')?.({ isMainFrame, isSameDocument });

    const token = await begin(jobs, request('pdf', 2));
    navigate(false, false);
    navigate(true, true);
    expect((await jobs.append(pages(token, 'a'))).ok).toBe(true);
    navigate(true, false);
    expect(await jobs.append(pages(token, 'b'))).toMatchObject(reason('exportExpired'));
    const next = await begin(jobs, request('pdf', 1));
    listeners.get('render-process-gone')?.();
    expect(await jobs.append(pages(next, 'a'))).toMatchObject(reason('exportExpired'));

    // Auch während der Dialog noch offen ist: kein Auftrag danach.
    let choose: (path: string | null) => void = () => undefined;
    dialogs.pickExportFilePath.mockImplementationOnce(
      () => new Promise<string | null>((done) => (choose = done)),
    );
    const pending = jobs.begin(request('pdf', 1));
    await new Promise((done) => setTimeout(done, 0));
    navigate(true, false);
    choose(join(dir, 'x.pdf'));
    expect(await pending).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(io.pdfSlot.tryAcquire()).not.toBeNull();
  });

  it('Ordner: eindeutige Namen, Rückfrage vor dem ersten Schreiben für alle zusammen', async () => {
    writeFileSync(join(dir, 'A.dxf'), 'alt');
    writeFileSync(join(dir, 'a_2.dxf'), 'alt');
    const no = setup({ confirm: false });
    const names = ['A', 'a', 'CON'];
    expect(await no.jobs.begin(request('dxf', 3, names))).toMatchObject({
      ok: false,
      error: { code: 'CANCELLED' },
    });
    expect(no.dialogs.confirmOverwriteFiles).toHaveBeenCalledWith(2);
    expect(readFileSync(join(dir, 'A.dxf'), 'utf8')).toBe('alt');

    const { jobs } = setup();
    const token = await begin(jobs, request('dxf', 3, names));
    await jobs.append(pages(token, 'a', 'b', 'c'));
    expect(await jobs.finish({ token, bookmarks: [] })).toEqual({
      ok: true,
      value: { fileCount: 3 },
    });
    expect(
      readdirSync(dir)
        .map((n) => n.toLowerCase())
        .sort(),
    ).toEqual(['_con.dxf', 'a.dxf', 'a_2.dxf']);
    expect(readFileSync(join(dir, 'A.dxf'), 'utf8')).toContain('SECTION');
  });

  it('Schreibfehler nennt die Zahl der schon geschriebenen Seiten; sie bleiben', async () => {
    let calls = 0;
    const { jobs } = setup({
      fs: {
        exists: () => Promise.resolve(false),
        writeBytes: (path, bytes) => {
          if (++calls === 2) return Promise.reject(new Error('disk full'));
          writeFileSync(path, bytes);
          return Promise.resolve();
        },
      },
    });
    const token = await begin(jobs, request('svg', 3, ['1', '2', '3']));
    expect(await jobs.append(pages(token, 'a', 'b', 'c'))).toMatchObject({
      ok: false,
      error: { code: 'SAVE_FAILED', params: { reason: 'exportWrite', count: 1 } },
    });
    expect(readdirSync(dir)).toEqual(['1.svg']);
    expect(readFileSync(join(dir, '1.svg'), 'utf8')).toContain('<svg');
    expect((await jobs.begin(request('svg', 1))).ok).toBe(true);
  });

  it('Einzelseite als PNG: Dateidialog, Prüfung der Bilddaten, Endung ergänzt', async () => {
    const { jobs, dialogs } = setup({ file: join(dir, 'bild') });
    let token = await begin(jobs, request('png', 1));
    expect(await jobs.append({ token, type: 'png', images: [new Uint8Array(50)] })).toMatchObject(
      reason('exportImage'),
    );
    token = await begin(jobs, request('png', 1));
    await jobs.append({ token, type: 'png', images: [png()] });
    expect(existsSync(join(dir, 'bild.png'))).toBe(false);
    expect((await jobs.finish({ token, bookmarks: [] })).ok).toBe(true);
    expect(new Uint8Array(readFileSync(join(dir, 'bild.png')))).toEqual(png());
    expect(dialogs.pickExportFolder).not.toHaveBeenCalled();
  });

  it('PNG-Grenzen', () => {
    expect(isAcceptablePng(png())).toBe(true);
    expect(isAcceptablePng(png(0, 1))).toBe(false);
    expect(isAcceptablePng(png(20_000, 10_000))).toBe(false);
    expect(isAcceptablePng(png().subarray(0, 20))).toBe(false);
  });

  it('Fehler des Workers beendet den Auftrag, der nächste geht', async () => {
    const inner = createInlineIoClient();
    let broken = true;
    const { jobs } = setup({
      io: {
        ...inner,
        run: (task, input) => {
          if (task === 'pdfAppend' && broken) {
            broken = false;
            return Promise.resolve({
              ok: false,
              error: { code: 'INTERNAL', messageKey: 'errors.INTERNAL' },
            });
          }
          return inner.run(task, input);
        },
      },
    });
    let token = await begin(jobs, request('pdf', 1));
    expect((await jobs.append(pages(token, 'a'))).ok).toBe(false);
    token = await begin(jobs, request('pdf', 1));
    await jobs.append(pages(token, 'a'));
    expect((await jobs.finish({ token, bookmarks: [] })).ok).toBe(true);
  });
});
