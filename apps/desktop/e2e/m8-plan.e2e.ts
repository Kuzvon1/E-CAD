import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { CsvTable, EcadRendererApiM6 } from '@ecad/core/contracts';
import { latin1, parsePdf, streamOf } from '../../../packages/io/test/helpers';
import {
  canvasPixels,
  clickMenu,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createCabinetFixture } from './m8-cabinet.fixture';

/**
 * M8 E2E G2 (docs/plans/M8.md, T9): Beispielschrank öffnen → Seite /4 zeigt beide Ansichten → Aufbauplan
 * als PDF (1 Seite A3 mit `500`, `700`, `-K1`, `1:5`) → Verdrahtungsliste als CSV = Golden →
 * Artikelbreite ändern → Ansicht und Liste aktualisiert. Dazu die Bearbeitung der Ansicht auf der Seite.
 */

const shots = join(tmpdir(), 'ecad-m8t9-shots');
mkdirSync(shots, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, `${name}.png`) });

const WiringGolden = resolve(
  import.meta.dirname,
  '../../../packages/core/test/fixtures/m8/beispielschrank.wiring-list.expected.json',
);

async function openPlanPage(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await setContentSize(app, 1600, 1000);
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await waitForRender(page);
  await page.getByTestId('nav-page').filter({ hasText: 'Schaltschrankaufbau' }).dblclick();
  await expect(page.getByTestId('status-objects')).toContainText('2');
  await waitForRender(page);
}

/** Seiten, Blattgröße (mm) und alle Texte eines PDF (über die `ToUnicode`-Tabellen). */
function readPdf(path: string): { pages: number; sheet: number[]; texts: string[] } {
  const pdf = parsePdf(new Uint8Array(readFileSync(path)));
  const dicts = [...pdf.objects.values()].map((o) => o.dict);
  const pageDicts = dicts.filter((d) => /\/Type \/Page\b(?!s)/.test(d));
  const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(pageDicts[0] ?? '');
  const streams = [...pdf.objects.keys()]
    .filter((id) => pdf.objects.get(id)?.stream !== null)
    .map((id) => latin1(streamOf(pdf, id)));
  const unicode = new Map<string, string>();
  for (const stream of streams) {
    for (const block of stream.matchAll(/beginbfchar\n([\s\S]*?)\nendbfchar/g)) {
      for (const m of (block[1] ?? '').matchAll(/<([0-9A-F]{4})> <([0-9A-F]+)>/g)) {
        const units = (m[2] ?? '').match(/.{4}/g) ?? [];
        unicode.set(m[1] ?? '', String.fromCharCode(...units.map((u) => parseInt(u, 16))));
      }
    }
  }
  const texts = streams.flatMap((stream) =>
    [...stream.matchAll(/<([0-9A-F]+)> Tj/g)].map((m) =>
      ((m[1] ?? '').match(/.{4}/g) ?? []).map((g) => unicode.get(g) ?? '?').join(''),
    ),
  );
  return {
    pages: pageDicts.length,
    sheet: [Number(box?.[1]), Number(box?.[2])].map((pt) => Math.round((pt * 25.4) / 72)),
    texts,
  };
}

