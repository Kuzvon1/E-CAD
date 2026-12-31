import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  prepareSettings,
  setContentSize,
  stubSavePath,
} from './helpers';

/** Führung durch das Programm (ADR 0100): erster Start, Schritte, Tastatur, kein zweites Mal, Menü. */

const card = (page: Page) => page.getByTestId('tour-card');
const seen = (dir: string): unknown =>
  (JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { tourSeen?: unknown }).tourSeen;

/** Karte ganz im Fenster, Rahmen liegt auf dem Ziel und die Karte verdeckt es nicht unnötig. */
async function expectInside(page: Page): Promise<void> {
  const box = await card(page).boundingBox();
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  if (box === null) throw new Error('Karte');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
}

test('Führung: erscheint beim ersten Start, zeigt alle Teile und kommt nicht von selbst wieder', async () => {
  const { app, page, userDataDir } = await launchApp(undefined, { tour: true });
  try {
    await setContentSize(app, 1280, 800);
    await expect(card(page)).toHaveAttribute('data-step', 'welcome');
    // Unsichtbares Fenster ohne Fokus: `toBeFocused` gälte nie.
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')))
      .toBe('tour-next');
    await expectInside(page);
    // Ohne offenes Projekt entsteht ein leeres.
    await page.getByTestId('tour-next').click();
    await expect(page.getByTestId('status-project')).toContainText('Neues Projekt');

    const steps: string[] = ['welcome'];
    const total = Number(
      /von (\d+)/.exec(await page.getByTestId('tour-progress').innerText())?.[1],
    );
    for (let i = 1; i < total; i += 1) {
      await expect(page.getByTestId('tour-progress')).toHaveText(
        `Schritt ${String(i + 1)} von ${String(total)}`,
      );
      const step = (await card(page).getAttribute('data-step')) ?? '';
      steps.push(step);
      await expectInside(page);
      const shot = process.env['ECAD_TOUR_SHOTS'];
      if (shot !== undefined)
        await page.screenshot({ path: join(shot, `${String(i)}-${step}.png`) });
      if (step === 'library') await expect(page.getByTestId('library-search')).toBeVisible();
      if (step === 'devices')
        await expect(page.getByTestId('tab-devices')).toHaveAttribute('aria-selected', 'true');
      if (step === 'toolbar' || step === 'status') {
        const spot = await page.getByTestId('tour-spot').boundingBox();
        const target = await page
          .getByTestId(step === 'toolbar' ? 'toolbar' : 'statusbar')
          .boundingBox();
        expect(spot).toEqual(target);
      }
      if (i < total - 1) await page.keyboard.press(i % 2 === 0 ? 'ArrowRight' : 'Enter');
    }
    expect(new Set(steps).size).toBe(total);
    await page.keyboard.press('ArrowLeft');
    await expect(card(page)).toHaveAttribute('data-step', steps.at(-2) ?? '');
    await page.keyboard.press('ArrowRight');

    // Vom letzten Schritt direkt ins Tutorial
    const opened = app.waitForEvent('window');
    await page.getByTestId('tour-tutorial').click();
    const manual = await opened;
    await expect(manual.getByTestId('manual-chapter')).toHaveAttribute(
      'data-chapter',
      'tutorial-01-projekt',
    );
    await expect(page.getByTestId('tour')).toHaveCount(0);
    await expect(page.getByTestId('tab-pages')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => seen(userDataDir)).toBe(true);
  } finally {
    await closeApp(app);
  }

  const again = await launchApp(userDataDir, { tour: true });
  try {
    await clickMenu(again.app, 'file.new');
    await expect(again.page.getByTestId('status-project')).toContainText('Neues Projekt');
    await expect(again.page.getByTestId('tour')).toHaveCount(0);

    // Wieder aufrufbar, ein offenes Projekt bleibt offen.
    const dir = mkdtempSync(join(tmpdir(), 'ecad-tour-'));
    await stubSavePath(again.app, join(dir, 'Bestand.ecad'));
    await clickMenu(again.app, 'file.saveAs');
    await expect(again.page.getByTestId('status-file')).toContainText('Bestand.ecad');
    expect((await menuItem(again.app, 'help.tour'))?.label).toBe('Führung durch das Programm');
    await clickMenu(again.app, 'help.tour');
    await again.page.getByTestId('tour-next').click();
    await expect(card(again.page)).toHaveAttribute('data-step', 'menu');
    await expect(again.page.getByTestId('status-file')).toContainText('Bestand.ecad');
    await again.page.keyboard.press('Escape');
    await expect(again.page.getByTestId('tour')).toHaveCount(0);
    await expect(again.page.getByTestId('status-dirty')).toHaveCount(0);
  } finally {
    await closeApp(again.app);
  }
});

test('Führung: Überspringen legt kein Projekt an und gilt als gesehen; kleines Fenster, 200 %, Englisch', async () => {
  const { app, page, userDataDir } = await launchApp(undefined, { tour: true });
  try {
    await page.getByTestId('tour-skip').click();
    await expect(page.getByTestId('tour')).toHaveCount(0);
    await expect(page.getByTestId('placeholder')).toHaveText('Kein Projekt geöffnet');
    await expect.poll(() => seen(userDataDir)).toBe(true);

    await setContentSize(app, 1000, 640);
    await page.evaluate(() => window.ecad.settings.setLanguage('en'));
    for (let i = 0; i < 7; i += 1) await clickMenu(app, 'view.uiZoomIn');
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(600);
    await clickMenu(app, 'help.tour');
    await expect(card(page)).toContainText('Welcome to ECAD Studio');
    const total = Number(/of (\d+)/.exec(await page.getByTestId('tour-progress').innerText())?.[1]);
    for (let i = 0; i < total; i += 1) {
      await expect(page.getByTestId('tour-progress')).toHaveText(
        `Step ${String(i + 1)} of ${String(total)}`,
      );
      await expectInside(page);
      await page.getByTestId('tour-next').click();
    }
    await expect(page.getByTestId('tour')).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});

test('Führung: nach einer Aktualisierung mit vorhandenen Einstellungen einmal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-tour-alt-'));
  const first = await launchApp(dir);
  await closeApp(first.app);
  expect(seen(dir)).toBe(true);
  // Datei wie von 0.15.0: ohne den Wert.
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(dir, 'settings.json'), '{"language":"de","autoConnect":true}');
  const { app, page } = await launchApp(dir, { tour: true });
  try {
    await expect(card(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect.poll(() => seen(dir)).toBe(true);
    await expect(page.getByTestId('toggle-auto-connect')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await closeApp(app);
  }
  prepareSettings(dir);
});
