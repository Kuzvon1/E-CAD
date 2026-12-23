import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  placeAt,
  setContentSize,
  startPlacing,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

/**
 * M10 E2E G1 (docs/plans/M10.md): eigene Regel anlegen, prüfen, Befund ausnehmen, speichern, neu öffnen,
 * die Ausnahme gilt. Bildschirmfotos landen in `tmp/m10` (nicht in Git).
 */

const Shots = join(process.cwd(), '..', '..', 'tmp', 'm10');

async function screenshot(page: Page, name: string): Promise<void> {
  mkdirSync(Shots, { recursive: true });
  await page.screenshot({ path: join(Shots, `${name}.png`) });
}

test('G1: eigene Regel, Ausnahme mit Begründung, nach dem Neuöffnen gültig', async () => {
  test.setTimeout(120_000);
  const file = join(mkdtempSync(join(tmpdir(), 'ecad-m10-g1-')), 'regeln.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1280, 860);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await startPlacing(page, 'Motor');
    await placeAt(page, [[150, 120]]);

    // eigene Regel über das Menü anlegen
    await clickMenu(app, 'tools.ruleSettings');
    const settings = page.getByTestId('rule-settings');
    await expect(settings).toBeVisible();
    await expect(settings.getByTestId('rule-norm-notice')).toBeVisible();
    await settings.getByTestId('custom-rule-new').click();
    const form = page.getByTestId('custom-rule-dialog');
    await form.getByTestId('custom-rule-name').fill('Funktionstext fehlt');
    await form.getByTestId('custom-rule-severity').selectOption('error');
    await form.getByTestId('condition-field').selectOption('functionText');
    await form.getByTestId('condition-operator').selectOption('isEmpty');
    await form.getByTestId('custom-rule-message').fill('{designation} braucht einen Funktionstext');
    await expect(form.getByTestId('custom-rule-preview-count')).toHaveAttribute('data-count', '1');
    await screenshot(page, 'g1-eigene-regel');
    // Tastatur: Eingabe speichert
    await form.getByTestId('custom-rule-message').press('Enter');
    await expect(form).toBeHidden();
    await expect(settings.getByTestId('custom-rule')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();

    // prüfen und ausnehmen
    await clickMenu(app, 'tools.checkProject');
    const panel = page.getByTestId('rule-check-panel');
    const finding = panel.locator('[data-testid=rule-message][data-code="custom.rule"]');
    await expect(finding).toHaveCount(1);
    await finding.click();
    await panel.getByTestId('rule-except').click();
    const dialog = page.getByTestId('exception-dialog');
    await dialog.getByTestId('exception-reason').fill('Steht im Lastenheft');
    await dialog.getByTestId('exception-author').fill('Prüfer');
    await dialog.getByTestId('exception-reason').press('Enter');
    await expect(dialog).toBeHidden();
    await expect(finding).toHaveCount(0);
    await expect(panel.getByTestId('rule-excepted')).toContainText('Steht im Lastenheft');
    await expect(panel.getByTestId('rule-excepted-count')).toHaveText('Ausgenommen: 1');
    await screenshot(page, 'g1-ausgenommen');

    // speichern und neu öffnen
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');
    await clickMenu(app, 'file.close');
    await expect(panel.getByTestId('rule-excepted')).toBeHidden();
    const saved = await stateOfFile(file);
    expect([...saved.customRules.values()].map((r) => r.name)).toEqual(['Funktionstext fehlt']);
    expect([...saved.ruleExceptions.values()].map((e) => e.reason)).toEqual([
      'Steht im Lastenheft',
    ]);

    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    await clickMenu(app, 'tools.checkProject');
    await expect(panel.getByTestId('rule-excepted')).toContainText('Steht im Lastenheft');
    await expect(finding).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});
