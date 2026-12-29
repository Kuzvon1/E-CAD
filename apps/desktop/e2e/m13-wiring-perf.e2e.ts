/**
 * M13 T5, Abnahme 6 (A6): Schritt mit Vorschau auf `perf-wires-2k-3k` (2 000 Symbole, 3 000 Leitungen), höchstens
 * 33 ms, beim Platzieren (mit eingeschaltetem Verbinden) und beim Verschieben. Allein ausführen.
 *
 * Gemessen wird wie beim Budget aus M12 (`m13-wiring.sweep`): die Verarbeitung des Zeigerereignisses samt Plan.
 * Zusätzlich darf die Vorschau die Zeit bis nach dem Frame im Median um höchstens 4 ms gegenüber `Strg` (ohne
 * Vorschau) verlängern. Die absolute Framezeit steht im Protokoll.
 *
 * Verschoben wird entlang einer Rasterspalte mit Einsetzstellen, damit die Vorschau wirklich Leitungen zeigt.
 * Während des Ziehens zeichnet die Szene nur die betroffenen Kacheln neu (ADR 0075, Nachtrag M13).
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  startPlacing,
  stubOpenPath,
  waitForRender,
} from './helpers';
import { insertionPath } from './m13-wiring.path';
import { record, sweep, type Steps } from './m13-wiring.sweep';

const StepBudgetMs = 33;
/** Höchster Aufschlag der Vorschau auf die Zeit bis nach dem Frame (Median). */
const PreviewFrameCostMs = 4;

async function withPerfPage(
  run: (page: Page, app: ElectronApplication) => Promise<void>,
): Promise<void> {
  const file = process.env['ECAD_PERF_WIRES_FILE'];
  if (file === undefined) throw new Error('ECAD_PERF_WIRES_FILE fehlt (globalSetup)');
  const { app, page } = await launchApp(undefined, { autoConnect: true });
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 5000', {
      timeout: 30_000,
    });
    await waitForRender(page);
    await run(page, app);
  } finally {
    await closeApp(app);
  }
}

test('A6: Schritt mit Vorschau beim Platzieren', async () => {
  test.setTimeout(180_000);
  await withPerfPage(async (page) => {
    for (const query of ['Sicherung, 1-polig', 'Schützspule']) {
      await startPlacing(page, query);
      // Erster Schritt: Netze werden einmal gerechnet; er zählt mit.
      const placing = await sweep(page, [0.1, 0.1], [0.9, 0.9], 150, false);
      record(`Platzieren ${query}`, placing);
      const plain = await sweep(page, [0.1, 0.1], [0.9, 0.9], 150, false, true);
      record(`Platzieren ${query} ohne Vorschau`, plain);
      expect(placing.planned).toBeGreaterThan(0);
      expect(placing.planAfterMax).toBeLessThanOrEqual(1);
      expect(placing.step.max).toBeLessThanOrEqual(StepBudgetMs);
      expect(placing.frame.median - plain.frame.median).toBeLessThanOrEqual(PreviewFrameCostMs);
      await page.keyboard.press('Escape');
    }
  });
});

/** Zieht ein loses Symbol über Leitungen hinweg, einmal ohne Vorschau (`Strg`), einmal mit. */
async function measureMoving(): Promise<{ plain: Steps; moving: Steps }> {
  const file = process.env['ECAD_PERF_WIRES_FILE'];
  if (file === undefined) throw new Error('ECAD_PERF_WIRES_FILE fehlt (globalSetup)');
  const path = await insertionPath(file, 'protection/fuse.1p.symbol.json');
  const results: { plain: Steps; moving: Steps }[] = [];
  await withPerfPage(async (page, app) => {
    // Ein loses Symbol setzen (`Strg`: ohne Leitungen) und entlang der Spalte ziehen.
    await startPlacing(page, 'Sicherung, 1-polig');
    const box = await page.getByTestId('overlay-canvas').boundingBox();
    if (box === null) throw new Error('canvas');
    const start = await pagePoint(page, path.x, path.from);
    const end = await pagePoint(page, path.x, path.to);
    await page.keyboard.down('Control');
    await page.mouse.click(start.x, start.y);
    await page.keyboard.up('Control');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 5001');
    await page.getByTestId('tool-select').click();
    const at = (p: { x: number; y: number }): [number, number] => [
      (p.x - box.x) / box.width,
      (p.y - box.y + 3) / box.height,
    ];
    // Vergleichswert ohne Vorschau (`Strg` gehalten), danach zurückgenommen.
    const plain = await sweep(page, at(start), at(end), 150, true, true);
    record('Verschieben ohne Vorschau', plain);
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 5001');
    const moving = await sweep(page, at(start), at(end), 150, true);
    record('Verschieben', moving);
    results.push({ plain, moving });
  });
  const [result] = results;
  if (result === undefined) throw new Error('nicht gemessen');
  return result;
}

test('A6: Vorschau beim Verschieben verlängert den Frame kaum', async () => {
  test.setTimeout(180_000);
  const { plain, moving } = await measureMoving();
  expect(moving.planned).toBeGreaterThan(0);
  expect(moving.planAfterMax).toBeLessThanOrEqual(1);
  expect(moving.handlerMax).toBeLessThanOrEqual(StepBudgetMs);
  expect(moving.frame.median - plain.frame.median).toBeLessThanOrEqual(PreviewFrameCostMs);
});

test('A6: Schritt mit Vorschau beim Verschieben', async () => {
  test.setTimeout(180_000);
  const { moving } = await measureMoving();
  expect(moving.planned).toBeGreaterThan(0);
  expect(moving.step.max).toBeLessThanOrEqual(StepBudgetMs);
});
