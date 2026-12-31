/**
 * M15, Abnahme C6 (zu `m12-load-perf`): Speicher während des Exports und Prüfung des Projekt-PDF mit Sprüngen. Die
 * Ziele werden aus der Datei gelesen und stichprobenweise gegen das Modell der gespeicherten Datei geprüft; zusätzlich
 * liest `pdftotext` die ganze Datei.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, type ElectronApplication } from '@playwright/test';
import { stateOfFile } from './helpers';
import { pdfLinkPages, type PdfPage } from './m15-links.fixture';

type Peaks = Record<string, number>;

/** Liest in Main alle 250 ms den Arbeitsspeicher je Prozessart; `stop` liefert Ausgang und Spitze in MB. */
export async function watchMemory(app: ElectronApplication) {
  await app.evaluate(({ app: electron }) => {
    const read = (): Record<string, number> => {
      const sum: Record<string, number> = {};
      for (const m of electron.getAppMetrics())
        sum[m.type] = (sum[m.type] ?? 0) + Math.round(m.memory.workingSetSize / 1024);
      sum['alle'] = Object.values(sum).reduce((a, b) => a + b, 0);
      return sum;
    };
    const before = read();
    const peak = { ...before };
    const timer = setInterval(() => {
      for (const [type, mb] of Object.entries(read())) peak[type] = Math.max(peak[type] ?? 0, mb);
    }, 250);
    (globalThis as unknown as { __memory: unknown }).__memory = { before, peak, timer };
  });
  return (): Promise<{ before: Peaks; peak: Peaks }> =>
    app.evaluate(() => {
      const probe = (
        globalThis as unknown as {
          __memory: { before: Peaks; peak: Peaks; timer: NodeJS.Timeout };
        }
      ).__memory;
      clearInterval(probe.timer);
      return { before: probe.before, peak: probe.peak };
    });
}

const PointsPerUnit = 72 / 2540;
const unit = (pt: number): number => pt / PointsPerUnit;

/** Ecke unten links des Ziels abzüglich Rand: der Punkt auf dem Blatt (1/100 mm). */
function targetPoint(pages: readonly PdfPage[], link: PdfPage['links'][number]) {
  const target = pages[link.to];
  return link.view === null || target === undefined
    ? null
    : { x: unit(link.view[0]) + 4000, y: unit(target.height) + 3000 - unit(link.view[1]) };
}

