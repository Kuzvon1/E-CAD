/**
 * M15 T8, Drucken: Dialog mit ersetztem Drucker (Aufträge, Papier, Maßstab), ohne Drucker bedienbar, Ausgabe in eine
 * Datei am Aufbauplan nachgemessen (100 mm ± 0,1 mm). Es geht nie etwas an einen Drucker des Rechners.
 * Mit `ECAD_E2E_SHOTS=<Ordner>` entstehen Bildschirmfotos.
 */
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { measurePrintFile } from '@ecad/io';
import {
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  setContentSize,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createCabinetFixture } from './m8-cabinet.fixture';

const Shots = process.env['ECAD_E2E_SHOTS'] ?? '';

async function shot(page: Page, name: string): Promise<void> {
  if (Shots === '') return;
  mkdirSync(Shots, { recursive: true });
  await page.screenshot({ path: join(Shots, `${name}.png`) });
}

interface Sent {
  readonly paper: string;
  readonly orientation: string;
  readonly factors: number[];
  readonly copies: number;
  readonly color: boolean;
  readonly duplex: string;
  readonly printer: string;
}

/** Ersetzt den Druckweg in Main: nichts erreicht einen Drucker. */
async function fakePrinter(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const g = globalThis as unknown as { ecadPrintBackend: unknown; __sent: unknown[] };
    g.__sent = [];
    g.ecadPrintBackend = {
      printers: () => Promise.resolve([{ name: 'test', displayName: 'Testdrucker' }]),
      print: (
        job: { paper: string; orientation: string; sheets: { factor: number }[] },
        _html: string,
        _images: unknown,
        target: { printerName: string; copies: number; color: boolean; duplex: string },
      ) => {
        g.__sent.push({
          paper: job.paper,
          orientation: job.orientation,
          factors: job.sheets.map((s) => s.factor),
          copies: target.copies,
          color: target.color,
          duplex: target.duplex,
          printer: target.printerName,
        });
        return Promise.resolve({ ok: true, value: null });
      },
      toPdf: () => Promise.resolve({ ok: false, error: { code: 'INTERNAL' } }),
    };
  });
}

const sent = (app: ElectronApplication): Promise<Sent[]> =>
  app.evaluate(() => (globalThis as unknown as { __sent: Sent[] }).__sent);

/** Beispielschrank mit Aufbauplan öffnen und dort zwei Strecken von 100 mm zeichnen. */
async function cabinetPlan(): Promise<{ app: ElectronApplication; page: Page; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-print-'));
  const file = await createCabinetFixture(dir, false);
  const { app, page } = await launchApp();
  await setContentSize(app, 1600, 1000);
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await waitForRender(page);
  // Die Aufbauplanseite ist die letzte im Seitenbaum.
  const last = page.getByTestId('nav-page').last();
  await expect(last).toContainText('Schaltschrankaufbau');
  await last.dblclick();
  await waitForRender(page);
  return { app, page, dir };
}

