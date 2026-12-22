import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { DocumentState, SymbolInstanceObject } from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  displayListOfFile,
  launchApp,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

/**
 * M7 E2E G1 (docs/plans/M7.md, T8): Neu → Station und Digitaleingabe aus Vorlage ab Byte 0 → `plc.di`
 * platzieren → Kanal 0 → zweites Symbol → Kanal 1 vorgeschlagen, belegter Kanal nur nach Bestätigung →
 * Taster anschließen → Fenster zeigt das Kennzeichen → Adresse doppelt vergeben → „Projekt prüfen“ meldet →
 * Schreibweise auf IEC → `%IX0.0` → Speichern, Öffnen → unverändert.
 */

const symbolsOf = (state: DocumentState): SymbolInstanceObject[] =>
  [...state.pageObjects.values()].filter((o): o is SymbolInstanceObject => o.kind === 'symbol');

/** Symbol aus der Bibliothek wählen (Doppelklick = platzieren). */
async function pickSymbol(page: Page, key: string): Promise<void> {
  await page.getByTestId('tab-library').click();
  await page.locator(`[data-testid=library-symbol][data-symbol-key="${key}"]`).dblclick();
}

async function placeAt(page: Page, x: number, y: number): Promise<void> {
  const p = await pagePoint(page, x, y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
}

async function openPlcWindow(app: ElectronApplication, page: Page): Promise<void> {
  await clickMenu(app, 'tools.managePlc');
  await expect(page.getByTestId('plc-window')).toBeVisible();
}

async function closePlcWindow(page: Page): Promise<void> {
  await page.getByTestId('plc-window').getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('plc-window')).toHaveCount(0);
}

const channelRow = (page: Page, name: string) =>
  page.locator(`[data-testid=plc-channel-row][data-name="${name}"]`);

/** Adressen, Betriebsmittel und Seiten der ersten beiden Kanäle, wie das Fenster sie zeigt. */
async function firstRows(page: Page): Promise<string[][]> {
  const out: string[][] = [];
  for (const name of ['0', '1']) {
    const row = channelRow(page, name);
    out.push([
      await row.getByTestId('plc-channel-address').inputValue(),
      (await row.getByTestId('plc-channel-device').innerText()).trim(),
      (await row.getByTestId('plc-channel-pages').innerText()).trim(),
    ]);
  }
  return out;
}