/** CSV im Dialekt `excelDe` (Trennzeichen `;`, Anführungszeichen); Formelschutz `'` entfällt. */
function parseCsv(csv: string): string[][] {
  const rows: string[][] = [[]];
  for (const m of csv.matchAll(/("(?:[^"]|"")*"|[^;\r\n]*)(;|\r\n|$)/g)) {
    const [, cell = '', end] = m;
    const text = cell.startsWith('"') ? cell.slice(1, -1).replaceAll('""', '"') : cell;
    rows.at(-1)?.push(text.replace(/^'/, ''));
    if (end === '\r\n') rows.push([]);
    if (end === '') break;
  }
  return rows.filter((row) => row.length > 1);
}

async function exportWiringCsv(
  app: ElectronApplication,
  page: Page,
  path: string,
): Promise<string[][]> {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('editor:menu-command', {
      command: 'showReports',
    });
  });
  await expect(page.getByTestId('report-window')).toBeVisible();
  await page.getByTestId('report-kind').selectOption('cabinetWiringList');
  await expect(page.getByTestId('report-page-title')).toHaveAttribute('data-page-count', /[1-9]/);
  await stubSavePath(app, path);
  const win = page.getByTestId('report-window');
  const before = Number(await win.getAttribute('data-export-seq'));
  await page.getByTestId('report-export-csv').click();
  await expect(win).toHaveAttribute('data-export-seq', String(before + 1));
  await shot(page, '04-verdrahtungsliste');
  await page.getByTestId('report-close').click();
  return parseCsv(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

/** Legt den Artikel mit neuer Breite in die (leere, eigene) Stammdatenbank und übernimmt ihn ins Projekt. */
async function widenArticle(
  app: ElectronApplication,
  page: Page,
  file: string,
  orderNumber: string,
  widthMm: number,
): Promise<void> {
  const article = [...(await stateOfFile(file)).articles.values()].find(
    (a) => a.orderNumber === orderNumber,
  );
  if (article === undefined) throw new Error('Artikel fehlt');
  const { id: _id, ...data } = article;
  const record = { ...data, dimensions: { ...data.dimensions, width: widthMm * 100 } };
  const ok = await page.evaluate(async (entry) => {
    const api = (globalThis as unknown as { ecad: EcadRendererApiM6 }).ecad;
    return (await api.articles.upsert([entry], 'addAndUpdate')).ok;
  }, record);
  expect(ok).toBe(true);
  await clickMenu(app, 'tools.manageProjectArticles');
  await expect(page.getByTestId('project-articles-window')).toBeVisible();
  await page.getByTestId('project-articles-update-all').click();
  await expect(page.getByTestId('project-articles-message')).toBeVisible();
  await page.getByTestId('project-articles-window').getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('project-articles-window')).toHaveCount(0);
}

test('M8 G2: Aufbauplan als PDF, Verdrahtungsliste als CSV, Aktualisierung nach Artikeländerung', async () => {
  test.setTimeout(150_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m8g2-'));
  const file = await createCabinetFixture(dir, false);
  const { app, page } = await launchApp();
  try {
    await openPlanPage(app, page, file);
    await shot(page, '01-seite-4');

    // --- PDF über den Menübefehl ------------------------------------------------------------------
    const pdfPath = join(shots, 'aufbauplan.pdf');
    await stubSavePath(app, pdfPath);
    await clickMenu(app, 'tools.exportCabinetPlanPdf');
    await expect(page.getByTestId('message')).toContainText('Aufbauplan als PDF gespeichert');
    const pdf = readPdf(pdfPath);
    expect(pdf.pages).toBe(1);
    expect(pdf.sheet).toEqual([420, 297]);
    for (const text of ['500', '700', '-K1']) expect(pdf.texts).toContain(text);
    expect(pdf.texts.some((t) => t.includes('1:5'))).toBe(true);

    // --- Verdrahtungsliste = Golden ----------------------------------------------------------------
    const golden = JSON.parse(readFileSync(WiringGolden, 'utf8')) as CsvTable;
    const before = await exportWiringCsv(app, page, join(dir, 'vdl.csv'));
    expect(before).toEqual([golden.header, ...golden.rows].map((row) => row.map(String)));

    // --- Artikelbreite ändern: Ansicht und Liste folgen -------------------------------------------
    await waitForRender(page);
    const pixels = await canvasPixels(page);
    await widenArticle(app, page, file, 'BWN-SC-9-24', 55);
    await expect.poll(() => canvasPixels(page)).not.toBe(pixels);
    await shot(page, '05-breite-geaendert');
    const after = await exportWiringCsv(app, page, join(dir, 'vdl-neu.csv'));
    expect(after).toHaveLength(before.length);
    expect(after).not.toEqual(before);
  } finally {
    await closeApp(app);
  }
});

test('M8 T9: Ansicht auf der Seite einfügen, verschieben, einstellen, löschen, öffnen', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m8t9-'));
  const file = await createCabinetFixture(dir, false);
  const { app, page } = await launchApp();
  const click = async (x: number, y: number): Promise<void> => {
    const p = await pagePoint(page, x, y);
    await page.mouse.click(p.x, p.y);
  };
  try {
    await openPlanPage(app, page, file);
    const objects = page.getByTestId('status-objects');

    // --- Doppelklick öffnet das Fenster mit der Fläche -------------------------------------------
    const inPlate = await pagePoint(page, 110, 115);
    await page.mouse.dblclick(inPlate.x, inPlate.y);
    await expect(page.getByTestId('cabinet-window')).toBeVisible();
    await shot(page, '02-doppelklick');
    await page.getByTestId('cabinet-window').getByTestId('dialog-cancel').click();

    // --- Einfügen, einstellen, verschieben, löschen ----------------------------------------------
    await page.getByTestId('cabinet-view-surface').selectOption({ label: 'Schaltschrank S1: Tür' });
    await page.getByTestId('cabinet-view-scale').selectOption('15');
    await page.getByTestId('cabinet-view-insert').click();
    await click(360, 60);
    await expect(objects).toContainText('3');
    await expect(page.getByTestId('prop-cabinetView.scale')).toHaveValue('15');
    await shot(page, '03-eingefuegt');
    await page.getByTestId('prop-cabinetView.scale').fill('20');
    await page.getByTestId('prop-cabinetView.scale').press('Enter');
    await expect(page.getByTestId('prop-cabinetView.scale')).toHaveValue('20');

    const positionX = page.getByTestId('prop-geometry.position.x');
    const x0 = await positionX.inputValue();
    const from = await pagePoint(page, 370, 70);
    const to = await pagePoint(page, 370, 100);
    const sideways = await pagePoint(page, 350, 100);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.move(sideways.x, sideways.y, { steps: 5 });
    await page.mouse.up();
    await expect(positionX).not.toHaveValue(x0);

    await page.keyboard.press('r');
    await expect(page.getByTestId('message')).toContainText('nicht drehen oder spiegeln');
    await clickMenu(app, 'edit.delete');
    await expect(objects).toContainText('2');

    // --- Bemaßungswerkzeug legt in einer Ansicht nichts an ----------------------------------------
    await page.getByTestId('tool-dimension').click();
    await click(110, 115);
    await expect(page.getByTestId('status-notice')).toContainText('keine Handmaße');
    await shot(page, '06-bemassung-hinweis');
    await expect(objects).toContainText('2');
    await page.getByTestId('tool-select').click();

    // --- Neue Aufbauplan-Seite: die App wechselt dorthin ------------------------------------------
    await clickMenu(app, 'tools.createCabinetLayoutPage');
    await page.getByTestId('cabinet-layout-title').fill('Zweiter Plan');
    await page.getByTestId('cabinet-layout-dialog').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('cabinet-layout-dialog')).toHaveCount(0);
    await expect(objects).toContainText('2');
    await waitForRender(page);
    await shot(page, '07-neue-seite');
    await stubSavePath(app, join(shots, 'aufbauplan-zwei-seiten.pdf'));
    await clickMenu(app, 'tools.exportCabinetPlanPdf');
    await expect(page.getByTestId('message')).toContainText('Aufbauplan als PDF gespeichert');
    expect(readPdf(join(shots, 'aufbauplan-zwei-seiten.pdf')).pages).toBe(2);
  } finally {
    await closeApp(app);
  }
});
