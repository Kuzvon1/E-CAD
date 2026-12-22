import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
import { createPlcFixture } from './m7-exchange.fixture';

/**
 * M7 E2E G2 (docs/plans/M7.md, T7): Fixture öffnen → AML exportieren → neues Projekt → importieren →
 * Belegungsliste zeigt 22 Kanäle; CSV exportieren, einen Symbolnamen ändern, importieren → Vorschau zeigt
 * genau eine Änderung → übernehmen → Bericht aktualisiert → Undo; kaputte Datei → Fehlerliste, Projekt
 * unverändert.
 */

/** Optional: Ordner für Bildschirmfotos der Dialoge (Sichtprüfung). */
async function screenshot(page: Page, name: string): Promise<void> {
  const dir = process.env['ECAD_SCREENSHOT_DIR'];
  if (dir === undefined) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

async function exportPlc(
  app: ElectronApplication,
  page: Page,
  format: 'aml' | 'csv',
  path: string,
): Promise<void> {
  await stubSavePath(app, path);
  await clickMenu(app, 'tools.exportPlc');
  await page.getByTestId(`plc-export-${format}`).check();
  await screenshot(page, `export-${format}`);
  await page.getByTestId('plc-export').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('plc-export')).toHaveCount(0);
}

async function chooseImport(app: ElectronApplication, page: Page, path: string): Promise<void> {
  await stubOpenPath(app, path);
  await clickMenu(app, 'tools.importPlc');
  await page.getByTestId('plc-import-choose').click();
}

async function sendMenuCommand(app: ElectronApplication, command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, cmd) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('editor:menu-command', { command: cmd });
  }, command);
}

async function openAssignmentReport(app: ElectronApplication, page: Page): Promise<void> {
  await sendMenuCommand(app, 'showReports');
  await page.getByTestId('report-kind').selectOption('plcAssignmentList');
}

/** Datenzeilen der Belegungsliste, wie das Berichtsfenster sie als CSV ausgibt. */
async function reportRows(app: ElectronApplication, page: Page, path: string): Promise<string[]> {
  await stubSavePath(app, path);
  const win = page.getByTestId('report-window');
  const before = Number(await win.getAttribute('data-export-seq'));
  await page.getByTestId('report-export-csv').click();
  await expect(win).toHaveAttribute('data-export-seq', String(before + 1));
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .slice(1)
    .filter((line) => line !== '');
}

test('M7 G2: AML und CSV exportieren, importieren, Bericht folgt, Undo, kaputte Datei', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m7g2-'));
  const fixture = await createPlcFixture(dir);
  const aml = join(dir, 'sps.aml');
  const csv = join(dir, 'sps.csv');
  const { app, page } = await launchApp();
  const report = () => reportRows(app, page, join(dir, 'bericht.csv'));
  const hash = () =>
    page.getByTestId('report-page-title').getAttribute('data-display-list-hash') as Promise<string>;
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, fixture);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    await openAssignmentReport(app, page);
    expect(await report()).toHaveLength(22);
    await page.getByTestId('report-close').click();
    await exportPlc(app, page, 'aml', aml);

    // --- Neues Projekt: AML legt alles an ---------------------------------------------------------
    await clickMenu(app, 'file.new');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await chooseImport(app, page, aml);
    await expect(page.getByTestId('plc-import-mode-addAndUpdate')).toBeChecked();
    await expect(page.getByTestId('plc-import-added')).toBeVisible();
    await expect(page.getByTestId('plc-import-skipped')).toHaveCount(0);
    await screenshot(page, 'import-neu');
    await page.getByTestId('plc-import').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('plc-import')).toHaveCount(0);
    await openAssignmentReport(app, page);
    const imported = await report();
    expect(imported).toHaveLength(22);
    expect(imported.join('\n')).toContain('Teil_erkannt');

    // --- CSV: ein Symbolname in der Datei geändert ------------------------------------------------
    await exportPlc(app, page, 'csv', csv);
    const text = readFileSync(csv, 'utf8');
    expect(text).toContain('Teil_erkannt');
    writeFileSync(csv, text.replace('Teil_erkannt', 'Teil_da'));
    const before = await hash();
    await chooseImport(app, page, csv);
    await expect(page.getByTestId('plc-import-updated')).toHaveAttribute('data-count', '1');
    await expect(page.getByTestId('plc-import-change')).toHaveCount(1);
    await expect(page.getByTestId('plc-import-change')).toHaveText(
      'Symbolname: Teil_erkannt → Teil_da',
    );
    await expect(page.getByTestId('plc-import-added')).toHaveCount(0);
    await screenshot(page, 'import-aenderung');
    await page.getByTestId('plc-import').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('plc-import')).toHaveCount(0);
    await expect.poll(hash).not.toBe(before);
    expect((await report()).join('\n')).toContain('Teil_da');
    await clickMenu(app, 'edit.undo');
    await expect.poll(hash).toBe(before);
    expect(await report()).toEqual(imported);

    // --- kaputte Dateien: Fehlerliste, Projekt unverändert ----------------------------------------
    const broken = join(dir, 'kaputt.csv');
    writeFileSync(
      broken,
      text.replace(';DI;', ';XX;').replace('E0.1', 'Q9.9').replace('E0.2', 'hallo'),
    );
    await chooseImport(app, page, broken);
    await expect(page.getByTestId('plc-import-problems').locator('li')).toHaveCount(3);
    await expect(page.getByTestId('plc-import-problems')).toContainText('Zeile');
    await expect(page.getByTestId('plc-import-summary')).toHaveCount(0);
    await screenshot(page, 'import-fehler');
    // Ohne gültige Vorschau gibt es kein „Übernehmen“
    await expect(page.getByTestId('plc-import').getByTestId('dialog-ok')).toHaveCount(0);

    const truncated = join(dir, 'kaputt.aml');
    writeFileSync(truncated, readFileSync(aml).subarray(0, 2000));
    await stubOpenPath(app, truncated);
    await page.getByTestId('plc-import-choose').click();
    await expect(page.getByTestId('plc-import-file')).toHaveText('kaputt.aml');
    await expect(page.getByTestId('plc-import-problems')).toContainText('XML');
    await page.getByTestId('plc-import').getByTestId('dialog-cancel').click();
    expect(await report()).toEqual(imported);
  } finally {
    await closeApp(app);
  }
});
