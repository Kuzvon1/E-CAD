import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
import { createArticleFixture, type ArticleFixture } from './m6-reports.fixture';

/**
 * M6 E2E G2/G3 (docs/plans/M6.md, T11): Standardberichte anlegen, Seitenbaum, automatische Aktualisierung
 * nach Änderungen und Undo; Stückliste als CSV (bytegleich zur reports-Golden-Datei), Vorlage bearbeiten,
 * als Projektvorlage speichern, Display-Liste der Berichtsseite STL/1 gegen die Referenz.
 */

const ReportsGoldenDir = resolve(import.meta.dirname, '../../../packages/reports/test/golden');

/** Übersetzer wie die App (deutsche Oberfläche), direkt aus der Locale-Datei. */
function deTranslate(): (key: string) => string {
  const de = JSON.parse(
    readFileSync(join(import.meta.dirname, '../src/shared/i18n/locales/de.json'), 'utf8'),
  ) as unknown;
  return (key) => {
    const value = key
      .split('.')
      .reduce<unknown>(
        (node, part) =>
          typeof node === 'object' && node !== null
            ? (node as Record<string, unknown>)[part]
            : undefined,
        de,
      );
    return typeof value === 'string' ? value : key;
  };
}

/**
 * Display-Liste der Berichtsseite STL/1 im Testprozess: Standardberichte anlegen (deterministische IDs),
 * Seitensatz berechnen, Seite als Display-Liste (dieselbe Pipeline wie die App).
 */
async function stl1DisplayList(fixture: ArticleFixture): Promise<string> {
  const core = await import('@ecad/core');
  const { buildReportPageSet } = await import('@ecad/reports');
  const { createReportBuildContext } = await import('@ecad/reports');
  const { buildReportPageDisplayList, displayListToJson } = await import('@ecad/render');
  const state = core.createDocumentState(fixture.snapshot);
  if (!state.ok) throw new Error('state failed');
  let counter = 0;
  const editor = core.createDocumentEditor(state.value, {
    generateId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
  });
  const created = editor.execute(core.reportDefinitionCommandFactories.createDefaultDefinitions());
  if (!created.ok) throw new Error('createDefaultDefinitions failed');
  const s = editor.getState();
  const build = createReportBuildContext(s, core.computeConnectivity(s));
  const set = buildReportPageSet(s, {
    build: { ...build, usages: core.resolveArticleUsages(s, {}), projectInfo: fixture.info },
    layout: { state: s, settings: s.settings.reports, metrics: core.approximateTextMetrics },
    language: 'de',
    decimalSeparator: ',',
  });
  const stl = [...s.reportDefinitions.values()].find((d) => d.reportKind === 'billOfMaterials');
  const layout = stl === undefined ? undefined : set.pages.get(stl.id)?.[0];
  if (layout === undefined) throw new Error('STL/1 fehlt');
  expect(layout.designation).toBe('STL/1');
  return displayListToJson(
    buildReportPageDisplayList(layout, {
      state: s,
      projectInfo: fixture.info,
      language: 'de',
      translate: deTranslate(),
    }),
  );
}

function compareGolden(json: string, name: string): void {
  const reference = join(import.meta.dirname, 'golden', name);
  if (process.env['ECAD_UPDATE_GOLDEN'] === '1') {
    writeFileSync(reference, json);
  } else if (!existsSync(reference)) {
    throw new Error(`Referenz fehlt: ${reference} (mit ECAD_UPDATE_GOLDEN=1 bewusst neu erzeugen)`);
  }
  expect(json).toBe(readFileSync(reference, 'utf8'));
}

async function sendMenuCommand(app: ElectronApplication, command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, cmd) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('editor:menu-command', { command: cmd });
  }, command);
}

async function openFixture(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await setContentSize(app, 1600, 1000);
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await expect(page.getByTestId('status-file')).toContainText('foerderband-artikel.ecad');
  await waitForRender(page);
}

function treePage(page: Page, designation: string) {
  return page.locator(`[data-testid=report-tree-page][data-designation="${designation}"]`);
}

/** Exportiert den Bericht des Berichtsfensters als CSV und wartet auf genau diesen Export. */
async function exportBomCsv(app: ElectronApplication, page: Page, path: string): Promise<Buffer> {
  await sendMenuCommand(app, 'showReports');
  await expect(page.getByTestId('report-window')).toBeVisible();
  await page.getByTestId('report-kind').selectOption('billOfMaterials');
  await expect(page.getByTestId('report-page-title')).toHaveAttribute('data-page-count', /[1-9]/);
  await stubSavePath(app, path);
  const win = page.getByTestId('report-window');
  const before = Number(await win.getAttribute('data-export-seq'));
  await page.getByTestId('report-export-csv').click();
  await expect(win).toHaveAttribute('data-export-seq', String(before + 1));
  await page.getByTestId('report-close').click();
  return readFileSync(path);
}

/** Menge der Stücklistenzeile mit dieser Bestellnummer aus der CSV (excelDe). */
function quantityOf(csv: Buffer, orderNumber: string): number {
  const line = csv
    .toString('latin1')
    .split(/\r?\n/)
    .find((l) => l.includes(orderNumber));
  if (line === undefined) throw new Error(`Zeile ${orderNumber} fehlt`);
  const fields = line.split(';');
  const quantity = fields
    .map((f) => f.replace(',', '.'))
    .find((f, i) => i > 0 && /^\d+(\.\d+)?$/.test(f));
  return Number(quantity);
}

