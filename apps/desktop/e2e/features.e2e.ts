import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  canvasPixels,
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  menuItem,
  setContentSize,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

async function newProject(): Promise<{ app: ElectronApplication; page: Page }> {
  const { app, page } = await launchApp();
  await setContentSize(app, 1600, 1000);
  await clickMenu(app, 'file.new');
  await waitForRender(page);
  return { app, page };
}

async function drawLine(page: Page, x1: number, y1: number, x2: number, y2: number): Promise<void> {
  await page.getByTestId('tool-line').click();
  await clickPage(page, x1, y1);
  await clickPage(page, x2, y2);
}

const objects = (page: Page, n: number) =>
  expect(page.getByTestId('status-objects')).toHaveText(`Objekte: ${String(n)}`);

test('Undo/Redo: Menü, Beschriftung, Speichern und Öffnen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-undo-'));
  const { app, page } = await newProject();
  try {
    await drawLine(page, 40, 40, 100, 40);
    await drawLine(page, 40, 60, 100, 60);
    await drawLine(page, 40, 80, 100, 80);
    await objects(page, 3);
    await expect
      .poll(async () => (await menuItem(app, 'edit.undo'))?.label)
      .toContain('Rückgängig: Linie zeichnen');
    await clickMenu(app, 'edit.undo');
    await clickMenu(app, 'edit.undo');
    await objects(page, 1);
    await clickMenu(app, 'edit.redo');
    await objects(page, 2);
    await expect
      .poll(async () => (await menuItem(app, 'edit.undo'))?.label)
      .toBe('Rückgängig: Linie zeichnen');

    const file = join(dir, 'undo.ecad');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('undo.ecad');
    await clickMenu(app, 'file.close');
    await expect(page.getByTestId('placeholder')).toHaveText('Kein Projekt geöffnet');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await objects(page, 2);
    await expect.poll(async () => (await menuItem(app, 'edit.undo'))?.enabled).toBe(false);
    await expect.poll(async () => (await menuItem(app, 'edit.redo'))?.enabled).toBe(false);
  } finally {
    await closeApp(app);
  }
});

test('Struktur und Seiten: =A1, +S1, Seite 2 zugeordnet, ungültiger Code', async () => {
  const { app, page } = await newProject();
  try {
    await page.getByTestId('nav-new-function').click();
    await page.getByTestId('structure-code').fill('a-1');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('dialog-error')).toBeVisible();
    await expect(page.getByTestId('structure-dialog')).toBeVisible();
    await page.getByTestId('structure-code').fill('A1');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('structure-dialog')).toHaveCount(0);
    await expect(page.getByTestId('nav-structure')).toHaveCount(1);

    await page.getByTestId('nav-new-location').click();
    await page.getByTestId('structure-code').fill('S1');
    await page.getByTestId('dialog-ok').click();
    // Orte ohne Seiten zeigt der abgeleitete Seitenbaum nicht; sie sind im Seitendialog wählbar.
    await expect(page.getByTestId('structure-dialog')).toHaveCount(0);

    await page.getByTestId('nav-new-page').click();
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
    await page.getByTestId('nav-page').last().click();
    await page.getByTestId('nav-edit').click();
    await page.getByTestId('page-function').selectOption({ index: 1 });
    await page.getByTestId('page-location').selectOption({ index: 1 });
    await page.getByTestId('page-number').fill('2');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('page-dialog')).toHaveCount(0);
    await expect(page.getByTestId('page-tree')).toContainText('=A1+S1/2');
  } finally {
    await closeApp(app);
  }
});

test('Ungültiger Strukturcode legt nichts an', async () => {
  const { app, page } = await newProject();
  try {
    await page.getByTestId('nav-new-function').click();
    await page.getByTestId('structure-code').fill('a-1');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('dialog-error')).not.toHaveText('');
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByTestId('nav-structure')).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});

test('Layer: Ausblenden ändert das Bild, gesperrte Layer lassen nichts auswählen', async () => {
  const { app, page } = await newProject();
  try {
    await drawLine(page, 40, 40, 120, 40);
    await page.getByTestId('tool-select').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    const visible = await canvasPixels(page);

    await clickPage(page, 80, 40);
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 0');

    await page.getByTestId('layer-visible-graphics').uncheck();
    await page.mouse.move(5, 5);
    await expect.poll(async () => canvasPixels(page)).not.toBe(visible);
    await clickPage(page, 80, 40);
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 0');

    await page.getByTestId('layer-visible-graphics').check();
    await page.mouse.move(5, 5);
    await expect.poll(async () => canvasPixels(page)).toBe(visible);
    await page.getByTestId('layer-locked-graphics').check();
    await clickPage(page, 80, 40);
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 0');
    await page.getByTestId('layer-locked-graphics').uncheck();
    await clickPage(page, 80, 40);
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
  } finally {
    await closeApp(app);
  }
});

test('Neu aus Vorlage: Seitenzahl übernommen, kein Dateipfad', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-tpl-'));
  const { app, page } = await newProject();
  try {
    await page.getByTestId('nav-new-page').click();
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
    await drawLine(page, 40, 40, 100, 40);
    const file = join(dir, 'vorlage.ecad');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('vorlage.ecad');

    await stubOpenPath(app, file);
    await clickMenu(app, 'file.newFromTemplate');
    await expect(page.getByTestId('placeholder')).toHaveText('Neues Projekt');
    await expect(page.getByTestId('status-file')).not.toContainText('vorlage.ecad');
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
  } finally {
    await closeApp(app);
  }
});

test('Schriftfeldvorlage: Export, Import, Zuweisung an eine Seite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-tb-'));
  const { app, page } = await newProject();
  try {
    await page.getByTestId('open-templates').click();
    await expect(page.getByTestId('template-row')).toHaveCount(1);
    const exportFile = join(dir, 'standard.ecadframe.json');
    await stubSavePath(app, exportFile);
    await page.getByTestId('template-row').first().click();
    await page.getByTestId('template-export').click();
    // Der Export schreibt asynchron: erst importieren, wenn die Datei da ist
    await expect.poll(() => existsSync(exportFile)).toBe(true);
    await stubOpenPath(app, exportFile);
    await page.getByTestId('template-import').click();
    await expect(page.getByTestId('template-row')).toHaveCount(2);
    await page.getByTestId('dialog-cancel').click();
    await page.getByTestId('nav-page').first().click();
    await page.getByTestId('nav-edit').click();
    const options = await page.getByTestId('page-template').locator('option').count();
    expect(options).toBeGreaterThanOrEqual(3);
    await page.getByTestId('page-template').selectOption({ index: options - 1 });
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('page-dialog')).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});
