/**
 * M14 T7: Funktion je Klemmenebene im Fenster „Klemmentypen“ samt Prüfung; Wahlschalter mit Kontaktart je Durchgang im
 * Symbol-Editor. Bildschirmfotos nur mit `ECAD_M14_SHOTS`.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { resolveContactPoles } from '@ecad/core';
import {
  clickMenu,
  closeApp,
  launchApp,
  placeAt,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createArticleFixture } from './m6-reports.fixture';

const Shots = process.env['ECAD_M14_SHOTS'];
const shot = async (page: Page, name: string): Promise<void> => {
  if (Shots !== undefined) await page.screenshot({ path: join(Shots, `${name}.png`) });
};
const Double = 'Doppelstockklemme 2,5 mm²';

test('T7: Etagenklemme mit Schutzleiterebene, falsche Ebene wird gemeldet', async () => {
  test.setTimeout(120_000);
  const { file } = await createArticleFixture(mkdtempSync(join(tmpdir(), 'ecad-m14-level-')));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1280, 860);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);

    const dialog = page.getByTestId('terminal-types-dialog');
    const row = dialog.locator(`[data-testid=terminal-type-row][data-name="${Double}"]`);
    const levels = row.getByTestId('terminal-type-level-function');
    const change = async (action: () => Promise<unknown>): Promise<void> => {
      await clickMenu(app, 'tools.manageTerminalTypes');
      await action();
      await dialog.getByTestId('dialog-cancel').click();
      await expect(dialog).toBeHidden();
      await clickMenu(app, 'tools.checkProject');
    };
    // Klemme 5: 24 V auf Ebene 1, 0 V auf Ebene 2.
    const findings = page.locator(
      '[data-testid=rule-message][data-code="norm.protectiveTerminalMismatch"]',
    );

    await clickMenu(app, 'tools.checkProject');
    await expect(page.getByTestId('rule-check-panel')).toBeVisible();
    await expect(findings).toHaveCount(0);

    await change(async () => {
      // Einstöckige Klemmen bieten die Wahl je Ebene nicht an.
      const plain = dialog.locator('[data-name="Durchgangsklemme 4 mm²"]');
      await expect(plain.getByTestId('terminal-type-function').locator('option')).toHaveCount(5);
      await expect(levels).toHaveCount(0);
      await row
        .getByTestId('terminal-type-function')
        .selectOption({ label: 'je Ebene verschieden' });
      await expect(levels).toHaveCount(2);
      await levels.first().selectOption({ label: 'Schutzleiterklemme' });
      await expect(levels.first()).toHaveAttribute('aria-label', 'Funktion der Ebene 1');
      await shot(page, 'klemmentyp-je-ebene');
    });
    await expect(findings).toHaveCount(1);
    await expect(findings).toContainText(':5.1');

    await change(async () => {
      await levels.first().selectOption('terminal');
      await levels.last().selectOption('terminalPE');
    });
    await expect(findings).toHaveCount(1);
    await expect(findings).toContainText(':5.2');

    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');
    const saved = [...(await stateOfFile(file)).terminalTypes.values()];
    expect(saved.find((t) => t.name === Double)?.levelFunctions).toEqual([
      'terminal',
      'terminalPE',
    ]);
    expect(saved.filter((t) => 'levelFunctions' in t)).toHaveLength(1);

    // Eine Funktion für alle Ebenen: wieder wie vorher.
    await change(() => row.getByTestId('terminal-type-function').selectOption('terminal'));
    await expect(findings).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});

test('T7: Wahlschalter mit Öffner und Schließer im Symbol-Editor', async () => {
  test.setTimeout(120_000);
  const file = join(mkdtempSync(join(tmpdir(), 'ecad-m14-path-')), 'wahlschalter.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await clickMenu(app, 'tools.symbolEditor');
    await page.getByTestId('editor-library-search').fill('Wahlschalter');
    await page
      .locator('[data-testid=editor-library-symbol][data-symbol-key="switch.selector.3pos"]')
      .click();
    await page.getByTestId('editor-copy').click();

    const kind = page.getByTestId('meta-contactKind');
    const paths = page.getByTestId('meta-path-contactKind');
    await expect(paths).toHaveCount(0);
    await kind.selectOption({ label: 'je Durchgang verschieden' });
    await expect(paths).toHaveCount(3);
    await page.getByLabel('Kontakt 1 – 3').selectOption({ label: 'Öffner' });
    await shot(page, 'symbol-je-durchgang');
    // Rückgängig und Wiederholen im Editor
    await page.getByTestId('editor-undo').click();
    await expect(page.getByLabel('Kontakt 1 – 3')).toHaveValue('NO');
    await page.getByTestId('editor-redo').click();
    await expect(page.getByLabel('Kontakt 1 – 3')).toHaveValue('NC');
    await expect(page.getByTestId('editor-valid')).toBeVisible();
    await page.getByTestId('editor-save').click();
    await expect(page.getByTestId('editor-notice')).toContainText('gespeichert');
    await page.getByTestId('editor-close').click();

    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-select').selectOption('__project__');
    await page.getByTestId('library-symbol').first().dblclick();
    await placeAt(page, [[150, 120]]);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');

    const [symbol] = (await stateOfFile(file)).projectSymbols.values();
    const poles = symbol === undefined ? [] : resolveContactPoles(symbol.definition);
    expect(poles.map((p) => p.kind).sort()).toEqual(['NC', 'NO', 'NO']);
  } finally {
    await closeApp(app);
  }
});
