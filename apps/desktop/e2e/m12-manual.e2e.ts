import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  setContentSize,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createCabinetFixture } from './m8-cabinet.fixture';

/** M12 T7: Handbuchfenster, F1 je Fenster, Material im Schrankfenster, Zeichen „Annahme“. */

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
    // Zehn Teile Tutorial, darunter die Kapitel zum Nachschlagen.
    const lists = manual.getByTestId('manual-contents').locator(':scope > ul');
    await expect(lists).toHaveCount(2);
    await expect(lists.first().locator(':scope > li')).toHaveCount(10);
    await expect(lists.last().locator(':scope > li')).toHaveCount(21);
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

/** F1 als echter Tastendruck: erst die Seite, unbehandelt danach das Menü. */
async function pressF1(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith('index.html'),
    );
    main?.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F1' });
    main?.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F1' });
  });
}

test('F1 aus drei Fenstern, Verweis und zurück', async () => {
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1400, 900);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await clickMenu(app, 'tools.manageCabinets');
    await expect(page.getByTestId('cabinet-window')).toBeVisible();
    const manual = await openManual(app, () => pressF1(app));
    const chapter = manual.getByTestId('manual-chapter');
    await expect(chapter).toHaveAttribute('data-chapter', '11-schaltschrank');
    // Das Menü darf nicht zusätzlich das Inhaltsverzeichnis öffnen.
    await manual.waitForTimeout(500);
    expect(manual.url()).toContain('#11-schaltschrank');

    await chapter.getByRole('link', { name: 'Grenzen und Annahmen' }).click();
    await expect(chapter).toHaveAttribute('data-chapter', '21-grenzen-annahmen');
    await manual.getByRole('button', { name: 'Zurück' }).click();
    await expect(chapter).toHaveAttribute('data-chapter', '11-schaltschrank');

    await page.getByTestId('cabinet-window').getByTestId('dialog-cancel').click();
    for (const [menu, window, target] of [
      ['tools.manageRevisions', 'revision-window', '14-revisionen'],
      ['tools.managePlc', 'plc-window', '10-sps-bus'],
    ] as const) {
      await clickMenu(app, menu);
      await expect(page.getByTestId(window)).toBeVisible();
      await pressF1(app);
      await expect(chapter).toHaveAttribute('data-chapter', target);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId(window)).toHaveCount(0);
    }
    expect(app.windows()).toHaveLength(2);
  } finally {
    await closeApp(app);
  }
});

test('Material aus dem Artikelstamm zuweisen: Stückliste, ein Undo, Annahmen gekennzeichnet', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m12mat-'));
  const file = await createCabinetFixture(dir, false);
  const csv = join(dir, 'stueckliste.csv');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await page.evaluate(() =>
      window.ecad.articles.upsert(
        [
          {
            manufacturer: 'Beispiel AG',
            orderNumber: 'HS-35',
            typeDesignation: '',
            description: 'Hutschiene Meterware',
            category: '',
            unit: 'meter',
            price: null,
            dimensions: { width: null, height: null, depth: null },
            datasheetUrl: '',
            eclassCode: '',
            eclassVersion: '',
            accessories: [],
            properties: {},
          },
        ],
        'addNew',
      ),
    );
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    await clickMenu(app, 'tools.manageCabinets');
    const cabinet = page.getByTestId('cabinet-window');
    const row = cabinet.locator('[data-testid=cabinet-material-row][data-profile="rail:3500"]');
    await expect(row).toContainText('Hutschiene 35 mm');
    await expect(row).toContainText('Ohne Artikel nicht in der Stückliste.');
    await expect(cabinet.getByTestId('cabinet-material')).toContainText('ohne Verschnitt');
    await expect(cabinet.getByTestId('assumption-note')).toContainText('Projekteigenschaften');

    // Esc gibt den Fokus zurück.
    const fromLibrary = row.getByTestId('cabinet-material-library');
    await fromLibrary.click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('cabinet-article-dialog')).toHaveCount(0);
    await expect(fromLibrary).toBeFocused();

    await fromLibrary.click();
    const dialog = page.getByTestId('cabinet-article-dialog');
    await dialog.getByTestId('cabinet-article-hit').filter({ hasText: 'HS-35' }).click();
    await dialog.getByTestId('dialog-ok').click();
    await expect(row.getByTestId('cabinet-material-quantity')).toContainText(/Stückliste: .*Meter/);

    // Übernahme und Zuweisung sind ein Schritt.
    await cabinet.getByTestId('cabinet-undo').click();
    await expect(row.getByTestId('cabinet-material-quantity')).toContainText('Ohne Artikel');
    await cabinet.getByTestId('cabinet-redo').click();
    await expect(row.getByTestId('cabinet-material-quantity')).toContainText('Meter');

    // Füllgrad an der Fläche trägt das Zeichen.
    await expect(cabinet.getByTestId('cabinet-fill').getByTestId('assumption-mark')).toBeVisible();
    await cabinet.getByTestId('dialog-cancel').click();

    await clickMenu(app, 'reports.createDefaults');
    await clickMenu(app, 'reports.show');
    const report = page.getByTestId('report-window');
    await report.getByTestId('report-kind').selectOption('billOfMaterials');
    await expect(report.getByTestId('report-page-title')).toHaveAttribute(
      'data-page-count',
      /[1-9]/,
    );
    await stubSavePath(app, csv);
    await report.getByTestId('report-export-csv').click();
    await expect
      .poll(() => {
        try {
          return readFileSync(csv).toString('latin1');
        } catch {
          return '';
        }
      })
      .toContain('HS-35');
  } finally {
    await closeApp(app);
  }
});

test('Projekteinstellungen: geänderte Werte markiert, zurück auf Startwerte', async () => {
  const { app, page } = await launchApp();
  try {
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await clickMenu(app, 'file.projectProperties');
    const reset = page.getByTestId('project-cabinet-reset');
    await expect(reset).toBeDisabled();
    const fill = page.getByTestId('project-cabinet-ductMaxFillPercent');
    await fill.fill('55');
    await expect(page.getByTestId('project-cabinet-changed-ductMaxFillPercent')).toBeVisible();
    await reset.click();
    await expect(fill).toHaveValue('40');
    await expect(page.getByTestId('project-cabinet-changed-ductMaxFillPercent')).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});
