import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  setContentSize,
  stubOpenPath,
  waitForRender,
} from './helpers';
import { createArticleFixture } from './m6-reports.fixture';

/**
 * M6 E2E (docs/plans/M6.md, T11-3): Suchen/Ersetzen über das Projekt. „-K1“ findet das Kennzeichen
 * (nicht ersetzbar), „Ersetzen“ ändert nur ersetzbare Treffer (Texte, Funktionstexte …), Undo.
 */

async function sendMenuCommand(app: ElectronApplication, command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, cmd) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('editor:menu-command', { command: cmd });
  }, command);
}

test('M6 Suchen/Ersetzen: Kennzeichen finden, nur ersetzbare Treffer ersetzen, Undo', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m6search-'));
  const fixture = await createArticleFixture(dir);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, fixture.file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('foerderband-artikel.ecad');
    await waitForRender(page);

    await clickMenu(app, 'tools.findReplace');
    await expect(page.getByTestId('search-panel')).toBeVisible();

    // Kennzeichen: gefunden, aber nicht ersetzbar
    await page.getByTestId('search-text').fill('-K1');
    await page.getByTestId('search-run').click();
    const designation = page.locator('[data-testid=search-hit][data-scope=deviceDesignation]');
    await expect(designation).toHaveCount(1);
    await expect(designation).toHaveAttribute('data-replaceable', 'false');
    await expect(designation.getByTestId('search-hit-select')).toBeDisabled();

    // Springen zu einem Treffer
    await designation.getByRole('button').click();

    // Ersetzen: nur ersetzbare Treffer
    await page.getByTestId('search-text').fill('Motor');
    await page.getByTestId('search-run').click();
    const hits = page.getByTestId('search-hit');
    const total = await hits.count();
    const replaceable = await page
      .locator('[data-testid=search-hit][data-replaceable=true]')
      .count();
    expect(total).toBeGreaterThan(0);
    expect(replaceable).toBeGreaterThan(0);
    await page.getByTestId('search-replacement').fill('Antrieb');
    await page.getByTestId('search-replace-all').click();
    await expect(page.getByTestId('search-info')).toBeVisible();
    await expect(hits).toHaveCount(total - replaceable);
    await expect(page.locator('[data-testid=search-hit][data-replaceable=true]')).toHaveCount(0);
    await page.getByTestId('search-text').fill('Antrieb');
    await page.getByTestId('search-run').click();
    await expect(page.locator('[data-testid=search-hit][data-replaceable=true]')).toHaveCount(
      replaceable,
    );

    // Undo
    await page.getByTestId('workspace').click({ position: { x: 5, y: 5 } });
    await sendMenuCommand(app, 'undo');
    await page.getByTestId('search-text').fill('Motor');
    await page.getByTestId('search-run').click();
    await expect(hits).toHaveCount(total);
  } finally {
    await closeApp(app);
  }
});
