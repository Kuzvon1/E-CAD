import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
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
 * M9 QA-Befund: Der Berichtsbaum verdrängte die Seitenliste. Beide Bereiche müssen benutzbar bleiben,
 * jeder rollt für sich, das Fenster selbst rollt nie.
 */

const Sizes = [
  { width: 1600, height: 1000 },
  { width: 1280, height: 720 },
] as const;

/** Optional: Ordner für Bildschirmfotos (Sichtprüfung). */
async function screenshot(page: Page, name: string): Promise<void> {
  const dir = process.env['ECAD_SCREENSHOT_DIR'];
  if (dir === undefined) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

async function resize(app: ElectronApplication, page: Page, size: (typeof Sizes)[number]) {
  await setContentSize(app, size.width, size.height);
  await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(size.height);
}

async function expectUsable(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return {
      x: root.scrollWidth - root.clientWidth,
      y: root.scrollHeight - root.clientHeight,
    };
  });
  expect(overflow).toEqual({ x: 0, y: 0 });
  const list = await page.getByTestId('page-tree').boundingBox();
  expect(list?.height ?? 0).toBeGreaterThan(60);
  await expect(page.getByTestId('report-tree-toggle')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('report-tree-manage')).toBeInViewport({ ratio: 1 });
}

/** Wählt die Seite mit echtem Mausklick und öffnet sie per Doppelklick. */
async function openByClick(page: Page, index: number): Promise<void> {
  const entry = page.getByTestId('nav-page').nth(index);
  await entry.click({ timeout: 5_000 });
  await expect(entry).toHaveClass(/selected/);
  await entry.dblclick({ timeout: 5_000 });
  await expect(entry).toHaveAttribute('aria-current', 'page');
}

test('M9: Seitenliste und Berichtsbaum bleiben beide benutzbar, das Fenster rollt nie', async () => {
  test.setTimeout(180_000);
  const fixture = await createArticleFixture(mkdtempSync(join(tmpdir(), 'ecad-m9nav-')));
  const { app, page } = await launchApp();
  try {
    await resize(app, page, Sizes[0]);
    await stubOpenPath(app, fixture.file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    await clickMenu(app, 'reports.createDefaults');
    await expect(page.getByTestId('report-tree-front')).toBeVisible();
    await expect(page.getByTestId('report-tree-back')).toBeVisible();
    const reportPages = page.getByTestId('report-tree-page');
    await expect(reportPages.first()).toBeAttached();

    for (const size of Sizes) {
      await resize(app, page, size);
      await screenshot(page, `navigator-${String(size.height)}`);
      await expectUsable(page);
      await openByClick(page, 1);
      await openByClick(page, 0);
      // letzte Berichtsseite: der Berichtsbaum rollt für sich
      await reportPages.last().click({ timeout: 5_000 });
      await expect(page.getByTestId('report-page-view-title')).toBeVisible();
      await page.getByTestId('report-page-view-close').click();
      await expectUsable(page);
      // Tastatur: Berichtsseite fokussieren und mit Enter öffnen
      await reportPages.first().focus();
      await expect(reportPages.first()).toBeInViewport();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('report-page-view-title')).toBeVisible();
      await page.getByTestId('report-page-view-close').click();
    }

    // viele Seiten
    const pageCount = await page.getByTestId('nav-page').count();
    await page.getByTestId('nav-page').first().click();
    for (let i = 1; i <= 30; i++) {
      await page.getByTestId('nav-duplicate').click();
      await expect(page.getByTestId('nav-page')).toHaveCount(pageCount + i);
    }
    for (const size of Sizes) {
      await resize(app, page, size);
      await screenshot(page, `navigator-viele-${String(size.height)}`);
      await expectUsable(page);
      const scrolls = await page
        .getByTestId('page-tree')
        .evaluate((el) => el.scrollHeight > el.clientHeight);
      expect(scrolls).toBe(true);
      await openByClick(page, pageCount + 29);
      await openByClick(page, 0);
      await expectUsable(page);

      // eingeklappt: die Seitenliste erhält den Platz
      const before = (await page.getByTestId('page-tree').boundingBox())?.height ?? 0;
      await page.getByTestId('report-tree-toggle').click();
      await expect(reportPages).toHaveCount(0);
      await screenshot(page, `navigator-zu-${String(size.height)}`);
      await expectUsable(page);
      const after = (await page.getByTestId('page-tree').boundingBox())?.height ?? 0;
      expect(after).toBeGreaterThan(before);
      await openByClick(page, pageCount + 29);
      await openByClick(page, 0);
      await page.getByTestId('report-tree-toggle').click();
      await expect(reportPages.first()).toBeAttached();
    }
  } finally {
    await closeApp(app);
  }
});