const openPrint = async (app: ElectronApplication, page: Page) => {
  await clickMenu(app, 'file.print');
  const dialog = page.getByTestId('print-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
};

test('Dialog nennt Papier, Maßstab und Bogen; Aufträge an den ersetzten Drucker', async () => {
  const { app, page } = await cabinetPlan();
  await fakePrinter(app);
  const dialog = await openPrint(app, page);
  await expect(page.getByTestId('print-mode-actual')).toBeChecked();
  await expect(page.getByTestId('print-selection-current')).toBeChecked();
  await expect(page.getByTestId('print-paper-needed')).toContainText('A3 Querformat (1 Bogen)');
  await expect(page.getByTestId('print-factor')).toContainText('100 %');
  await shot(page, 'druckdialog');

  await page.getByTestId('print-selection-all').check();
  await expect(page.getByTestId('print-preview-label')).toContainText('Blatt 1 von');
  const total = Number(
    /von (\d+)/.exec(await page.getByTestId('print-preview-label').innerText())?.[1],
  );
  expect(total).toBeGreaterThan(1);
  await page.getByTestId('print-next').click();
  await expect(page.getByTestId('print-preview-label')).toContainText('Blatt 2 von');
  await page.getByTestId('print-mode-fit').check();
  await page.getByTestId('print-paper').selectOption('A4');
  await expect(page.getByTestId('print-paper-needed')).toContainText('A4');
  await expect(page.getByTestId('print-factor')).toContainText('verkleinert auf');
  await page.getByTestId('print-copies').fill('2');
  await page.getByTestId('print-duplex').selectOption('longEdge');
  await page.getByTestId('print-color').uncheck();
  await shot(page, 'druckdialog-anpassen');
  await dialog.getByTestId('dialog-ok').click();
  await expect(page.getByText(`An den Drucker gesendet: ${String(total)} Blätter`)).toBeVisible();

  const jobs = await sent(app);
  expect(jobs.flatMap((j) => j.factors)).toHaveLength(total);
  for (const job of jobs) {
    expect(job).toMatchObject({
      paper: 'A4',
      copies: 2,
      color: false,
      duplex: 'longEdge',
      printer: 'test',
    });
    for (const factor of job.factors) expect(factor).toBeLessThan(1);
  }
  await closeApp(app);
});

/** Längen (1/100 mm) der waagerechten und senkrechten Strecken eines Blatts. */
function lengths(sheet: { lines: readonly { x1: number; y1: number; x2: number; y2: number }[] }) {
  return {
    horizontal: sheet.lines
      .filter((l) => Math.abs(l.y1 - l.y2) < 1)
      .map((l) => Math.abs(l.x2 - l.x1)),
    vertical: sheet.lines
      .filter((l) => Math.abs(l.x1 - l.x2) < 1)
      .map((l) => Math.abs(l.y2 - l.y1)),
  };
}

const measured = (file: string) => {
  const result = measurePrintFile(
    new Uint8Array(readFileSync(file)),
    (data, max) => new Uint8Array(inflateSync(data, { maxOutputLength: max })),
  );
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
};

test('ohne Drucker: Datei in wirklicher Größe, 100 mm nachgemessen; auf A4 mit Maßstab', async () => {
  const { app, page, dir } = await cabinetPlan();
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents;
    if (contents) contents.getPrintersAsync = () => Promise.resolve([]);
  });
  // Zwei Strecken von je 100 mm auf dem Raster (4 mm).
  await page.getByRole('button', { name: 'Linie', exact: true }).click();
  await clickPage(page, 200, 160);
  await clickPage(page, 300, 160);
  await clickPage(page, 200, 160);
  await clickPage(page, 200, 260);
  await page.keyboard.press('Escape');

  await shot(page, 'aufbauplan');
  let dialog = await openPrint(app, page);
  await expect(page.locator('.print-source')).toContainText('Schaltschrankaufbau');
  await expect(page.getByTestId('print-no-printer')).toContainText('Kein Drucker eingerichtet');
  await expect(page.getByTestId('print-target-file')).toBeChecked();
  await expect(page.getByTestId('print-target-printer')).toBeDisabled();
  await shot(page, 'druckdialog-ohne-drucker');
  const actual = join(dir, 'wirklich.pdf');
  await stubSavePath(app, actual);
  await dialog.getByTestId('dialog-ok').click();
  await expect(page.getByText('PDF-Datei geschrieben: 1 Blatt')).toBeVisible({ timeout: 30_000 });
  const [sheet, more] = measured(actual);
  expect(more).toBeUndefined();
  if (sheet === undefined) throw new Error('no page');
  expect(Math.abs(sheet.width - 42_000)).toBeLessThanOrEqual(50);
  expect(Math.abs(sheet.height - 29_700)).toBeLessThanOrEqual(50);
  const near = (values: number[], wanted: number) =>
    values.reduce((best, v) => Math.min(best, Math.abs(v - wanted)), Infinity);
  const found = lengths(sheet);
  // eslint-disable-next-line no-console -- Messwerte für die Übergabe
  console.log(
    `M15 Druckdatei: 100 mm waagerecht ±${String(near(found.horizontal, 10_000) / 100)} mm,`,
    `senkrecht ±${String(near(found.vertical, 10_000) / 100)} mm,`,
    `Blatt ${String(sheet.width / 100)} × ${String(sheet.height / 100)} mm`,
  );
  expect(near(found.horizontal, 10_000)).toBeLessThanOrEqual(10);
  expect(near(found.vertical, 10_000)).toBeLessThanOrEqual(10);

  dialog = await openPrint(app, page);
  await page.getByTestId('print-mode-fit').check();
  await expect(page.getByTestId('print-factor')).toContainText('verkleinert auf');
  const factor = Math.min(1, (29_700 - 1000) / 42_000, (21_000 - 1000) / 29_700);
  const small = join(dir, 'a4.pdf');
  await stubSavePath(app, small);
  await dialog.getByTestId('dialog-ok').click();
  await expect
    .poll(() => {
      try {
        return measured(small).length;
      } catch {
        return 0;
      }
    })
    .toBe(1);
  const [fitted] = measured(small);
  if (fitted === undefined) throw new Error('no page');
  expect(Math.abs(fitted.width - 29_700)).toBeLessThanOrEqual(50);
  expect(Math.abs(fitted.height - 21_000)).toBeLessThanOrEqual(50);
  expect(near(lengths(fitted).horizontal, 10_000 * factor)).toBeLessThanOrEqual(10);
  expect(near(lengths(fitted).vertical, 10_000 * factor)).toBeLessThanOrEqual(10);
  await closeApp(app);
});
