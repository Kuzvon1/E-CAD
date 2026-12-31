/**
 * M15, Gesamtabnahme C2: Sprünge im Projekt-PDF mit den Standardberichten, über den ganzen Weg (Auftrag aus der
 * Oberfläche, Main, Worker, PDF-Schreiber). Die Ziele werden aus den Bytes der Datei gelesen und gegen das Modell
 * geprüft: Kontakt → Spule, Spule → Kontakt, Unterbrechungsstelle in beide Richtungen, Inhaltsverzeichnis. Ein Klick
 * im PDF-Programm bleibt beim Anwender; im Fenster prüft `e2e/m15-links`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  approximateTextMetrics,
  computeConnectivity,
  computeCrossReferences,
  createDocumentEditor,
  createDocumentState,
  getObjectReferencePoint,
  getOrderedPages,
  layoutCrossReferences,
  reportDefinitionCommandFactories,
} from '@ecad/core';
import type { DocumentState, EcadExchangeApi, PageDisplayList } from '@ecad/core/contracts';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import { createExportJobs } from '../src/main/exchange/exportJob';
import { runExportJob } from '../src/renderer/exchange/exportJob';
import { sheetInput } from '../src/renderer/exchange/fakeExchange.testkit';
import { buildProjectPdfJob } from '../src/renderer/exchange/projectExport';
import { ReportPageService } from '../src/renderer/reports/ReportPageService';
import { pdfLinkPages } from '../e2e/m15-links.fixture';
import { createInlineIoClient } from './fakes/inlineIoClient';
import { logger, value } from './m15MainHelpers';

const fontDir = new URL('../src/renderer/assets/fonts/', import.meta.url);
const loadFont = () =>
  Promise.resolve(new Uint8Array(readFileSync(new URL('NotoSans-Regular.ttf', fontDir))));

/** Beispiel mit Querverweisen und den Standardberichten. */
function document_(): DocumentState {
  const editor = createDocumentEditor(
    value(createDocumentState(buildGoldenCrossReferenceDocument())),
    { generateId: createSequentialIdGenerator('links'), now: () => 0 },
  );
  value(editor.execute(reportDefinitionCommandFactories.createDefaultDefinitions()));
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
    getContext: () => ({ projectInfo: sheetInput(state).projectInfo, language: 'de' }),
  });
  service.recompute(true);
  return service.getSnapshot().set;
}

async function exportProject(state: DocumentState) {
  const job = buildProjectPdfJob(sheetInput(state), reportSet(state));
  if (job === null) throw new Error('keine Blätter');
  const written: Uint8Array[] = [];
  const main = createExportJobs({
    dialogs: {
      pickExportFilePath: () => Promise.resolve('C:/nie-geschrieben/links.pdf'),
      pickExportFolder: () => Promise.resolve(null),
      confirmOverwriteFiles: () => Promise.resolve(true),
    },
    io: createInlineIoClient(),
    loadFont,
    fs: {
      exists: () => Promise.resolve(false),
      writeBytes: (_path, content) => {
        written.push(content);
        return Promise.resolve();
      },
    },
    logger,
    now: () => null,
  });
  const api = {
    exportBegin: (request) => main.begin(request),
    exportAppend: (request) => main.append(request),
    exportFinish: (request) => main.finish(request),
    exportCancel: (token) => main.cancel(token),
  } as Pick<
    EcadExchangeApi,
    'exportBegin' | 'exportAppend' | 'exportFinish' | 'exportCancel'
  > as EcadExchangeApi;
  const outcome = await runExportJob(api, job, {
    isCancelled: () => false,
    onProgress: () => undefined,
    pause: () => Promise.resolve(),
  });
  expect(outcome).toMatchObject({ status: 'done' });
  const bytes = written[0];
  if (bytes === undefined) throw new Error('keine Datei');
  const lists: PageDisplayList[] = job.sheets.map((s) => s.build());
  return { job, lists, pages: pdfLinkPages(bytes) };
}

