import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { readDxf, readXlsxFile } from '@ecad/io';
import {
  clickMenu,
  closeApp,
  launchApp,
  setContentSize,
  shownBoxes,
  stateOfFile,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createCabinetFixture } from './m8-cabinet.fixture';

/**
 * M9 E2E (Abnahme T7): SVG-Export, mehrere Seiten in einen Ordner samt Überschreib-Rückfrage, Montagefläche
 * 1:1, Excel-Export aus dem Berichtsfenster, JSON-Import mit abweichender mitgelieferter Vorlage, Dialoge auf
 * Englisch.
 */

/** Optional: Ordner für Bildschirmfotos der Dialoge (Sichtprüfung). */
async function screenshot(page: Page, name: string): Promise<void> {
  const dir = process.env['ECAD_SCREENSHOT_DIR'];
  if (dir === undefined) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

async function open(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await setContentSize(app, 1600, 1000);
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await waitForRender(page);
}

async function exportAll(
  app: ElectronApplication,
  page: Page,
  format: 'svg' | 'png' | 'dxf',
): Promise<void> {
  await clickMenu(app, 'file.export.pages');
  await page.getByTestId('export-selection-all').check();
  await page.getByTestId(`export-format-${format}`).check();
  if (format === 'dxf') {
    for (const box of await page.getByTestId('export-surface').all()) await box.check();
  }
  await page.getByTestId('export-pages').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('export-pages')).toHaveCount(0);
  await expect(page.getByTestId('export-progress')).toHaveCount(0, { timeout: 60_000 });
}

const files = (dir: string, extension: string): string[] =>
  readdirSync(dir)
    .filter((name) => name.endsWith(`.${extension}`))
    .sort();

test('M9: SVG, PNG und DXF mehrerer Seiten in einen Ordner, Rückfrage, Montagefläche 1:1', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m9qa1-'));
  const fixture = await createCabinetFixture(dir, false);
  const state = await stateOfFile(fixture);
  const out = join(dir, 'ausgabe');
  mkdirSync(out);
  const { app, page } = await launchApp();
  try {
    await open(app, page, fixture);
    await stubOpenPath(app, out);

    await exportAll(app, page, 'svg');
    await expect(page.getByTestId('message')).toContainText('Export fertig');
    const svgs = files(out, 'svg');
    expect(svgs).toHaveLength(state.pages.size);
    for (const name of svgs) {
      const text = readFileSync(join(out, name), 'utf8');
      expect(text).toContain('<svg');
      expect(text.trimEnd().endsWith('</svg>')).toBe(true);
    }

    await exportAll(app, page, 'png');
    const pngs = files(out, 'png');
    expect(pngs).toHaveLength(state.pages.size);
    for (const name of pngs) {
      expect(readFileSync(join(out, name)).subarray(1, 4).toString('latin1')).toBe('PNG');
    }

    // Zweiter Export: ablehnen lässt jede Datei stehen, bestätigen überschreibt alle.
    const first = join(out, svgs[0] ?? '');
    writeFileSync(first, 'vorher');
    await stubMessageBox(app, 1);
    await exportAll(app, page, 'svg');
    await expect(page.getByTestId('message')).toContainText('Export abgebrochen');
    expect((await shownBoxes(app)).join()).toContain(String(state.pages.size));
    expect(readFileSync(first, 'utf8')).toBe('vorher');
    await stubMessageBox(app, 0);
    await exportAll(app, page, 'svg');
    await expect(page.getByTestId('message')).toContainText('Export fertig');
    expect(statSync(first).size).toBeGreaterThan(100);

    await exportAll(app, page, 'dxf');
    await expect(page.getByTestId('message')).toContainText('Export fertig');
    const dxfs = files(out, 'dxf');
    expect(dxfs).toHaveLength(state.pages.size + state.cabinetSurfaces.size);
    const surfaceFiles = dxfs.filter((name) => name.startsWith('Montagefläche_'));
    expect(surfaceFiles).toHaveLength(state.cabinetSurfaces.size);
    for (const surface of state.cabinetSurfaces.values()) {
      const name = surfaceFiles.find((n) => n.endsWith(`${surface.name}.dxf`)) ?? '';
      const read = readDxf(new Uint8Array(readFileSync(join(out, name))));
      if (!read.ok) throw new Error(JSON.stringify(read.error));
      const b = read.value.bounds;
      if (b === null) throw new Error('empty drawing');
      // 1:1: Maße in Millimetern wie die Fläche selbst.
      expect(read.value.millimetersPerUnit).toBe(1);
      expect(b.maxX - b.minX).toBeGreaterThanOrEqual(surface.width / 100);
      expect(b.maxY - b.minY).toBeGreaterThanOrEqual(surface.height / 100);
      expect(b.maxX - b.minX).toBeLessThan((surface.width / 100) * 1.5);
    }
  } finally {
    await closeApp(app);
  }
});

