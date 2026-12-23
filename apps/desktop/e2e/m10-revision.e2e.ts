import { mkdirSync, mkdtempSync } from 'node:fs';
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
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

/**
 * M10 E2E G2 (docs/plans/M10.md), Teil ohne Schriftfeld und PDF: Revision A freigeben, zwei Änderungen, B
 * freigeben; die Seitenliste nennt genau diese Seiten; Vergleich, Undo, Speichern. Bildschirmfotos in
 * `tmp/m10`.
 */

const Shots = join(process.cwd(), '..', '..', 'tmp', 'm10');

async function screenshot(page: Page, name: string): Promise<void> {
  mkdirSync(Shots, { recursive: true });
  await page.screenshot({ path: join(Shots, `${name}.png`) });
}

async function newPage(page: Page): Promise<void> {
  await page.getByTestId('tab-pages').click();
  await page.getByTestId('nav-new-page').click();
  await waitForRender(page);
}

async function openPage(page: Page, index: number): Promise<void> {
  await page.getByTestId('tab-pages').click();
  await page.getByTestId('nav-page').nth(index).dblclick();
  await waitForRender(page);
}

async function release(page: Page): Promise<void> {
  await page.getByTestId('revision-release').click();
  const dialog = page.getByTestId('release-dialog');
  await expect(dialog.getByTestId('revision-page').first()).toBeVisible();
}

test('G2: freigeben, ändern mit Rückfrage, wieder freigeben, vergleichen', async () => {
  test.setTimeout(150_000);
  const file = join(mkdtempSync(join(tmpdir(), 'ecad-m10-g2-')), 'revision.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1280, 860);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await newPage(page);
    await newPage(page);
    await expect(page.getByTestId('nav-page')).toHaveCount(3);

    // Revision A: beginnen und freigeben, nur mit der Tastatur bestätigt
    await clickMenu(app, 'tools.manageRevisions');
    const window = page.getByTestId('revision-window');
    await window.getByTestId('revision-new').click();
    const start = page.getByTestId('revision-start');
    await expect(start.getByTestId('revision-label')).toHaveValue('A');
    await start.getByTestId('revision-author').fill('Anwender');
    await start.getByTestId('revision-description').fill('Erstausgabe');
    await start.getByTestId('revision-description').press('Enter');
    await release(page);
    const releaseDialog = page.getByTestId('release-dialog');
    await expect(releaseDialog.getByTestId('revision-page')).toHaveCount(3);
    await expect(releaseDialog.getByTestId('sign-name')).toHaveValue('Anwender');
    await releaseDialog.getByTestId('sign-name').press('Enter');
    await expect(releaseDialog).toBeHidden();
    await expect(window.getByTestId('revision-row')).toHaveAttribute('data-status', 'released');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision A: freigegeben');

    // erste Änderung: Rückfrage, danach läuft sie weiter
    await openPage(page, 1);
    await startPlacing(page, 'Schützspule');
    // nur klicken: `placeAt` drückte danach Esc und schlösse die Rückfrage
    const point = await pagePoint(page, 100, 100);
    await page.mouse.move(point.x, point.y);
    await page.mouse.click(point.x, point.y);
    const prompt = page.getByTestId('revision-prompt');
    await expect(prompt).toContainText('Revision A ist freigegeben');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await screenshot(page, 'g2-rueckfrage');
    await prompt.getByTestId('revision-description').fill('Spulen ergänzt');
    await prompt.getByTestId('revision-description').press('Enter');
    await expect(prompt).toBeHidden();
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision B: in Arbeit');
    await page.keyboard.press('Escape'); // Platzieren beenden

    // zweite Änderung auf der dritten Seite
    await openPage(page, 2);
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[120, 100]]);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');

    await clickMenu(app, 'tools.manageRevisions');
    await release(page);
    await expect(releaseDialog.getByTestId('revision-page')).toHaveCount(2);
    await expect(releaseDialog.getByTestId('revision-page').locator('td:first-child')).toHaveText([
      '/2',
      '/3',
    ]);
    await screenshot(page, 'g2-freigabe');
    await releaseDialog.getByTestId('sign-name').press('Enter');
    await expect(releaseDialog).toBeHidden();

    // Vergleich A → B
    await window.getByTestId('compare-from').selectOption({ label: 'Revision A' });
    await window.getByTestId('compare-to').selectOption({ label: 'Revision B' });
    await window.getByTestId('compare-run').click();
    await expect(window.getByTestId('compare-change')).not.toHaveCount(0);
    await window.getByTestId('revision-compare').scrollIntoViewIfNeeded();
    await screenshot(page, 'g2-vergleich');
    await page.keyboard.press('Escape');

    // Undo der Freigabe B geht (nur die Revision ändert sich), Redo ebenso
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision B: in Arbeit');
    await clickMenu(app, 'edit.redo');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision B: freigegeben');

    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');
    await clickMenu(app, 'file.close');
    const saved = await stateOfFile(file);
    const revisions = saved.getRevisionIds().map((id) => saved.revisions.get(id));
    expect(revisions.map((r) => r?.label)).toEqual(['A', 'B']);
    expect(revisions[1]?.pages.map((p) => [p.designation, p.change])).toEqual([
      ['/2', 'changed'],
      ['/3', 'changed'],
    ]);

    // nach dem Neuöffnen sind beide Stände vergleichbar
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    await clickMenu(app, 'tools.manageRevisions');
    await window.getByTestId('compare-from').selectOption({ label: 'Revision A' });
    await window.getByTestId('compare-run').click();
    await expect(window.getByTestId('compare-change')).not.toHaveCount(0);
    await expect(window.getByTestId('revision-states-missing')).toBeHidden();
  } finally {
    await closeApp(app);
  }
});
