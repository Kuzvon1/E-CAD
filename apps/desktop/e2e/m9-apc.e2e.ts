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
 * M9 E2E G5 (docs/plans/M9.md, T9b): Förderband für das SPS-Programm (AutomationML nach AR APC) exportieren →
 * Symbolname in der Datei ändern → importieren → Vorschau zeigt genau diese Änderung → übernehmen → Undo.
 */

/** Optional: Ordner für Bildschirmfotos der Dialoge (Sichtprüfung). */
async function screenshot(page: Page, name: string): Promise<void> {
  const dir = process.env['ECAD_SCREENSHOT_DIR'];
  if (dir === undefined) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

async function openAssignmentReport(app: ElectronApplication, page: Page): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('editor:menu-command', {
      command: 'showReports',
    });
  });
  await page.getByTestId('report-kind').selectOption('plcAssignmentList');
}

test('M9 G5: AR APC exportieren, Symbolname ändern, importieren, Undo', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m9g5-'));
  const fixture = await createPlcFixture(dir);
  const aml = join(dir, 'sps-programm.aml');
  const { app, page } = await launchApp();
  const hash = () =>
    page.getByTestId('report-page-title').getAttribute('data-display-list-hash') as Promise<string>;
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, fixture);
    await clickMenu(app, 'file.open');
    await waitForRender(page);

    // --- Export: eigenes Profil ist vorgewählt, Verluste stehen vor dem Speichern im Dialog -------
    await stubSavePath(app, aml);
    await clickMenu(app, 'tools.exportPlc');
    await expect(page.getByTestId('plc-export-aml')).toBeChecked();
    await page.getByTestId('plc-export-arApc').check();
    await expect(page.getByTestId('plc-export-always-missing')).toContainText(
      'Anschlussbezeichnungen und Nennsignale sind nicht enthalten',
    );
    await expect(page.getByTestId('plc-export-notices')).toContainText('Baugruppen ohne Artikel');
    await screenshot(page, 'export-arapc');
    await page.getByTestId('plc-export').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('plc-export')).toHaveCount(0);
    const text = readFileSync(aml, 'utf8');
    expect(text).toContain('SchemaVersion="2.15"');
    expect(text).toContain('Teil_erkannt');
    writeFileSync(aml, text.replaceAll('Teil_erkannt', 'Teil_da'));

    // --- Import: genau diese Änderung -------------------------------------------------------------
    await openAssignmentReport(app, page);
    const before = await hash();
    await stubOpenPath(app, aml);
    await clickMenu(app, 'tools.importPlc');
    await page.getByTestId('plc-import-choose').click();
    await expect(page.getByTestId('plc-import-profile')).toContainText('AR APC');
    await expect(page.getByTestId('plc-import-updated')).toHaveAttribute('data-count', '1');
    await expect(page.getByTestId('plc-import-change')).toHaveCount(1);
    await expect(page.getByTestId('plc-import-change')).toHaveText(
      'Symbolname: Teil_erkannt → Teil_da',
    );
    await expect(page.getByTestId('plc-import-added')).toHaveCount(0);
    await expect(page.getByTestId('plc-import-skipped')).toHaveCount(0);
    await screenshot(page, 'import-arapc');
    await page.getByTestId('plc-import').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('plc-import')).toHaveCount(0);
    await expect.poll(hash).not.toBe(before);
    await clickMenu(app, 'edit.undo');
    await expect.poll(hash).toBe(before);
  } finally {
    await closeApp(app);
  }
});
