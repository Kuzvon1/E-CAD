import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  canvasPixels,
  clickMenu,
  clickPage,
  closeApp,
  displayListOfFile,
  launchApp,
  menuItem,
  pagePoint,
  placeAt,
  setContentSize,
  startPlacing,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

test('G1: Schützspule platzieren, Schließer zuordnen, speichern und wieder öffnen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-g1-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    // Spule über die Bibliothek: Auto-BMK vergibt -K1
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[100, 100]]);
    await clickMenu(app, 'edit.selectAll');
    await expect(page.getByTestId('prop-device.designation')).toHaveValue('-K1');
    await expect(page.getByTestId('prop-symbol.functionKind').locator('option:checked')).toHaveText(
      'Schützspule',
    );

    // Schließer mit einmal Leertaste (90 Grad) platzieren
    await startPlacing(page, 'Schließer');
    const p = await pagePoint(page, 180, 100);
    await page.mouse.move(p.x, p.y);
    await page.keyboard.press(' ');
    await page.mouse.click(p.x, p.y);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 2');

    // Schließer auswählen und Kennzeichen auf -K1 setzen: Rückfrage „zuordnen?“
    await page.getByTestId('tool-select').click();
    await page.mouse.click(p.x, p.y);
    await expect(page.getByTestId('prop-symbol.rotation')).toHaveValue('90');
    const designation = page.getByTestId('prop-device.designation');
    await designation.fill('-K1');
    await designation.press('Enter');
    await expect(page.getByTestId('assign-dialog')).toBeVisible();
    await page.getByTestId('dialog-ok').click();

    // Navigator: -K1 mit zwei Darstellungen
    await page.getByTestId('tab-devices').click();
    const row = page.getByTestId('device-row');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-representations', '2');

    // Umbenennen auf -K5
    await row.click({ button: 'right' });
    await page.getByTestId('context-item-rename').click();
    await page.getByTestId('designation-input').fill('-K5');
    await page.getByTestId('dialog-ok').click();
    await expect(row).toHaveAttribute('data-device-label', '-K5');

    // Speichern, schließen, öffnen
    await page.getByTestId('tool-select').click();
    await page.keyboard.press('Escape');
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    const before = await canvasPixels(page);
    const file = join(dir, 'g1.ecad');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('g1.ecad');
    await clickMenu(app, 'file.close');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 2');
    await page.getByTestId('tab-devices').click();
    await expect(page.getByTestId('device-row')).toHaveAttribute('data-device-label', '-K5');
    await expect(page.getByTestId('device-row')).toHaveAttribute('data-representations', '2');
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    expect(await canvasPixels(page)).toBe(before);

    // Display-Liste der gespeicherten Datei gegen die Referenz (ECAD_UPDATE_GOLDEN=1 erzeugt sie bewusst neu)
    const json = await displayListOfFile(file);
    const normalized = json.replace(
      /\b(?!00000000-0000-4000-8000-)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g,
      '<id>',
    );
    const reference = join(import.meta.dirname, 'golden', 'm2-place.displaylist.json');
    if (process.env['ECAD_UPDATE_GOLDEN'] === '1') {
      writeFileSync(reference, normalized);
    } else if (!existsSync(reference)) {
      throw new Error(
        `Referenz fehlt: ${reference} (mit ECAD_UPDATE_GOLDEN=1 bewusst neu erzeugen)`,
      );
    }
    expect(normalized).toBe(readFileSync(reference, 'utf8'));
  } finally {
    await closeApp(app);
  }
});

test('G2: mehrere Darstellungen auf drei Seiten, Sprung per Doppelklick, Löschen und Undo', async () => {
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[100, 100]]);

    // Seite 2 und 3 mit je einem Schließer desselben Betriebsmittels (-K1)
    for (const [index, query] of [
      [2, 'Schließer'],
      [3, 'Öffner'],
    ] as const) {
      await page.getByTestId('tab-pages').click();
      await page.getByTestId('nav-new-page').click();
      await expect(page.getByTestId('nav-page')).toHaveCount(index);
      await waitForRender(page);
      await startPlacing(page, query);
      await placeAt(page, [[100, 100]]);
      await page.getByTestId('tool-select').click();
      const p = await pagePoint(page, 100, 100);
      await page.mouse.click(p.x, p.y);
      const designation = page.getByTestId('prop-device.designation');
      await designation.fill('-K1');
      await designation.press('Enter');
      await page.getByTestId('assign-dialog').getByTestId('dialog-ok').click();
    }

    await page.getByTestId('tab-devices').click();
    const row = page.getByTestId('device-row');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-representations', '3');
    await expect(page.getByTestId('device-representation')).toHaveCount(3);

    // Doppelklick auf die erste Darstellung (Seite 1): Seite wechselt, Symbol ist ausgewählt
    await page.getByTestId('device-representation').first().dblclick();
    await expect(page.getByTestId('status-selection')).toContainText('1');
    await expect(page.getByTestId('prop-symbol.functionKind').locator('option:checked')).toHaveText(
      'Schützspule',
    );

    // Löschen entfernt alle drei Darstellungen, Undo bringt sie zurück
    await row.click();
    await page.getByTestId('device-delete').click();
    await page.getByTestId('confirm-dialog').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('device-row')).toHaveCount(0);
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('device-row')).toHaveAttribute('data-representations', '3');
  } finally {
    await closeApp(app);
  }
});

