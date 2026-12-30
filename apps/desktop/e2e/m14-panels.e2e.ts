/**
 * M14 T8b: Bäume mit der Maus auf- und zuklappen, gleichbleibende Zeichenfläche während der Einfügefolge (auch in
 * schmalen Fenstern und bei 200 % Zoom), Hinweis bei „Artikel zuordnen“ ohne Auswahl.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { getArticleFunctionTemplate } from '@ecad/core';
import type { ArticleData } from '@ecad/core/contracts';
import {
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  waitForRender,
} from './helpers';

const Shots = process.env['ECAD_M14_SHOTS'];
const Contactor: ArticleData = {
  manufacturer: 'Beispiel AG',
  orderNumber: 'S-100',
  typeDesignation: '',
  description: 'Schütz, dreipolig',
  category: '',
  unit: 'piece',
  price: null,
  dimensions: { width: null, height: null, depth: null },
  datasheetUrl: '',
  eclassCode: '',
  eclassVersion: '',
  accessories: [],
  properties: {},
  functions: getArticleFunctionTemplate('contactor3pNoNc'),
};

async function start(run: (app: ElectronApplication, page: Page) => Promise<void>): Promise<void> {
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    const stored = await page.evaluate(
      async (a) => (await window.ecad.articles.upsert([a], 'addAndUpdate')).ok,
      Contactor,
    );
    expect(stored).toBe(true);
    await run(app, page);
  } finally {
    await clickMenu(app, 'view.uiZoomReset');
    await closeApp(app);
  }
}

async function insertContactor(app: ElectronApplication, page: Page): Promise<void> {
  await clickMenu(app, 'insert.device');
  await page.getByTestId('device-insert-search').fill('S-100');
  await page.locator('[data-testid=device-insert-row][data-order-number="S-100"]').click();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('device-insert-dialog')).toBeHidden();
}

async function shot(app: ElectronApplication, name: string): Promise<void> {
  if (Shots === undefined) return;
  // Aus dem Fenster selbst: `page.screenshot` schneidet bei vergrößerter Oberfläche ab.
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const image = await BrowserWindow.getAllWindows()[0]?.webContents.capturePage();
    return image?.toPNG().toString('base64') ?? '';
  });
  writeFileSync(join(Shots, `${name}.png`), Buffer.from(png, 'base64'));
}

/** Größe der Zeichenfläche; springt das Blatt, ändert sie sich. */
const canvasSize = async (page: Page): Promise<string> => {
  const box = await page.getByTestId('overlay-canvas').boundingBox();
  return `${String(box?.width)} x ${String(box?.height)}`;
};

test('Geräteliste und Seitenbaum mit der Maus auf- und zuklappen', async () => {
  test.setTimeout(120_000);
  await start(async (app, page) => {
    await insertContactor(app, page);
    await clickPage(page, 100, 200);
    await page.keyboard.press('Escape');
    await page.getByTestId('tab-devices').click();
    const tree = page.getByTestId('device-tree');
    const device = page.getByTestId('device-row');
    await expect(device).toHaveAttribute('aria-expanded', 'false');
    const arrow = tree.getByRole('button', { name: '-K1 aufklappen' });
    const box = await arrow.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
    await arrow.click();
    await expect(device).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('device-free-function')).toHaveCount(3);
    // Umklappen wählt nicht aus; der Doppelklick auf die Zeile springt weiter zur Darstellung.
    await expect(device).toHaveAttribute('aria-selected', 'false');
    await shot(app, 'liste-pfeil');
    await device.click();
    await expect(device).toHaveAttribute('aria-selected', 'true');
    await expect(device).toHaveAttribute('aria-expanded', 'true');
    await device.dblclick();
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
    await expect(device).toHaveAttribute('aria-expanded', 'true');
    await tree.getByRole('button', { name: '-K1 zuklappen' }).click();
    await expect(page.getByTestId('device-free-function')).toHaveCount(0);
    // Danach geht es mit der Tastatur von derselben Zeile aus weiter.
    await expect(device).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('device-free-function')).toHaveCount(3);

    await page.getByTestId('tab-pages').click();
    await expect(page.getByTestId('nav-page')).toHaveCount(1);
    const pages = page.getByTestId('pane-pages');
    await pages.getByTestId('tree-expander').first().click();
    await expect(page.getByTestId('nav-page')).toHaveCount(0);
    await pages.getByTestId('tree-expander').first().click();
    await expect(page.getByTestId('nav-page')).toHaveCount(1);
  });
});

test('Zeichenfläche bleibt während der Einfügefolge gleich groß', async () => {
  test.setTimeout(240_000);
  await start(async (app, page) => {
    const run = async (name: string): Promise<void> => {
      await page.getByTestId('zoom-fit').click();
      await waitForRender(page);
      const expected = await canvasSize(page);
      const sizes: string[] = [];
      const note = async (): Promise<void> => {
        await waitForRender(page);
        sizes.push(await canvasSize(page));
      };
      await insertContactor(app, page);
      await note();
      for (const [i, x] of [60, 120, 180, 240].entries()) {
        const at = await pagePoint(page, x, 60);
        await page.mouse.move(at.x, at.y);
        await note();
        if (i === 1) {
          await shot(app, `folge-${name}`);
          // Gekürzt oder nicht: Der ganze Text steht im Tooltip, der Knopf ist zu treffen.
          const text = page.getByTestId('status-function');
          await expect(text).toHaveAttribute('title', (await text.textContent()) ?? '');
          await expect(text).toBeInViewport({ ratio: 1 });
          await expect(page.getByTestId('status-skip-rest')).toBeInViewport({ ratio: 1 });
          await page.getByTestId('status-skip-rest').click({ trial: true });
        }
        await page.mouse.move(at.x, at.y);
        await page.mouse.click(at.x, at.y);
        await note();
      }
      await expect(page.getByTestId('message')).toBeVisible();
      expect([...new Set(sizes)], name).toEqual([expected]);
      await page.getByTestId('message').click();
      await note();
      expect(sizes.at(-1), `${name}: ohne Meldung`).toBe(expected);
      for (let i = 0; i < 4; i += 1) await clickMenu(app, 'edit.undo');
    };
    await run('1600');
    await setContentSize(app, 1280, 800);
    await run('1280');
    await setContentSize(app, 1000, 700);
    await run('1000');
    await setContentSize(app, 1280, 800);
    for (let i = 0; i < 6; i += 1) await clickMenu(app, 'view.uiZoomIn');
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(641);
    await run('zoom200');
    // Alle übrigen Angaben bleiben durch Rollen erreichbar.
    await page.getByTestId('status-objects').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('status-objects')).toBeInViewport({ ratio: 1 });
  });
});

test('„Artikel zuordnen“ ohne Auswahl sagt, was fehlt', async () => {
  await start(async (app, page) => {
    await clickMenu(app, 'tools.assignArticles');
    await expect(page.getByTestId('message')).toHaveText(
      'Wählen Sie auf der Seite mindestens ein Gerät, eine Klemme oder ein Kabel aus.',
    );
    await expect(page.locator('[role=dialog]')).toHaveCount(0);
    await insertContactor(app, page);
    await clickPage(page, 100, 200);
    await page.keyboard.press('Escape');
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'tools.assignArticles');
    await expect(page.getByTestId('assign-article-dialog')).toBeVisible();
  });
});
