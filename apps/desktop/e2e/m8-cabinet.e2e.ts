import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  waitForRender,
} from './helpers';
import { createCabinetFixture } from './m8-cabinet.fixture';

/**
 * M8 E2E G1 (docs/plans/M8.md, T8): Projekt ohne Schrank öffnen → Schrank mit Platte und Tür anlegen →
 * Schiene und Kanal → -K1 und -F1 platzieren → -K1 auf -F1 ziehen → Überlappung wird angezeigt und von
 * „Projekt prüfen“ gemeldet → Undo → Befund weg → Speichern, Öffnen → unverändert.
 */

const shots = join(tmpdir(), 'ecad-m8-shots');
mkdirSync(shots, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, `${name}.png`) });

async function openProject(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await waitForRender(page);
}

async function openCabinetWindow(app: ElectronApplication, page: Page): Promise<void> {
  await clickMenu(app, 'tools.manageCabinets');
  await expect(page.getByTestId('cabinet-window')).toBeVisible();
}

async function closeCabinetWindow(page: Page): Promise<void> {
  await page.getByTestId('cabinet-window').getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('cabinet-window')).toHaveCount(0);
}

const byDevice = (page: Page, testId: string, device: string): Locator =>
  page.locator(`[data-testid=${testId}][data-label$="${device}"]`);

async function centerOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('not visible');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function placeOnRail(page: Page, device: string, offset: string): Promise<void> {
  await byDevice(page, 'cabinet-tree-unplaced', device).click();
  await page.getByTestId('cabinet-place-offset').fill(offset);
  await page.getByTestId('cabinet-place').click();
  await expect(byDevice(page, 'cabinet-item', device)).toBeVisible();
}

test('M8 G1: Schrank anlegen, platzieren, Überlappung ziehen, prüfen, Undo, Speichern/Öffnen', async () => {
  test.setTimeout(150_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m8g1-'));
  const file = await createCabinetFixture(dir, true);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await openProject(app, page, file);

    // --- Assistent ---------------------------------------------------------------------------------
    await openCabinetWindow(app, page);
    await expect(page.getByTestId('cabinet-empty')).toBeVisible();
    await page.getByTestId('cabinet-new').click();
    await page.getByTestId('cabinet-new-location').selectOption({ label: '+S1' });
    await expect(page.getByTestId('cabinet-new-name')).toHaveValue('Schaltschrank S1');
    await shot(page, '01-assistent');
    await page.getByTestId('cabinet-new-dialog').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('cabinet-tree-surface')).toHaveCount(2);

    // --- Schiene und Kanal als Zahl ----------------------------------------------------------------
    await page.getByTestId('cabinet-new-rail-x').fill('60');
    await page.getByTestId('cabinet-new-rail-y').fill('302,5');
    await page.getByTestId('cabinet-new-rail-length').fill('420');
    await page.getByTestId('cabinet-add-rail').click();
    await expect(page.getByTestId('cabinet-rail')).toHaveCount(1);
    await page.getByTestId('cabinet-new-duct-x').fill('40');
    await page.getByTestId('cabinet-new-duct-y').fill('200');
    await page.getByTestId('cabinet-new-duct-length').fill('460');
    await page.getByTestId('cabinet-add-duct').click();
    await expect(page.getByTestId('cabinet-duct')).toHaveCount(1);

    // --- -F1 über Zahl, -K1 ebenso -----------------------------------------------------------------
    await placeOnRail(page, '-F1', '64');
    await placeOnRail(page, '-K1', '128');
    await expect(page.getByTestId('cabinet-marker')).toHaveCount(0);
    await expect(page.locator('[data-testid=cabinet-finding][data-code=overlap]')).toHaveCount(0);
    await shot(page, '02-platziert');

    // --- -K1 auf -F1 ziehen: Befund schon beim Ziehen ---------------------------------------------
    const k1 = await centerOf(byDevice(page, 'cabinet-item', '-K1'));
    const f1 = await centerOf(byDevice(page, 'cabinet-item', '-F1'));
    await page.mouse.move(k1.x, k1.y);
    await page.mouse.down();
    await page.mouse.move(f1.x + 6, f1.y, { steps: 8 });
    await expect(
      page.locator('[data-testid=cabinet-preview-marker][data-code=overlap]'),
    ).not.toHaveCount(0);
    await expect(page.getByTestId('cabinet-status')).toContainText('überdecken sich');
    await shot(page, '03-ziehen-ueberlappung');
    await page.mouse.up();
    await expect(page.getByTestId('cabinet-preview-marker')).toHaveCount(0);
    await expect(page.locator('[data-testid=cabinet-finding][data-code=overlap]')).toHaveCount(1);
    await expect(page.locator('[data-testid=cabinet-marker][data-code=overlap]')).toHaveCount(1);
    await shot(page, '04-ueberlappung');

    // --- „Projekt prüfen“ meldet, Sprung ins Fenster ----------------------------------------------
    await closeCabinetWindow(page);
    await clickMenu(app, 'tools.checkProject');
    const message = page.locator('[data-testid=rule-message][data-code="cabinet.overlap"]');
    await expect(message).toHaveCount(1);
    await message.dblclick();
    await expect(page.getByTestId('cabinet-window')).toBeVisible();
    await expect(page.getByTestId('cabinet-selected')).toHaveCount(1);

    // --- Undo im Fenster → Befund weg --------------------------------------------------------------
    await clickMenu(app, 'edit.undo');
    await expect(page.locator('[data-testid=cabinet-finding][data-code=overlap]')).toHaveCount(0);
    await expect(page.getByTestId('cabinet-marker')).toHaveCount(0);
    await closeCabinetWindow(page);
    await page.getByTestId('rule-close').click();

    // --- Speichern, Öffnen → unverändert -----------------------------------------------------------
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    const before = await stateOfFile(file);
    await clickMenu(app, 'file.close');
    await openProject(app, page, file);
    await openCabinetWindow(app, page);
    await expect(page.getByTestId('cabinet-item')).toHaveCount(2);
    await expect(page.locator('[data-testid=cabinet-finding][data-code=overlap]')).toHaveCount(0);
    await closeCabinetWindow(page);
    expect(before.cabinets.size).toBe(1);
    expect(before.cabinetSurfaces.size).toBe(2);
    expect(before.cabinetRails.size).toBe(1);
    expect(before.cabinetDucts.size).toBe(1);
    expect(before.cabinetPlacements.size).toBe(2);
    const offsets = [...before.cabinetPlacements.values()]
      .map((p) => (p.mount.type === 'rail' ? p.mount.offset : -1))
      .sort((a, b) => a - b);
    expect(offsets).toEqual([6_400, 12_800]);
  } finally {
    await closeApp(app);
  }
});