test('G3: Kopieren, Einfügen mit neuem Kennzeichen, Spiegeln und Einfügen nach Projektwechsel', async () => {
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[100, 100]]);
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'edit.copy');
    await expect.poll(async () => (await menuItem(app, 'edit.paste'))?.enabled).toBe(true);
    await clickMenu(app, 'edit.paste');
    const target = await pagePoint(page, 200, 100);
    await page.mouse.move(target.x, target.y);
    await page.mouse.click(target.x, target.y);
    await page.getByTestId('paste-mode-renumber').check();
    await page.getByTestId('paste-dialog').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 2');
    await page.getByTestId('tab-devices').click();
    await expect(page.getByTestId('device-row')).toHaveCount(2);
    await expect(page.getByTestId('device-row').nth(1)).toHaveAttribute('data-device-label', '-K2');

    // Spiegeln und zurückspiegeln ergibt dasselbe Bild
    await page.keyboard.press('Escape');
    await page.mouse.move(5, 5);
    await waitForRender(page);
    const original = await canvasPixels(page);
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'edit.mirrorHorizontal');
    await expect(page.getByTestId('prop-symbol.mirrored')).toBeChecked();
    await page.keyboard.press('Escape');
    await waitForRender(page);
    expect(await canvasPixels(page)).not.toBe(original);
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'edit.mirrorHorizontal');
    await expect(page.getByTestId('prop-symbol.mirrored')).not.toBeChecked();
    await page.keyboard.press('Escape');
    await waitForRender(page);
    expect(await canvasPixels(page)).toBe(original);

    // Zwischenablage überlebt den Projektwechsel
    await stubMessageBox(app, 1);
    await clickMenu(app, 'file.close');
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await expect.poll(async () => (await menuItem(app, 'edit.paste'))?.enabled).toBe(true);
    await clickMenu(app, 'edit.paste');
    const spot = await pagePoint(page, 150, 150);
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.click(spot.x, spot.y);
    await page.getByTestId('paste-dialog').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
  } finally {
    await closeApp(app);
  }
});

test('G4: Bibliothek exportieren, importieren, defekte Datei ändert nichts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-g4-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[100, 100]]);

    // Nur Bibliothekssymbole im Projekt: nichts zu exportieren, Hinweis statt Datei
    const lib = join(dir, 'projekt.ecadlib.json');
    await stubSavePath(app, lib);
    await clickMenu(app, 'tools.exportSymbolLibrary');
    await expect(page.getByTestId('message')).toBeVisible();
    expect(existsSync(lib)).toBe(false);
    const libDir = resolve(process.cwd(), '../../packages/symbols/library');
    const manifest = JSON.parse(readFileSync(join(libDir, 'manifest.json'), 'utf8')) as object;
    const symbol = JSON.parse(
      readFileSync(join(libDir, 'contacts', 'contact.co.symbol.json'), 'utf8'),
    ) as object;
    writeFileSync(
      lib,
      JSON.stringify({
        format: 'ecad-studio.symbol-library',
        formatVersion: 1,
        ...manifest,
        libraryId: 'user.test-lib',
        symbols: [symbol],
      }),
    );

    const select = page.getByTestId('library-select');
    await page.getByTestId('tab-library').click();
    const before = await select.locator('option').count();
    await stubOpenPath(app, lib);
    await clickMenu(app, 'tools.importSymbolLibrary');
    await expect(select.locator('option')).toHaveCount(before + 1);

    // Defekte Datei: Fehlermeldung, Katalog unverändert
    const broken = join(dir, 'kaputt.ecadlib.json');
    writeFileSync(
      broken,
      JSON.stringify({ format: 'ecad-studio.symbol-library', formatVersion: 1 }),
    );
    await stubOpenPath(app, broken);
    await clickMenu(app, 'tools.importSymbolLibrary');
    await expect(page.getByTestId('message')).toBeVisible();
    await expect(select.locator('option')).toHaveCount(before + 1);
  } finally {
    await closeApp(app);
  }
});

test('G5: M1-Projekt (schema-v2) öffnen, neue Layer sichtbar, Speichern legt Backup an', async () => {
  const fixture = resolve(process.cwd(), '../../packages/db/test/fixtures/schema-v2.ecad');
  const dir = mkdtempSync(join(tmpdir(), 'ecad-g5-'));
  const copy = join(dir, 'schema-v2.ecad');
  copyFileSync(fixture, copy);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, copy);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('schema-v2.ecad');
    await expect(page.getByTestId('status-migration')).toBeVisible();
    await waitForRender(page);
    for (const key of ['symbols', 'deviceTexts', 'connectionNames']) {
      await expect(page.getByTestId(`layer-row-${key}`)).toBeVisible();
    }
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    await expect(page.getByTestId('scene-canvas')).toHaveScreenshot('m1-schema-v2.png', {
      maxDiffPixelRatio: 0.002,
    });

    // Eine Änderung und Speichern: Backup der M1-Datei wird angelegt
    await page.getByTestId('tool-line').click();
    await clickPage(page, 40, 40);
    await clickPage(page, 80, 40);
    await expect(page.getByTestId('status-dirty')).toBeVisible();
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect(readdirSync(dir).some((name) => name.includes('backup'))).toBe(true);
  } finally {
    await closeApp(app);
  }
});