export async function checkLoadPdf(
  pdf: string,
  projectFile: string,
  record: (name: string, value: unknown) => void,
): Promise<void> {
  const text = `${pdf}.txt`;
  let began = Date.now();
  const read = spawnSync('pdftotext', ['-enc', 'UTF-8', pdf, text], { encoding: 'utf8' });
  record('pdftotext (s)', (Date.now() - began) / 1000);
  record('pdftotext: Ausgang und Meldungen', [read.status, read.stderr.slice(0, 300)]);
  expect.soft(read.status, 'pdftotext').toBe(0);
  expect.soft(read.stderr, 'pdftotext ohne Meldungen').toBe('');

  const pages = pdfLinkPages(readFileSync(pdf));
  const textPages = readFileSync(text, 'utf8').split('\f').length - 1;
  record('PDF Blätter (eigener Leser, pdftotext)', [pages.length, textPages]);
  expect.soft(textPages, 'pdftotext liest jedes Blatt').toBe(pages.length);

  const links = pages.flatMap((page, from) => page.links.map((link) => ({ from, link })));
  record('PDF Sprünge gesamt, auf einen Punkt', [
    links.length,
    links.filter((l) => l.link.view !== null).length,
  ]);
  expect.soft(links.filter((l) => l.link.to < 0).length, 'Sprünge ins Leere').toBe(0);

  began = Date.now();
  const {
    approximateTextMetrics,
    computeCrossReferences,
    getObjectReferencePoint,
    getOrderedPages,
    layoutCrossReferences,
  } = await import('@ecad/core');
  const state = await stateOfFile(projectFile);
  const order = getOrderedPages(state).map((p) => p.id);
  // Deckblatt und Inhaltsverzeichnis stehen vorn und haben nur Sprünge auf ganze Blätter: Die erste Seite mit einem
  // Sprung auf einen Punkt ist die erste Projektseite. Das Verzeichnis führt auf jede Projektseite.
  const first = pages.findIndex((page) => page.links.some((l) => l.view !== null));
  const toc = new Set(pages.slice(0, first).flatMap((page) => page.links.map((l) => l.to)));
  record('PDF erstes Projektblatt', first + 1);
  expect.soft(order.filter((_, i) => !toc.has(first + i)).length, 'Seiten im Verzeichnis').toBe(0);

  // Querverweise auf jeder zehnten Seite: Fläche, Zielblatt und Punkt.
  const model = computeCrossReferences(state);
  // 0,3 mm: Das PDF rundet Punkte auf wenige Nachkommastellen.
  const close = (a: readonly number[], b: readonly number[]): boolean =>
    a.length === b.length && a.every((v, i) => Math.abs(v - (b[i] ?? 0)) <= 30);
  /** Fläche, Zielblatt und Punkt eines Sprungs als Zahlen. */
  const entry = (box: readonly number[], to: number, p: { x: number; y: number } | null) => [
    ...box,
    to * 1000,
    ...(p === null ? [] : [p.x, p.y]),
  ];
  let sampledModel = 0;
  let wrong = 0;
  for (let i = 0; i < order.length; i += 10) {
    const wanted: number[][] = [];
    for (const id of state.getPageObjectIds(order[i] ?? '')) {
      const layout = layoutCrossReferences(state, model, id, approximateTextMetrics);
      for (const { box, target } of layout?.hitRegions ?? [])
        wanted.push(
          entry(
            [box.minX, box.minY, box.maxX, box.maxY],
            first + order.indexOf(target.pageId),
            getObjectReferencePoint(state, target.objectId),
          ),
        );
    }
    const sheet = pages[first + i];
    const found = (sheet?.links ?? []).map((link) => {
      const [x0, y0, x1, y1] = link.rect;
      const height = sheet?.height ?? 0;
      return entry(
        [unit(x0), unit(height - y1), unit(x1), unit(height - y0)],
        link.to,
        targetPoint(pages, link),
      );
    });
    sampledModel += wanted.length;
    const rest = [...found];
    const missing = wanted.filter((w) => {
      const at = rest.findIndex((f) => close(f, w));
      if (at >= 0) rest.splice(at, 1);
      return at < 0;
    });
    if (missing.length + rest.length > 0) {
      wrong += 1;
      record(`Abweichung auf Seite ${String(i + 1)} (fehlt, zu viel)`, [
        missing.slice(0, 3),
        rest.slice(0, 3),
      ]);
    }
  }
  record('Stichprobe Querverweise (Flächen, abweichende Seiten)', [sampledModel, wrong]);
  expect.soft(wrong, 'Querverweise der Stichprobe').toBe(0);

  // Sprünge aus Berichtsblättern auf Objekte: 500 über die Datei verteilt; der Punkt ist der eines Objekts der Seite.
  const fromReports = links.filter(
    (l) => l.link.view !== null && (l.from < first || l.from >= first + order.length),
  );
  const step = Math.max(1, Math.floor(fromReports.length / 500));
  let sampled = 0;
  let strays = 0;
  for (let i = 0; i < fromReports.length; i += step) {
    const hit = fromReports[i];
    if (hit === undefined) continue;
    const pageId = order[hit.link.to - first];
    const p = targetPoint(pages, hit.link);
    sampled += 1;
    const found =
      pageId !== undefined &&
      p !== null &&
      state.getPageObjectIds(pageId).some((id) => {
        const ref = getObjectReferencePoint(state, id);
        return ref !== null && close([ref.x, ref.y], [p.x, p.y]);
      });
    if (!found) strays += 1;
  }
  record('Sprünge aus Berichten (gesamt, Stichprobe, ohne Objekt am Ziel)', [
    fromReports.length,
    sampled,
    strays,
  ]);
  expect.soft(strays, 'Ziele aus Berichten').toBe(0);
  record('PDF gegen Modell prüfen (s)', (Date.now() - began) / 1000);
}