test('M8 T8: Beispielschrank – Tastatur, Ziehen aus dem Baum, Aufziehen, Ausnehmen, Einstellungen', async () => {
  test.setTimeout(150_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m8t8-'));
  const file = await createCabinetFixture(dir, false);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await openProject(app, page, file);
    await openCabinetWindow(app, page);
    await expect(page.getByTestId('cabinet-item')).toHaveCount(12);
    await shot(page, '05-beispielschrank');

    // Auswählen, Eigenschaften, Pfeiltasten (auf der Schiene nur längs), Entf, Undo
    const k2 = byDevice(page, 'cabinet-item', '-K2');
    const k2At = await centerOf(k2);
    await page.mouse.click(k2At.x, k2At.y);
    await expect(page.getByTestId('cabinet-offset')).toHaveValue('238');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await expect(page.getByTestId('cabinet-offset')).toHaveValue('249');
    await page.keyboard.press('ArrowUp');
    await expect(page.getByTestId('cabinet-offset')).toHaveValue('249');
    await shot(page, '06-auswahl');
    await page.keyboard.press('Delete');
    await expect(k2).toHaveCount(0);
    await expect(byDevice(page, 'cabinet-tree-unplaced', '-K2')).toBeVisible();

    // aus dem Baum auf die Schiene ziehen
    const item = await centerOf(byDevice(page, 'cabinet-tree-unplaced', '-K2'));
    const f2 = await byDevice(page, 'cabinet-item', '-F2').boundingBox();
    if (f2 === null) throw new Error('no -F2');
    await page.mouse.move(item.x, item.y);
    await page.mouse.down();
    await page.mouse.move(f2.x + f2.width * 2, f2.y + f2.height / 2, { steps: 10 });
    await expect(page.getByTestId('cabinet-ghost')).toHaveCount(1);
    await shot(page, '07-ziehen-aus-baum');
    await page.mouse.up();
    await expect(k2).toBeVisible();
    await expect(page.getByTestId('cabinet-offset')).toBeVisible();

    // nicht im Schrankaufbau und zurück
    await page.getByTestId('cabinet-not-mounted').click();
    await expect(page.getByTestId('cabinet-tree-out')).toContainText('-K2');
    await page.locator('[data-testid=cabinet-remount][data-label$="-K2"]').click();
    await expect(byDevice(page, 'cabinet-tree-unplaced', '-K2')).toBeVisible();

    // Review M8 W2: beim Schienenwechsel zeigt schon die Vorschau, was nach dem Ablegen gilt
    const k1 = await centerOf(byDevice(page, 'cabinet-item', '-K1'));
    const rail3 = await centerOf(page.locator('[data-testid=cabinet-rail][data-label=TS3]'));
    const x1 = await centerOf(byDevice(page, 'cabinet-item', '-X1'));
    await page.mouse.move(k1.x, k1.y);
    await page.mouse.down();
    await page.mouse.move(x1.x, rail3.y, { steps: 10 });
    await expect(
      page.locator('[data-testid=cabinet-preview-marker][data-code=overlap]'),
    ).not.toHaveCount(0);
    await expect(page.getByTestId('cabinet-status')).toContainText('überdecken sich');
    await page.mouse.up();
    await expect(page.locator('[data-testid=cabinet-finding][data-code=overlap]')).not.toHaveCount(
      0,
    );
    await page.getByTestId('cabinet-undo').click();
    await expect(page.locator('[data-testid=cabinet-finding][data-code=overlap]')).toHaveCount(0);

    // Review M8 N12: Esc im Feld setzt nur das Feld zurück
    const rail = await centerOf(page.locator('[data-testid=cabinet-tree-rail][data-label=TS1]'));
    await page.mouse.click(rail.x, rail.y);
    await page.getByTestId('cabinet-rail-length').fill('111');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('cabinet-rail-length')).toHaveValue('420');
    await expect(page.getByTestId('cabinet-window')).toBeVisible();

    // Fehlermeldung mit Dezimalkomma
    await placeOnRail(page, '-K2', '400,5');
    await expect(page.locator('[data-testid=cabinet-finding][data-code=beyondRail]')).toContainText(
      '25,5 mm',
    );
    await shot(page, '08-befunde');

    // Schiene mit der Maus aufziehen
    const canvas = await page.getByTestId('cabinet-canvas').boundingBox();
    const tr1 = await page.locator('[data-testid=cabinet-rail][data-label=TS3]').boundingBox();
    if (canvas === null || tr1 === null) throw new Error('no canvas');
    await page.getByTestId('cabinet-tool-rail').click();
    await page.mouse.move(tr1.x, tr1.y + tr1.height * 2.6);
    await page.mouse.down();
    await page.mouse.move(tr1.x + tr1.width * 0.8, tr1.y + tr1.height * 2.6, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByTestId('cabinet-rail')).toHaveCount(4);
    await expect(page.getByTestId('cabinet-rail-name')).toHaveValue('TS4');

    // Tür
    await page.locator('[data-testid=cabinet-tree-surface][data-label="Tür"]').click();
    await expect(page.getByTestId('cabinet-item')).toHaveCount(2);
    await shot(page, '09-tuer');
    await closeCabinetWindow(page);

    await clickMenu(app, 'file.projectProperties');
    const fieldset = page.getByTestId('project-cabinet');
    await fieldset.scrollIntoViewIfNeeded();
    await expect(page.getByTestId('project-cabinet-ductMaxFillPercent')).toHaveValue('40');
    await shot(page, '10-einstellungen');
    await page.getByTestId('project-cabinet-ductMaxFillPercent').fill('2');
    await page.getByTestId('project-dialog').getByTestId('dialog-ok').click();
    await openCabinetWindow(app, page);
    await expect(
      page.locator('[data-testid=cabinet-finding][data-code=ductOverfilled]'),
    ).not.toHaveCount(0);
    await shot(page, '11-fuellgrad');

    await closeCabinetWindow(page);
    await clickMenu(app, 'tools.createCabinetLayoutPage');
    await expect(page.getByTestId('cabinet-layout-dialog')).toBeVisible();
    await shot(page, '12-aufbauplan-dialog');
    await page.getByTestId('cabinet-layout-dialog').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('cabinet-layout-dialog')).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});
