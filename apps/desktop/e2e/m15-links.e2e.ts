/**
 * M15 T8, Sprünge im PDF (C2): Projekt-PDF, Seiten-PDF und Berichts-PDF. Die Ziele werden aus der geschriebenen Datei
 * gelesen und gegen das Modell geprüft: Fläche, Zielseite und Punkt jedes Querverweises.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createCrossReferenceFile, pdfLinkPages, type PdfPage } from './m15-links.fixture';

const PointsPerUnit = 72 / 2540;
const unit = (pt: number): number => Math.round(pt / PointsPerUnit);

async function exported(
  app: ElectronApplication,
  path: string,
  start: () => Promise<unknown>,
): Promise<PdfPage[]> {
  await stubSavePath(app, path);
  await start();
  let pages: PdfPage[] = [];
  await expect
    .poll(
      () => {
        try {
          const bytes = readFileSync(path);
          if (!bytes.toString('latin1').endsWith('%%EOF\n')) return 0;
          pages = pdfLinkPages(bytes);
        } catch {
          return 0;
        }
        return pages.length;
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  return pages;
}

/** Alle Sprünge, die das Modell verlangt, als vergleichbare Zeilen: Quellseite, Fläche, Zielseite, Punkt. */
async function expectedLinks(file: string): Promise<{ lines: string[]; kinds: Set<string> }> {
  const {
    approximateTextMetrics,
    computeCrossReferences,
    getObjectReferencePoint,
    getOrderedPages,
    layoutCrossReferences,
  } = await import('@ecad/core');
  const state = await stateOfFile(file);
  const model = computeCrossReferences(state);
  const order = getOrderedPages(state).map((p) => p.id);
  const lines: string[] = [];
  const kinds = new Set<string>();
  const kindOf = (id: string): string => {
    const object = state.pageObjects.get(id);
    if (object?.kind !== 'symbol') return object?.kind ?? '';
    return state.projectSymbols.get(object.symbolId)?.definition.functionKind ?? '';
  };
  order.forEach((pageId, from) => {
    for (const id of state.getPageObjectIds(pageId)) {
      const layout = layoutCrossReferences(state, model, id, approximateTextMetrics);
      for (const { box, target } of layout?.hitRegions ?? []) {
        const point = getObjectReferencePoint(state, target.objectId);
        kinds.add(`${kindOf(id)}>${kindOf(target.objectId)}`);
        lines.push(
          line(from, [box.minX, box.minY, box.maxX, box.maxY], order.indexOf(target.pageId), point),
        );
      }
    }
  });
  return { lines: lines.sort(), kinds };
}

/** Auf 0,5 mm gerundet: Das PDF rundet Punkte auf wenige Nachkommastellen. */
function line(
  from: number,
  box: readonly number[],
  to: number,
  point: { x: number; y: number } | null,
): string {
  const half = (v: number): number => Math.round(v / 50);
  return [from, ...box.map(half), to, point === null ? 'fit' : [half(point.x), half(point.y)]].join(
    ' ',
  );
}

/** Die Sprünge der Datei in derselben Schreibweise; `first`: Index der ersten Projektseite. */
function fileLinks(pages: readonly PdfPage[], first: number, count: number): string[] {
  return pages
    .slice(first, first + count)
    .flatMap((page, from) =>
      page.links.map((link) => {
        const [x0, y0, x1, y1] = link.rect;
        const sheet = unit(page.height);
        const target = pages[link.to];
        const point =
          link.view === null || target === undefined
            ? null
            : {
                x: unit(link.view[0]) + 4000,
                y: unit(target.height) + 3000 - unit(link.view[1]),
              };
        return line(
          from,
          [unit(x0), sheet - unit(y1), unit(x1), sheet - unit(y0)],
          link.to - first,
          point,
        );
      }),
    )
    .sort();
}

test('Projekt-, Seiten- und Berichts-PDF: Sprünge zeigen auf das, was das Modell sagt', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-links-'));
  const file = await createCrossReferenceFile(dir);
  const { app, page } = await launchApp();
  await setContentSize(app, 1600, 1000);
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await waitForRender(page);
  const { lines, kinds } = await expectedLinks(file);
  expect(lines.length).toBeGreaterThan(10);

  // Ohne Berichte: Die PDF-Seiten sind die Projektseiten.
  const project = await exported(app, join(dir, 'projekt.pdf'), () =>
    clickMenu(app, 'file.export.projectPdf'),
  );
  expect(fileLinks(project, 0, project.length)).toEqual(lines);
  // Spule → Kontakt, Kontakt → Spule, Unterbrechungsstelle in beide Richtungen.
  const pairs = [...kinds];
  expect(pairs.some((k) => /^contactorCoil>.*contact/i.test(k))).toBe(true);
  expect(pairs.some((k) => /contact.*>contactorCoil/i.test(k))).toBe(true);
  expect(pairs).toContain('continuation>continuation');

  // Mit Standardberichten: Deckblatt und Inhaltsverzeichnis stehen vorn.
  await clickMenu(app, 'reports.createDefaults');
  await expect(page.getByTestId('report-tree-def').first()).toBeVisible();
  const full = await exported(app, join(dir, 'voll.pdf'), () =>
    clickMenu(app, 'file.export.projectPdf'),
  );
  const count = project.length;
  const first = full.findIndex((sheet) => sheet.links.some((l) => l.view !== null));
  expect(first).toBeGreaterThan(0);
  expect(fileLinks(full, first, count)).toEqual(lines);
  // Inhaltsverzeichnis: jede Projektseite ist als ganze Seite anklickbar.
  const toc = new Set(
    full.slice(0, first).flatMap((s) => s.links.filter((l) => l.view === null).map((l) => l.to)),
  );
  for (let i = 0; i < count; i++) expect(toc.has(first + i)).toBe(true);
  // Kein Verweis ins Leere.
  for (const sheet of full)
    for (const link of sheet.links) expect(link.to).toBeGreaterThanOrEqual(0);

  // Berichts-PDF: nur Sprünge zwischen Berichtsblättern, keiner ins Leere.
  const reports = await exported(app, join(dir, 'berichte.pdf'), () =>
    clickMenu(app, 'reports.exportPagesPdf'),
  );
  expect(reports.length).toBe(full.length - count);
  const reportLinks = reports.flatMap((s) => s.links);
  expect(reportLinks.length).toBeGreaterThan(0);
  for (const link of reportLinks) expect(link.to).toBeGreaterThanOrEqual(0);

  // Seiten-PDF mit allen Blättern: dieselben Sprünge wie im Projekt-PDF.
  await clickMenu(app, 'file.export.pages');
  await page.getByTestId('export-selection-all').check();
  const pages = await exported(app, join(dir, 'seiten.pdf'), () =>
    page.getByTestId('export-pages').getByTestId('dialog-ok').click(),
  );
  expect(pages.map((s) => s.links.length)).toEqual(full.map((s) => s.links.length));
  expect(fileLinks(pages, first, count)).toEqual(lines);
  await closeApp(app);
});