test('M9: Bericht als Excel-Datei aus dem Berichtsfenster', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m9qa2-'));
  const fixture = await createCabinetFixture(dir, false);
  const file = join(dir, 'stueckliste.xlsx');
  const { app, page } = await launchApp();
  try {
    await open(app, page, fixture);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.send('editor:menu-command', {
        command: 'showReports',
      });
    });
    await page.getByTestId('report-kind').selectOption('billOfMaterials');
    await stubSavePath(app, file);
    await page.getByTestId('report-export-xlsx').click();
    await expect.poll(() => readdirSync(dir).includes('stueckliste.xlsx')).toBe(true);
    await screenshot(page, 'm9-xlsx-report');
    const read = readXlsxFile(new Uint8Array(readFileSync(file)), (data, maxOutputLength) =>
      inflateRawSync(data, { maxOutputLength }),
    );
    if (!read.ok) throw new Error(JSON.stringify(read.error));
    const sheet = read.value.sheets[0];
    expect(sheet?.name).toBe('Stückliste');
    expect((sheet?.rows.length ?? 0) > 1).toBe(true);
    expect(sheet?.rows.flat().some((c) => c?.value.includes('-K1'))).toBe(true);
  } finally {
    await closeApp(app);
  }
});

test('M9: JSON-Import mit abweichender Vorlage und Dialoge auf Englisch', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m9qa3-'));
  const fixture = await createCabinetFixture(dir, false);
  const out = join(dir, 'json');
  mkdirSync(out);
  const { app, page } = await launchApp();
  try {
    await open(app, page, fixture);
    await stubOpenPath(app, out);
    await clickMenu(app, 'file.export.json');
    await expect(page.getByTestId('message')).toContainText('JSON-Ordner', { timeout: 30_000 });
    const folder = join(out, readdirSync(out)[0] ?? '');
    const templates = join(folder, 'data', 'titleBlockTemplates.json');
    const content = readFileSync(templates, 'utf8');
    const changed = content.replace(/("name": ")([^"]*)(")/, '$1$2 geändert$3');
    expect(changed).not.toBe(content);
    writeFileSync(templates, changed);

    await stubOpenPath(app, folder);
    await clickMenu(app, 'file.import.json');
    await expect(page.getByTestId('message')).toContainText('mitgelieferte Vorlage', {
      timeout: 30_000,
    });
    await screenshot(page, 'm9-json-builtin');

    await clickMenu(app, 'view.language.en');
    await clickMenu(app, 'file.import.json');
    await expect(page.getByTestId('message')).toContainText('built-in template', {
      timeout: 30_000,
    });
    const rawKey = /\b(exchange|menu|dialog|errors|errorReasons)\.[a-z]/i;
    const dialogs = [
      ['file.export.pages', 'export-pages', 'Export pages'],
      ['file.import.dxf', 'dxf-import', 'Import DXF'],
      ['file.import.labels', 'labels-import', 'Import labels'],
    ] as const;
    for (const [menu, testId, title] of dialogs) {
      await clickMenu(app, menu);
      const dialog = page.getByTestId(testId);
      await expect(dialog).toContainText(title);
      if (testId === 'export-pages') await page.getByTestId('export-format-png').check();
      expect(await dialog.innerText()).not.toMatch(rawKey);
      await screenshot(page, `m9-en-${testId}`);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
  } finally {
    await closeApp(app);
  }
});
