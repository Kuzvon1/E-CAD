/**
 * M13 T8, Abnahme A1 in der App: Ein Schütz bekommt drei Schließer und zwei Öffner, ohne dass eine
 * Anschlussbezeichnung eingetippt wird; `Projekt prüfen` findet keine doppelte.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  pagePoint,
  placeAt,
  setContentSize,
  startPlacing,
  stateOfFile,
  stubSavePath,
  waitForRender,
} from './helpers';

async function clickAt(page: Page, x: number, y: number): Promise<void> {
  const point = await pagePoint(page, x, y);
  await page.mouse.click(point.x, point.y);
}

/** Neu setzen (eigenes Gerät) und danach über das Kennzeichen dem Schütz -K1 zuordnen. */
async function contact(page: Page, query: string, x: number): Promise<void> {
  await startPlacing(page, query);
  await placeAt(page, [[x, 120]]);
  await page.getByTestId('tool-select').click();
  await clickAt(page, x, 126);
  const field = page.getByTestId('prop-device.designation');
  await expect(field).not.toHaveValue('-K1');
  await field.fill('-K1');
  await field.press('Enter');
  await page.getByTestId('assign-dialog').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('assign-dialog')).toHaveCount(0);
}

test('A1: Schütz mit drei Schließern und zwei Öffnern, Projekt prüfen ohne Doppelung', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m13c-'));
  const file = join(dir, 'kontakte.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[60, 60]]);
    await page.getByTestId('tool-select').click();
    await clickAt(page, 60, 66);
    await expect(page.getByTestId('prop-device.designation')).toHaveValue('-K1');

    let x = 100;
    for (const query of ['Schließer', 'Öffner', 'Schließer', 'Öffner', 'Schließer']) {
      await contact(page, query, x);
      x += 40;
    }

    await clickMenu(app, 'tools.checkProject');
    await expect(page.getByTestId('rule-check-panel')).toBeVisible();
    await expect(page.getByTestId('rule-message').first()).toBeVisible();
    await expect(
      page.locator('[data-testid=rule-message][data-code="device.duplicateConnectionName"]'),
    ).toHaveCount(0);

    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('kontakte.ecad');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    const state = await stateOfFile(file);
    const devices = [...state.devices.values()].filter((d) => d.productCode === 'K1');
    expect(devices).toHaveLength(1);
    const names = [...state.pageObjects.values()]
      .flatMap((o) => (o.kind === 'symbol' && o.deviceId === devices[0]?.id ? [o] : []))
      .sort((a, b) => a.position.x - b.position.x)
      .map((o) =>
        (state.projectSymbols.get(o.symbolId)?.definition.connections ?? [])
          .map((c) => o.connectionNames[c.id] ?? c.defaultName)
          .join('/'),
      );
    expect(names).toEqual(['A1/A2', '13/14', '21/22', '33/34', '41/42', '53/54']);
  } finally {
    await closeApp(app);
  }
});
