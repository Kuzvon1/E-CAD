/**
 * M13 T6, Abnahme 6: ein Schritt beim Ziehen eines Textes auf `perf-wires-2k-3k` (2 000 Symbole, 3 000
 * Leitungen), höchstens 33 ms, gemessen wie in `m13-wiring-perf`. Allein ausführen.
 */
import { expect, test } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  waitForRender,
} from './helpers';
import { record, sweep } from './m13-wiring.sweep';

const StepBudgetMs = 33;

/** Mitte (mm) eines Kennzeichens nahe der Blattmitte, das dort auch getroffen wird. */
async function tagNearCenter(file: string): Promise<[number, number]> {
  const { approximateTextMetrics, computeCrossReferences, getMovableTexts, hitMovableText } =
    await import('@ecad/core');
  const state = await stateOfFile(file);
  const model = computeCrossReferences(state);
  const symbols = [...state.pageObjects.values()]
    .flatMap((o) => (o.kind === 'symbol' ? [o] : []))
    .sort(
      (a, b) =>
        Math.hypot(a.position.x - 21_000, a.position.y - 14_850) -
        Math.hypot(b.position.x - 21_000, b.position.y - 14_850),
    );
  for (const symbol of symbols) {
    const [text] = getMovableTexts(state, model, symbol.id, approximateTextMetrics);
    const area = text?.areas[0];
    if (area === undefined) continue;
    const point = { x: (area.minX + area.maxX) / 2, y: (area.minY + area.maxY) / 2 };
    const hit = hitMovableText(state, model, [symbol.id], point, 10, approximateTextMetrics);
    if (hit !== null) return [point.x / 100, point.y / 100];
  }
  throw new Error('kein Text');
}

test('Schritt beim Textziehen auf der großen Seite', async () => {
  test.setTimeout(180_000);
  const file = process.env['ECAD_PERF_WIRES_FILE'];
  if (file === undefined) throw new Error('ECAD_PERF_WIRES_FILE fehlt (globalSetup)');
  const target = await tagNearCenter(file);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 5000', {
      timeout: 30_000,
    });
    await waitForRender(page);
    const box = await page.getByTestId('overlay-canvas').boundingBox();
    if (box === null) throw new Error('canvas');
    const at = await pagePoint(page, target[0], target[1]);
    const from = [(at.x - box.x) / box.width, (at.y - box.y) / box.height] as const;
    const dragging = await sweep(page, from, [from[0] + 0.25, from[1] + 0.25], 150, true);
    record('Text ziehen', dragging);
    // Es wurde der Text gezogen, nicht das Objekt.
    await expect(page.getByTestId('status-text-move')).toBeVisible();
    expect(dragging.step.max).toBeLessThanOrEqual(StepBudgetMs);
    expect(dragging.pickup ?? 0).toBeLessThanOrEqual(StepBudgetMs);
  } finally {
    await closeApp(app);
  }
});