/** Texte eines Blatts, deren Anker in der Fläche liegt. */
function textIn(
  list: PageDisplayList,
  box: { minX: number; minY: number; maxX: number; maxY: number },
): string {
  return list.items
    .flatMap((i) => i.commands)
    .flatMap((c) =>
      c.op === 'text' && c.x >= box.minX && c.x <= box.maxX && c.y > box.minY && c.y <= box.maxY
        ? [c.text]
        : [],
    )
    .join(' ');
}

describe('C2: Sprünge im Projekt-PDF', () => {
  it('Querverweise und Unterbrechungsstellen: jede Fläche führt auf das Blatt ihres Ziels', async () => {
    const state = document_();
    const { job, pages } = await exportProject(state);
    expect(pages).toHaveLength(job.sheets.length);
    const indexOfPage = new Map(
      job.sheets.flatMap((s, i) => (s.pageId === null ? [] : [[s.pageId, i] as const])),
    );
    const kind = (id: string): string => {
      const object = state.pageObjects.get(id);
      if (object?.kind !== 'symbol') return object?.kind ?? '';
      return state.projectSymbols.get(object.symbolId)?.definition.functionKind ?? '';
    };
    const model = computeCrossReferences(state);
    const directions: { from: string; to: string; source: string }[] = [];
    let checked = 0;
    for (const page of getOrderedPages(state)) {
      const at = indexOfPage.get(page.id) ?? -1;
      const sheet = pages[at];
      const wanted: string[] = [];
      for (const id of state.getPageObjectIds(page.id)) {
        const layout = layoutCrossReferences(state, model, id, approximateTextMetrics);
        for (const { target } of layout?.hitRegions ?? []) {
          wanted.push(String(indexOfPage.get(target.pageId)));
          directions.push({ from: kind(id), to: kind(target.objectId), source: id });
          expect(getObjectReferencePoint(state, target.objectId)).not.toBeNull();
        }
      }
      expect((sheet?.links ?? []).map((l) => String(l.to)).sort()).toEqual(wanted.sort());
      checked += wanted.length;
    }
    expect(checked).toBeGreaterThan(10);
    expect(directions.some((d) => d.from === 'contactorCoil' && /contact/i.test(d.to))).toBe(true);
    expect(directions.some((d) => /contact/i.test(d.from) && d.to === 'contactorCoil')).toBe(true);
    // Beide Seiten einer Unterbrechungsstelle verweisen aufeinander.
    const continuations = directions.filter((d) => d.from === 'continuation');
    expect(new Set(continuations.map((d) => d.source)).size).toBeGreaterThanOrEqual(2);
  });

  it('Inhaltsverzeichnis: jede Zeile führt auf das Blatt, das sie nennt', async () => {
    const state = document_();
    const { lists, job, pages } = await exportProject(state);
    const toc = job.sheets.flatMap((s, i) =>
      s.linkId?.startsWith('report:') === true && (lists[i]?.links?.length ?? 0) > 0 ? [i] : [],
    );
    const front = toc.filter((i) => i < job.sheets.findIndex((s) => s.pageId !== null));
    expect(front.length).toBeGreaterThan(0);
    const reached = new Set<number>();
    let rows = 0;
    for (const i of front) {
      const list = lists[i];
      const links = pages[i]?.links ?? [];
      expect(links).toHaveLength(list?.links?.length ?? -1);
      for (const [n, link] of (list?.links ?? []).entries()) {
        const to = links[n]?.to ?? -1;
        const target = job.sheets[to];
        expect(target?.linkId).toBe(link.target.pageId);
        const page = target?.pageId === null ? undefined : state.pages.get(target?.pageId ?? '');
        if (list !== undefined && page !== undefined && page.title !== '') {
          // Die Fläche deckt eine Zelle der Zeile; die Bezeichnung steht daneben in derselben Zeile.
          expect(textIn(list, { ...link.box, minX: 0, maxX: list.sheetWidth })).toContain(
            page.title,
          );
          rows++;
        }
        reached.add(to);
      }
    }
    expect(rows).toBeGreaterThan(0);
    for (const [i, s] of job.sheets.entries())
      if (s.pageId !== null) expect(reached.has(i)).toBe(true);
    // Kein Sprung ins Leere, auf keinem Blatt.
    for (const sheet of pages)
      for (const link of sheet.links) expect(link.to).toBeGreaterThanOrEqual(0);
  });
});