test('M6 G2: Standardberichte anlegen, Seitenbaum, automatisch aktualisiert, Undo', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m6g2-'));
  const fixture = await createArticleFixture(dir);
  const { app, page } = await launchApp();
  try {
    await openFixture(app, page, fixture.file);
    await expect(page.getByTestId('report-tree-def')).toHaveCount(0);

    await clickMenu(app, 'reports.createDefaults');
    for (const designation of ['DB/1', 'IHV/1', 'BML/1', 'STL/1', 'KLP/1', 'KBP/1', 'VBL/1']) {
      await expect(treePage(page, designation)).toHaveCount(1);
    }
    await expect(page.getByTestId('report-tree-front').getByTestId('report-tree-def')).toHaveCount(
      2,
    );
    await expect(page.getByTestId('report-tree-back').getByTestId('report-tree-def')).toHaveCount(
      5,
    );

    // Berichtsseite öffnen (nur lesen)
    await treePage(page, 'STL/1').click();
    const title = page.getByTestId('report-page-view-title');
    await expect(title).toHaveAttribute('data-designation', 'STL/1');
    const before = await title.getAttribute('data-display-list-hash');
    expect(before).toMatch(/^[0-9a-f]{8}$/);
    await page.getByTestId('report-page-view-close').click();

    const csv0 = await exportBomCsv(app, page, join(dir, 'bom0.csv'));
    const quantity0 = quantityOf(csv0, 'BWN-DK-2.5');

    // Klemme in -X2 hinzufügen
    await clickMenu(app, 'tools.manageTerminalStrips');
    await expect(page.getByTestId('strip-window')).toBeVisible();
    await page.locator('[data-testid=strip-item][data-label$="X2"]').first().click();
    await page.getByTestId('entry-add').click();
    // neue Klemme ohne Typ: Durchgangsklemme 2,5 mm² (Artikel BWN-DK-2.5 kommt vom Typ)
    const selects = page.getByTestId('entry-type');
    const total = await selects.count();
    let typed = false;
    for (let i = 0; i < total && !typed; i++) {
      if ((await selects.nth(i).inputValue()) === '') {
        await selects.nth(i).selectOption({ label: 'Durchgangsklemme 2,5 mm²' });
        typed = true;
      }
    }
    expect(typed).toBe(true);
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByTestId('strip-window')).toHaveCount(0);

    // ohne Neuöffnen: Seitenbaum/Stückliste aktualisiert (entprellt)
    await expect
      .poll(async () => {
        await treePage(page, 'STL/1').click();
        const hash = await page
          .getByTestId('report-page-view-title')
          .getAttribute('data-display-list-hash');
        await page.getByTestId('report-page-view-close').click();
        return hash;
      })
      .not.toBe(before);
    const csv1 = await exportBomCsv(app, page, join(dir, 'bom1.csv'));
    expect(quantityOf(csv1, 'BWN-DK-2.5')).toBe(quantity0 + 1);

    // Undo
    await page.getByTestId('workspace').click({ position: { x: 5, y: 5 } });
    await sendMenuCommand(app, 'undo');
    await sendMenuCommand(app, 'undo');
    await expect
      .poll(async () => {
        await treePage(page, 'STL/1').click();
        const hash = await page
          .getByTestId('report-page-view-title')
          .getAttribute('data-display-list-hash');
        await page.getByTestId('report-page-view-close').click();
        return hash;
      })
      .toBe(before);
    const csv2 = await exportBomCsv(app, page, join(dir, 'bom2.csv'));
    expect(quantityOf(csv2, 'BWN-DK-2.5')).toBe(quantity0);
  } finally {
    await closeApp(app);
  }
});

test('M6 G3: Stückliste CSV = Golden, Vorlage bearbeiten und als Projektvorlage speichern', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m6g3-'));
  const fixture = await createArticleFixture(dir);
  compareGolden(await stl1DisplayList(fixture), 'm6-bom-1.displaylist.json');
  const { app, page } = await launchApp();
  try {
    await openFixture(app, page, fixture.file);
    const csv = await exportBomCsv(app, page, join(dir, 'bom.csv'));
    const golden = readFileSync(join(ReportsGoldenDir, 'foerderband.bom.csv'));
    expect(csv.equals(golden)).toBe(true);

    // Vorlage: Spalte „Betriebsmittel“ ausblenden, Gruppierung Ort, Filter Hersteller
    await clickMenu(app, 'reports.manageTemplates');
    await expect(page.getByTestId('report-template-editor')).toBeVisible();
    const rowsBefore = await page.getByTestId('template-preview-row').count();
    expect(rowsBefore).toBeGreaterThan(0);
    await page
      .locator('[data-testid=template-column][data-column=devices]')
      .getByTestId('template-column-visible')
      .uncheck();
    await page.getByTestId('template-group').selectOption('location');
    await page.getByTestId('template-filter-add').click();
    await page.getByTestId('template-filter-column').selectOption('manufacturer');
    await page.getByTestId('template-filter-value').fill('BWS');
    await expect
      .poll(async () => page.getByTestId('template-preview-row').count())
      .toBeLessThan(rowsBefore);
    await expect(
      page.locator('[data-testid=template-preview] th', { hasText: 'Betriebsmittel' }),
    ).toHaveCount(0);

    // als Projektvorlage speichern
    await page.getByTestId('template-name').fill('Meine Stückliste');
    await page.getByTestId('template-save').click();
    await expect(page.getByTestId('template-notice')).toBeVisible();
    await expect(page.getByTestId('template-source')).toContainText('Meine Stückliste');
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByTestId('report-template-editor')).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});