test('M7 G1: Baugruppe anlegen, Kanäle beim Platzieren prüfen, Belegung, Doppeladresse, IEC, Speichern/Öffnen', async () => {
  test.setTimeout(150_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m7g1-'));
  const file = join(dir, 'sps.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    // --- Fenster: leer, Baugruppe aus Vorlage samt neuer Station ab Byte 0 ------------------------
    await openPlcWindow(app, page);
    await expect(page.getByTestId('plc-empty')).toBeVisible();
    await page.getByTestId('plc-module-new').click();
    await expect(page.getByTestId('plc-new-module-preset')).toHaveValue('di8');
    await expect(page.getByTestId('plc-new-module-station-name')).toHaveValue('SPS1');
    await expect(page.getByTestId('plc-new-module-input-byte')).toHaveValue('0');
    await page.getByTestId('plc-new-module').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('plc-station-item')).toHaveText('SPS1');
    await expect(page.getByTestId('plc-channel-row')).toHaveCount(8);
    await expect(channelRow(page, '0').getByTestId('plc-channel-address')).toHaveValue('E0.0');
    await expect(channelRow(page, '7').getByTestId('plc-channel-address')).toHaveValue('E0.7');
    await closePlcWindow(page);

    // --- erstes Symbol: Kanal 0 vorgeschlagen -----------------------------------------------------
    await pickSymbol(page, 'plc.di');
    const dialog = page.getByTestId('plc-symbol-dialog');
    await expect(dialog).toBeVisible();
    const channel = page.getByTestId('plc-symbol-channel');
    await expect(channel.locator('option:checked')).toHaveText('0 · E0.0');
    await dialog.getByTestId('dialog-ok').click();
    await placeAt(page, 100, 120);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');

    // --- zweites Symbol: Kanal 1 vorgeschlagen, belegter Kanal nur nach Bestätigung ----------------
    await pickSymbol(page, 'plc.di');
    await expect(channel.locator('option:checked')).toHaveText('1 · E0.1');
    await channel.selectOption({ label: '0 · E0.0 (belegt)' });
    await expect(
      page.locator('[data-testid=plc-symbol-issue][data-code=channelOccupied]'),
    ).toBeVisible();
    await expect(dialog.getByTestId('dialog-ok')).toBeDisabled();
    await page.getByTestId('plc-symbol-confirm').check();
    await expect(dialog.getByTestId('dialog-ok')).toBeEnabled();
    await channel.selectOption({ label: '1 · E0.1' });
    await expect(page.getByTestId('plc-symbol-issue')).toHaveCount(0);
    await dialog.getByTestId('dialog-ok').click();
    await placeAt(page, 140, 120);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 2');

    // --- Taster an Kanal 0 verdrahten --------------------------------------------------------------
    await pickSymbol(page, 'push.no');
    await placeAt(page, 100, 80);
    await page.keyboard.press('Escape');
    // Kennzeichen-Dialog bestätigen (Vorschlag)
    if (await page.getByTestId('dialog-cancel').isVisible()) {
      await page.getByTestId('dialog-cancel').click();
    }
    await clickMenu(app, 'insert.wire');
    const from = await pagePoint(page, 100, 92);
    const to = await pagePoint(page, 100, 120);
    await page.mouse.move(from.x, from.y);
    await page.mouse.click(from.x, from.y);
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.dblclick(to.x, to.y);
    await page.keyboard.press('Escape');

    await openPlcWindow(app, page);
    await expect(channelRow(page, '0').getByTestId('plc-channel-device')).toHaveText(/-S1/);
    await expect(channelRow(page, '1').getByTestId('plc-channel-device')).toHaveText(
      'nicht verdrahtet',
    );
    await expect(channelRow(page, '2').getByTestId('plc-channel-device')).toHaveText('Reserve');
    await channelRow(page, '0').getByTestId('plc-channel-tag').fill('Quittieren');
    await channelRow(page, '0').getByTestId('plc-channel-tag').press('Enter');
    // Eingabe springt in die nächste Zeile
    await expect(channelRow(page, '1').getByTestId('plc-channel-tag')).toBeFocused();

    // --- Adresse doppelt vergeben ------------------------------------------------------------------
    await channelRow(page, '1').getByTestId('plc-channel-address').fill('E0.0');
    await channelRow(page, '1').getByTestId('plc-channel-address').press('Enter');
    await expect(channelRow(page, '1').locator('td.conflict')).toHaveCount(1);
    await closePlcWindow(page);
    await clickMenu(app, 'tools.checkProject');
    await expect(
      page.locator('[data-testid=rule-message][data-code="plc.duplicateAddress"]').first(),
    ).toBeVisible();
    await page.getByTestId('rule-close').click();

    // --- Schreibweise auf IEC ----------------------------------------------------------------------
    await clickMenu(app, 'file.projectProperties');
    await page.getByTestId('project-plc-style').selectOption('iec');
    await page.getByTestId('dialog-ok').click();
    await openPlcWindow(app, page);
    await expect(channelRow(page, '0').getByTestId('plc-channel-address')).toHaveValue('%IX0.0');
    const before = await firstRows(page);
    await closePlcWindow(page);

    // --- Speichern, Öffnen → unverändert -----------------------------------------------------------
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    await clickMenu(app, 'file.close');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    await openPlcWindow(app, page);
    await expect(page.getByTestId('plc-channel-row')).toHaveCount(8);
    expect(await firstRows(page)).toEqual(before);
    await expect(channelRow(page, '0').getByTestId('plc-channel-tag')).toHaveValue('Quittieren');
    // Austausch liegt über dem Fenster und lässt es offen
    await page.getByTestId('plc-window-export').click();
    await expect(page.getByTestId('plc-export')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('plc-export')).toHaveCount(0);
    await expect(page.getByTestId('plc-window')).toBeVisible();
    await closePlcWindow(page);

    const saved = await stateOfFile(file);
    // Adresse und Symbolname stehen als Text am Symbol (gleiche Zeichenbefehle wie Bildschirm und PDF)
    const drawn = await displayListOfFile(file, 0);
    expect(drawn).toContain('%IX0.0');
    expect(drawn).toContain('Quittieren');
    expect(saved.plcChannels.size).toBe(8);
    expect(symbolsOf(saved).filter((o) => o.channelAssignments !== undefined)).toHaveLength(2);
  } finally {
    await closeApp(app);
  }
});
