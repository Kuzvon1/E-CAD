import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { WireObject } from '@ecad/core/contracts';
import {
  clickMenu,
  clickPage,
  closeApp,
  colorPixels,
  displayListOfFile,
  dragPage,
  launchApp,
  menuItem,
  placeAt,
  setContentSize,
  startPlacing,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

/** M3 E2E G4 (Attribute und Nummerierung) und G5 (Netzliste aus der App bytegleich). */

test('G4: Attribute dreier Leitungen, Aderfarbe, Nummerierung mit Vorlage, Handnummer bleibt', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m3g4-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);

    // drei senkrechte Leitungen zwischen je zwei Schließern
    await startPlacing(page, 'Schließer');
    await placeAt(page, [
      [60, 60],
      [100, 60],
      [140, 60],
      [60, 120],
      [100, 120],
      [140, 120],
    ]);
    await clickMenu(app, 'insert.wire');
    for (const x of [60, 100, 140]) {
      await clickPage(page, x, 72);
      await clickPage(page, x, 120);
    }
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 9');
    await page.mouse.move(5, 5);

    // Rahmen rechts → links schneidet nur die Leitungen
    await dragPage(page, [160, 94], [40, 98]);
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 3');
    const cross = page.getByTestId('prop-wire.crossSection');
    await cross.fill('1,5');
    await cross.press('Enter');
    await expect(cross).toHaveValue('1,5 mm²');
    await page.getByTestId('prop-wire.color').selectOption('BK');
    await expect(page.getByTestId('prop-wire.color')).toHaveValue('BK');
    // ein Undo-Schritt für alle drei Leitungen (Fokus aus dem Textfeld, sonst greift natives Undo)
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('prop-wire.color')).toHaveValue('');
    await clickMenu(app, 'edit.redo');
    await expect(page.getByTestId('prop-wire.color')).toHaveValue('BK');

    await clickMenu(app, 'view.wireColors');
    await expect.poll(async () => (await menuItem(app, 'view.wireColors'))?.checked).toBe(true);
    // Aderfarbe sichtbar: BK gleicht der Layerfarbe, daher kurz RD (#d01010) setzen; Rot erscheint nur
    // mit eingeschalteter Ansicht und verschwindet ohne sie
    const red = [208, 16, 16] as const;
    expect(await colorPixels(page, 'scene-canvas', red, 40)).toBe(0);
    await page.getByTestId('prop-wire.color').selectOption('RD');
    await expect.poll(() => colorPixels(page, 'scene-canvas', red, 40)).toBeGreaterThan(100);
    await clickMenu(app, 'view.wireColors');
    await expect.poll(() => colorPixels(page, 'scene-canvas', red, 40)).toBe(0);
    await clickMenu(app, 'view.wireColors');
    await expect.poll(() => colorPixels(page, 'scene-canvas', red, 40)).toBeGreaterThan(100);
    await page.getByTestId('prop-wire.color').selectOption('BK');
    await expect(page.getByTestId('prop-wire.color')).toHaveValue('BK');
    await expect.poll(() => colorPixels(page, 'scene-canvas', red, 40)).toBe(0);

    // Vorlage {pageNumber}.{counter}
    await clickMenu(app, 'file.projectProperties');
    const template = page.getByTestId('project-wires-template');
    await template.fill('{pageNumber}.{counter}');
    await expect(page.getByTestId('project-wires-example')).toHaveText('3.1');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('project-dialog')).toHaveCount(0);

    // Projekt nummerieren
    await page.keyboard.press('Escape');
    await clickMenu(app, 'tools.numberWires');
    await page.getByTestId('numbering-scope-project').check();
    await expect(page.getByTestId('numbering-preview')).toContainText('3');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('message')).toHaveText('Leitungen nummeriert.');
    await clickPage(page, 100, 96);
    await expect(page.getByTestId('prop-wire.number')).toHaveValue('1.2');

    // von Hand ändern, dann automatische ersetzen: Handnummer bleibt
    const number = page.getByTestId('prop-wire.number');
    await number.fill('X99');
    await number.press('Enter');
    await expect(page.getByTestId('prop-wire.numberSource')).toHaveValue('manual');
    await page.keyboard.press('Escape');
    await clickMenu(app, 'tools.numberWires');
    await page.getByTestId('numbering-scope-project').check();
    await page.getByTestId('numbering-overwrite').selectOption('auto');
    await page.getByTestId('dialog-ok').click();
    await clickPage(page, 100, 96);
    await expect(page.getByTestId('prop-wire.number')).toHaveValue('X99');

    // Speichern, öffnen: Werte erhalten
    const file = join(dir, 'g4.ecad');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');
    await clickMenu(app, 'file.close');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 9');
    await clickPage(page, 100, 96);
    await expect(page.getByTestId('prop-wire.number')).toHaveValue('X99');
    await expect(page.getByTestId('prop-wire.crossSection')).toHaveValue('1,5 mm²');

    const state = await stateOfFile(file);
    const wires = [...state.pageObjects.values()].filter((o): o is WireObject => o.kind === 'wire');
    expect(wires).toHaveLength(3);
    for (const w of wires) {
      expect(w.attributes).toMatchObject({ crossSection: 1500, color: 'BK' });
    }
    const numbers = wires.map((w) => w.attributes.number).sort();
    expect(numbers).toContain('X99');
    expect(numbers.filter((n) => n.startsWith('1.'))).toHaveLength(2);
    expect(state.settings.wires.numbering.template).toBe('{pageNumber}.{counter}');
    // Nummern stehen auf dem Plan (Display-Liste der Seite, Layer wireLabels)
    const list = await displayListOfFile(file);
    for (const n of numbers) expect(list).toContain(JSON.stringify(n));
  } finally {
    await closeApp(app);
  }
});

test('G5: Netzliste des Motorstarters aus der App bytegleich zur Referenz', async () => {
  const source = process.env['ECAD_MOTOR_STARTER_FILE'];
  if (source === undefined) throw new Error('ECAD_MOTOR_STARTER_FILE fehlt (globalSetup)');
  const golden = resolve(
    import.meta.dirname,
    '../../../packages/core/test/fixtures/circuits/motor-starter.netlist.json',
  );
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m3g5-'));
  const { app, page } = await launchApp();
  try {
    await stubOpenPath(app, source);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('motor-starter.ecad');
    await waitForRender(page);
    const out = join(dir, 'motor-starter.ecadnet.json');
    await stubSavePath(app, out);
    await clickMenu(app, 'tools.exportNetlist');
    await expect(page.getByTestId('message')).toHaveText('Netzliste exportiert.');
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(golden, 'utf8'));
  } finally {
    await closeApp(app);
  }
});
