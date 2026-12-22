import {
  computeConnectivity,
  createDocumentEditor,
  ecadError,
  err,
  ok,
  reportDefinitionCommandFactories,
  updatePage,
} from '@ecad/core';
import { ExportJobLimits, type DocumentState, type PageDisplayList } from '@ecad/core/contracts';
import { buildGoldenCabinetDocument, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { Context2DLike } from '@ecad/render';
import { describe, expect, it } from 'vitest';
import { ReportPageService } from '../reports/ReportPageService';
import { runExportJob, type ExportJob } from './exportJob';
import { collectProjectSheets, safeName } from './exportSheets';
import { fakeExchange, projectInfo, sheetInput, stateOf } from './fakeExchange.testkit';
import { pngSize, pngTooLarge, renderPng, type PngCanvas } from './png';
import { buildPagesJob, buildProjectPdfJob } from './projectExport';

/** M9 T6: Exportauftrag, Blattreihenfolge, PNG-Maße. */

const cabinet = stateOf(buildGoldenCabinetDocument());

/** Beispielschrank mit den Standardberichten. */
function withReports(): DocumentState {
  const editor = createDocumentEditor(cabinet, { generateId: createSequentialIdGenerator('r') });
  const result = editor.execute(reportDefinitionCommandFactories.createDefaultDefinitions());
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return editor.getState();
}

function reportSet(state: DocumentState) {
  const service = new ReportPageService({
    source: {
      state,
      connectivity: computeConnectivity(state),
      generation: 0,
      subscribe: () => () => undefined,
      onStateDelta: () => () => undefined,
    },
    getContext: () => ({ projectInfo, language: 'de' }),
  });
  service.recompute(true);
  return service.getSnapshot().set;
}

const run = (api: ReturnType<typeof fakeExchange>['api'], job: ExportJob, cancel = () => false) =>
  runExportJob(api, job, {
    isCancelled: cancel,
    onProgress: () => undefined,
    pause: () => Promise.resolve(),
  });

/** `count` Kopien der ersten Seite als Auftrag. */
function repeated(count: number): ExportJob {
  const job = buildProjectPdfJob(sheetInput(cabinet), null);
  const first = job?.sheets[0];
  if (job === null || first === undefined) throw new Error('job');
  return { ...job, sheets: Array.from({ length: count }, () => first) };
}

const pagesOf = (log: ReturnType<typeof fakeExchange>['log']): PageDisplayList[] =>
  log.appended.flatMap((a) => (a.type === 'pages' ? a.pages : []));

describe('Projekt als PDF', () => {
  it('Berichte und Seiten in Blattreihenfolge mit Lesezeichenbaum', async () => {
    const state = withReports();
    const set = reportSet(state);
    expect(set).not.toBeNull();
    const job = buildProjectPdfJob(sheetInput(state), set);
    if (job === null) throw new Error('job');
    expect(job.sheets.length).toBe(set?.order.entries.length);
    expect(job.sheets.length).toBeGreaterThan(state.pages.size);
    expect(job.bookmarks.some((b) => (b.children?.length ?? 0) > 0)).toBe(true);
    expect(job.suggestedName).toBe('Förderband');

    const { api, log } = fakeExchange();
    await expect(run(api, job)).resolves.toEqual({ status: 'done', fileCount: 1 });
    expect(log.begun).toEqual([
      expect.objectContaining({ target: 'pdf', pageCount: job.sheets.length, fileNames: [] }),
    ]);
    expect(pagesOf(log)).toHaveLength(job.sheets.length);
    expect(log.finished[0]?.bookmarks).toEqual(job.bookmarks);
    expect(JSON.stringify(pagesOf(log))).toContain('-K1');
  });

  it('sendet höchstens maxPagesPerAppend Seiten je Schritt', async () => {
    const job = repeated(ExportJobLimits.maxPagesPerAppend + 3);
    const { api, log } = fakeExchange();
    await run(api, job);
    expect(log.appended.map((a) => (a.type === 'pages' ? a.pages.length : 0))).toEqual([
      ExportJobLimits.maxPagesPerAppend,
      3,
    ]);
  });

  it('Änderungen während des Exports wirken nicht', async () => {
    const editor = createDocumentEditor(cabinet, { generateId: createSequentialIdGenerator('e') });
    const job = buildProjectPdfJob(sheetInput(editor.getState()), null);
    if (job === null) throw new Error('job');
    const expected = collectProjectSheets(sheetInput(cabinet), null).sheets.map((s) => s.build());
    const pageId = job.sheets[0]?.pageId ?? '';
    const { api, log } = fakeExchange({
      exportBegin: () => {
        const changed = editor.execute(updatePage(pageId, { title: 'Nachträglich geändert' }));
        if (!changed.ok) throw new Error(JSON.stringify(changed.error));
        return Promise.resolve(ok({ token: 't' }));
      },
    });
    await run(api, job);
    expect(editor.getState().pages.get(pageId)?.title).toBe('Nachträglich geändert');
    expect(pagesOf(log)).toEqual(expected);
    expect(JSON.stringify(pagesOf(log))).not.toContain('Nachträglich');
  });
});

describe('Abbruch und Fehler', () => {
  it('Abbruch nach dem ersten Schritt: cancel, kein finish', async () => {
    const job = repeated(ExportJobLimits.maxPagesPerAppend * 2);
    const { api, log } = fakeExchange();
    await expect(run(api, job, () => log.appended.length > 0)).resolves.toEqual({
      status: 'cancelled',
      writtenCount: 0,
    });
    expect(log.appended).toHaveLength(1);
    expect(log.cancelled).toEqual(['token-1']);
    expect(log.finished).toEqual([]);
  });

  it('N3: Abbruch eines Seitenexports in einen Ordner zählt die geschriebenen Dateien', async () => {
    const job = { ...repeated(ExportJobLimits.maxPagesPerAppend * 2), target: 'svg' as const };
    const { api, log } = fakeExchange();
    await expect(run(api, job, () => log.appended.length > 0)).resolves.toEqual({
      status: 'cancelled',
      writtenCount: ExportJobLimits.maxPagesPerAppend,
    });
  });

  it('abgebrochener Speichern-Dialog: nichts wird gesendet', async () => {
    const { api, log } = fakeExchange({
      exportBegin: () => Promise.resolve(err(ecadError('CANCELLED'))),
    });
    await expect(run(api, repeated(1))).resolves.toEqual({
      status: 'cancelled',
      writtenCount: 0,
    });
    expect(log.appended).toEqual([]);
    expect(log.cancelled).toEqual([]);
  });

  it('Fehler beim Senden und beim Aufbauen brechen den Auftrag ab', async () => {
    const error = ecadError('VALIDATION_FAILED', { reason: 'tooLarge' });
    const first = fakeExchange({ exportAppend: () => Promise.resolve(err(error)) });
    await expect(run(first.api, repeated(1))).resolves.toEqual({ status: 'error', error });
    expect(first.log.cancelled).toEqual(['token-1']);

    const second = fakeExchange();
    const job = repeated(1);
    const broken = {
      ...job,
      sheets: job.sheets.map((s) => ({
        ...s,
        build: (): PageDisplayList => {
          throw new Error('kaputt');
        },
      })),
    };
    await expect(run(second.api, broken)).resolves.toMatchObject({
      status: 'error',
      error: { code: 'INTERNAL' },
    });
    expect(second.log.cancelled).toEqual(['token-1']);
  });
});

describe('Seiten exportieren', () => {
  const input = sheetInput(cabinet);
  const { sheets } = collectProjectSheets(input, null);

  it('DXF: Dateinamen, Layernamen und Montageflächen 1:1', () => {
    const surfaceIds = [...cabinet.cabinetSurfaces.keys()];
    const job = buildPagesJob(input, { target: 'dxf', sheets, dpi: 150, surfaceIds });
    if (job === null) throw new Error('job');
    expect(job.sheets).toHaveLength(sheets.length + surfaceIds.length);
    for (const sheet of job.sheets) {
      expect(sheet.fileName).toMatch(new RegExp(ExportJobLimits.fileNamePattern));
    }
    expect(job.dxf?.scale).toBe(1);
    expect(job.dxf?.frameLayerName).toBe(input.translate('layers.builtin.frame'));
    expect(Object.keys(job.dxf?.layerNames ?? {})).toHaveLength(cabinet.layers.size);
    const surface = job.sheets[sheets.length]?.build();
    const first = cabinet.cabinetSurfaces.get(surface?.pageId ?? '');
    // Maßstab 1:1: die Zeichenfläche ist mindestens so groß wie die Fläche selbst.
    expect(surface?.sheetWidth).toBeGreaterThanOrEqual(first?.width ?? Infinity);
  });

  it('Montageflächen nur bei DXF; ohne Auswahl kein Auftrag', () => {
    const surfaceIds = [...cabinet.cabinetSurfaces.keys()];
    const job = buildPagesJob(input, { target: 'svg', sheets, dpi: 150, surfaceIds });
    expect(job?.sheets).toHaveLength(sheets.length);
    expect(buildPagesJob(input, { target: 'pdf', sheets: [], dpi: 150, surfaceIds })).toBeNull();
  });

  it('ersetzt ungültige Zeichen in Dateinamen', () => {
    expect(safeName('=A1+S1/3 Haupt:strom')).toBe('=A1+S1_3 Haupt_strom');
    expect(safeName('  ')).toBe('export');
    expect(safeName('x'.repeat(200))).toHaveLength(100);
  });
});

describe('PNG', () => {
  const a3 = { width: 42_000, height: 29_700 };

  it('Bildmaße folgen Blattgröße und Auflösung', () => {
    expect(pngSize(a3, 96)).toEqual({ width: 1587, height: 1123 });
    expect(pngSize(a3, 300)).toEqual({ width: 4961, height: 3508 });
    expect(pngTooLarge(a3, 600)).toBe(false);
    expect(pngTooLarge({ width: 118_900, height: 84_100 }, 600)).toBe(true);
  });

  it('zeichnet auf eine Fläche dieser Größe, weißes Blatt, Text ohne Ersatzbalken', async () => {
    const sizes: [number, number][] = [];
    const fills: [number, number, number, number][] = [];
    const texts: string[] = [];
    const ctx = new Proxy(
      {
        fillRect: (x: number, y: number, w: number, h: number) => fills.push([x, y, w, h]),
        fillText: (text: string) => texts.push(text),
      },
      {
        get: (target, key: string): unknown =>
          (target as Record<string, unknown>)[key] ?? (() => undefined),
        set: () => true,
      },
    ) as unknown as Context2DLike;
    const canvas: PngCanvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toBlob(callback) {
        sizes.push([this.width, this.height]);
        callback(new Blob([Uint8Array.from([137, 80, 78, 71])]));
      },
    };
    const page = collectProjectSheets(sheetInput(cabinet), null).sheets[0]?.build();
    if (page === undefined) throw new Error('page');
    const bytes = await renderPng(page, 96, () => canvas);
    const size = pngSize({ width: page.sheetWidth, height: page.sheetHeight }, 96);
    expect(sizes).toEqual([[size.width, size.height]]);
    expect(fills[0]).toEqual([0, 0, size.width, size.height]);
    expect(texts.length).toBeGreaterThan(0);
    expect([...bytes]).toEqual([137, 80, 78, 71]);
  });

  it('sendet je Schritt ein Bild mit der gewählten Auflösung', async () => {
    const { sheets } = collectProjectSheets(sheetInput(cabinet), null);
    const job = buildPagesJob(sheetInput(cabinet), {
      target: 'png',
      sheets: sheets.slice(0, 2),
      dpi: 300,
      surfaceIds: [],
    });
    if (job === null) throw new Error('job');
    const { api, log } = fakeExchange();
    const resolutions: number[] = [];
    await runExportJob(api, job, {
      isCancelled: () => false,
      onProgress: () => undefined,
      pause: () => Promise.resolve(),
      renderPng: (_page, dpi) => {
        resolutions.push(dpi);
        return Promise.resolve(Uint8Array.of(1));
      },
    });
    expect(resolutions).toEqual([300, 300]);
    expect(log.appended.map((a) => (a.type === 'png' ? a.images.length : 0))).toEqual([1, 1]);
    expect(log.begun[0]?.fileNames).toHaveLength(2);
  });
});
