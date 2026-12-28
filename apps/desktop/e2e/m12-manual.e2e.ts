import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { clickMenu, closeApp, launchApp } from './helpers';

/** M12 T7: Handbuchfenster – Inhalt, Suche, Anker, Sprache, Abschottung. */

async function openManual(app: ElectronApplication, open: () => Promise<unknown>): Promise<Page> {
  const opened = app.waitForEvent('window');
  await open();
  const manual = await opened;
  await manual.waitForLoadState('domcontentloaded');
  return manual;
}

test('Handbuch: Inhalt, Suche, Anker, ohne Preload und ohne Netz', async () => {
  const { app, page } = await launchApp();
  try {
    const manual = await openManual(app, () => clickMenu(app, 'help.manual'));
    expect(manual.url()).toBe('app://ecad/manual.html');
    await expect(manual.getByRole('heading', { level: 1, name: 'Einstieg' })).toBeVisible();
    await expect(manual.getByTestId('manual-contents').locator(':scope > li')).toHaveCount(21);
    expect(await manual.evaluate(() => typeof (window as { ecad?: unknown }).ecad)).toBe(
      'undefined',
    );
    // Jedes eingebaute Bild lädt (Verweise auf fehlende Bilder zeigen Ersatztext).
    expect(
      await manual.evaluate(() =>
        [...document.images].filter((image) => !image.complete || image.naturalWidth === 0),
      ),
    ).toEqual([]);

    await manual.getByTestId('manual-search').fill('Kanalfüllgrad');
    await expect(manual.getByTestId('manual-results').locator('li').first()).toBeVisible();
    await manual.getByTestId('manual-search').fill('Selbsthaltung');
    await manual.getByTestId('manual-results').locator('a').first().click();
    await expect(manual.getByTestId('manual-chapter')).toHaveAttribute(
      'data-chapter',
      '01-einstieg',
    );

    // Thema aus dem Programm: Kapitel und Anker, im schon offenen Fenster.
    await page.evaluate(() =>
      window.ecad.help.openManual({ topic: '11-schaltschrank#schrank-anlegen' }),
    );
    await expect(manual.getByTestId('manual-chapter')).toHaveAttribute(
      'data-chapter',
      '11-schaltschrank',
    );
    await expect(manual.locator('#schrank-anlegen')).toBeInViewport();

    // Sprache folgt dem Programm.
    await page.evaluate(() => window.ecad.settings.setLanguage('en'));
    await expect(manual).toHaveTitle('ECAD Studio – Manual');

    // Nichts führt nach außen.
    await manual.evaluate(() => {
      window.location.href = 'https://example.invalid/';
    });
    await manual.waitForTimeout(300);
    expect(manual.url()).toContain('app://ecad/manual.html');
    expect(
      await manual.evaluate(() =>
        fetch('https://example.invalid/').then(
          () => true,
          () => false,
        ),
      ),
    ).toBe(false);
  } finally {
    await closeApp(app);
  }
});
