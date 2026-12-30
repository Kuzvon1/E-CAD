/**
 * M15 T6, Schriftfeld-Editor: kopieren und bearbeiten, Feld setzen, 10 Strompfade, speichern, zuweisen, ein Undo;
 * Abbrechen ohne Kopie; Wirkung vor dem Speichern; gesperrte Revision; Entwurf bei Projektwechsel und Neustart.
 * Mit `ECAD_E2E_SHOTS=<Ordner>` entstehen Bildschirmfotos.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  setContentSize,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

const Shots = process.env['ECAD_E2E_SHOTS'] ?? '';

async function shot(page: Page, name: string): Promise<void> {
  if (Shots === '') return;
  mkdirSync(Shots, { recursive: true });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: join(Shots, `${name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

async function newProject(
  userDataDir?: string,
  size = { width: 1600, height: 1000 },
): Promise<{ app: ElectronApplication; page: Page; userDataDir: string }> {
  const launched = await launchApp(userDataDir);
  await setContentSize(launched.app, size.width, size.height);
  await clickMenu(launched.app, 'file.new');
  await waitForRender(launched.page);
  return launched;
}

/** Lokale Koordinaten des Schriftfelds (mm) → Fensterkoordinaten. */
async function tePoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ([lx, ly]) => {
      const svg = document.querySelector<SVGSVGElement>('[data-testid=te-canvas]');
      const matrix = svg?.getScreenCTM();
      if (!svg || !matrix) throw new Error('canvas missing');
      const p = svg.createSVGPoint();
      p.x = (lx ?? 0) * 100;
      p.y = (ly ?? 0) * 100;
      const q = p.matrixTransform(matrix);
      return { x: q.x, y: q.y };
    },
    [x, y],
  );
}

async function teClick(page: Page, x: number, y: number): Promise<void> {
  const p = await tePoint(page, x, y);
  await page.mouse.click(p.x, p.y);
}

async function teDrag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const a = await tePoint(page, ...from);
  const b = await tePoint(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
}

async function commit(page: Page, id: string, value: string): Promise<void> {
  const input = page.getByTestId(id);
  await input.fill(value);
  await input.press('Enter');
}

const editor = (page: Page) => page.getByTestId('template-editor');
const rows = (page: Page) => page.getByTestId('template-row');

async function openEditor(page: Page, row: number): Promise<void> {
  if ((await page.getByTestId('templates-dialog').count()) === 0) {
    await page.getByTestId('open-templates').click();
  }
  await rows(page).nth(row).click();
  await page.getByTestId('template-edit').click();
  await expect(editor(page)).toBeVisible();
}

async function closeTemplates(page: Page): Promise<void> {
  await page.getByTestId('templates-dialog').getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('templates-dialog')).toHaveCount(0);
}

async function assignToFirstPage(page: Page, label: string): Promise<void> {
  await page.getByTestId('nav-page').first().click();
  await page.getByTestId('nav-edit').click();
  await page.getByTestId('page-template').selectOption({ label });
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('page-dialog')).toHaveCount(0);
}

const Copy = 'Standard (Kopie)';

/** Legt die Kopie über den Editor an und weist sie der ersten Seite zu. */
async function makeAssignedCopy(page: Page): Promise<string> {
  await openEditor(page, 0);
  const name = await page.getByTestId('te-name').inputValue();
  await page.getByTestId('te-save').click();
  await expect(editor(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);
  await closeTemplates(page);
  await assignToFirstPage(page, name);
  return name;
}

const rowOf = async (page: Page, name: string): Promise<number> => {
  const texts = await rows(page).locator('span').allTextContents();
  return texts.indexOf(name);
};

async function editAssigned(page: Page, name: string): Promise<void> {
  await page.getByTestId('open-templates').click();
  await openEditor(page, await rowOf(page, name));
}

test('Kopieren und bearbeiten, Feld setzen, 10 Pfade, speichern, zuweisen, ein Undo', async () => {
  const { app, page } = await newProject();
  try {
    await page.getByTestId('open-templates').click();
    await rows(page).first().click();
    await expect(page.getByTestId('template-edit')).toHaveText('Kopieren und bearbeiten');
    await shot(page, '00-vorlagen');
    await page.getByTestId('template-edit').click();
    await expect(page.getByRole('dialog', { name: 'Schriftfeld bearbeiten' })).toBeVisible();
    await expect(page.getByTestId('te-usage')).toContainText('Neue Vorlage');
    await shot(page, '01-editor');

    // Feld setzen: Inhalt mit deutschem Namen wählen, Stelle anklicken, Lage als Zahl nachstellen
    await page.getByTestId('te-tool-field').click();
    await page.getByTestId('te-tool-source').selectOption({ value: 'project.description' });
    await teClick(page, 20, 8);
    await expect(page.getByTestId('te-element')).toHaveAttribute('data-kind', 'field');
    await expect(page.getByTestId('te-source')).toHaveValue('project.description');
    await expect(page.getByTestId('te-example')).toContainText('Beispiel');
    await commit(page, 'te-x', '22,5');
    await expect(page.getByTestId('te-x')).toHaveValue('22,5');
    await shot(page, '02-feld');

    // Linie und Rechteck zeichnen, verschieben, Größe am Griff ändern
    await page.getByTestId('te-tool-rectangle').click();
    await teDrag(page, [40, 2], [60, 10]);
    await expect(page.getByTestId('te-width')).toHaveValue('20');
    await page.getByTestId('te-tool-select').click();
    // am linken Rand fassen (die Mitte jeder Seite ist ein Griff)
    await teDrag(page, [40, 4], [45, 4]);
    await expect(page.getByTestId('te-x')).toHaveValue('45');
    await teDrag(page, [65, 10], [70, 12]);
    await expect(page.getByTestId('te-width')).toHaveValue('25');
    await expect(page.getByTestId('te-boxheight')).toHaveValue('10');
    await shot(page, '03-rechteck');
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('te-element')).toHaveCount(0);

    // 10 Strompfade
    await page.getByTestId('te-column-mode').selectOption('count');
    await commit(page, 'te-column-count', '10');
    await shot(page, '04-vorlage');
    await page.getByTestId('te-tab-preview').click();
    await expect(page.getByTestId('te-preview-A4')).toContainText('10');
    await shot(page, '05-vorschau');
    await page.getByTestId('te-long').check();
    await shot(page, '06-vorschau-lang');
    await page.getByTestId('te-long').uncheck();

    await page.getByTestId('te-save').click();
    await expect(editor(page)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(2);
    await closeTemplates(page);
    await assignToFirstPage(page, Copy);
    await waitForRender(page);
    await shot(page, '07-seite');

    // Ändern: Zahl der Seiten und Pfadwechsel stehen vor dem Speichern da
    await editAssigned(page, Copy);
    await expect(page.getByTestId('te-usage')).toContainText('Wirkt auf: 1 Seite');
    await expect(page.getByTestId('te-usage')).toContainText('geänderten Strompfaden: 0');
    await commit(page, 'te-column-count', '12');
    await expect(page.getByTestId('te-usage')).toContainText('geänderten Strompfaden: 1');
    await page.getByTestId('te-save').click();
    const confirm = page.getByTestId('te-save-confirm');
    await expect(confirm).toContainText('Wirkt auf: 1 Seite');
    await expect(confirm).toContainText('geänderten Strompfaden: 1');
    await shot(page, '08-speichern');
    await confirm.getByTestId('dialog-ok').click();
    await expect(editor(page)).toHaveCount(0);
    await closeTemplates(page);

    // Ein Undo nimmt das Speichern vollständig zurück
    await expect
      .poll(async () => (await menuItem(app, 'edit.undo'))?.label)
      .toBe('Rückgängig: Schriftfeldvorlage ändern');
    await clickMenu(app, 'edit.undo');
    await editAssigned(page, Copy);
    await expect(page.getByTestId('te-column-count')).toHaveValue('10');
    await page.getByTestId('te-close').click();
    await expect(editor(page)).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});

test('Abbrechen hinterlässt keine Kopie; Tastatur fragt vor dem Verwerfen', async () => {
  const { app, page } = await newProject(undefined, { width: 1280, height: 720 });
  try {
    const undoBefore = (await menuItem(app, 'edit.undo'))?.enabled;
    // Ohne Änderung schließt Esc sofort
    await openEditor(page, 0);
    await page.keyboard.press('Escape');
    await expect(editor(page)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(1);

    await openEditor(page, 0);
    // Ohne Maus: Werkzeug wählen, Eingabetaste auf der Zeichenfläche setzt in die Mitte
    await page.getByTestId('te-tool-text').focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('te-canvas').focus();
    await page.keyboard.press('Enter');
    await commit(page, 'te-content', 'Freigabe');
    await page.getByTestId('te-canvas').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+z');
    await shot(page, '09-klein');
    // Nach dem Rückgängig ist nichts gewählt: Esc fragt nach, Esc bleibt im Entwurf
    await page.keyboard.press('Escape');
    const discard = page.getByTestId('te-discard');
    await expect(discard).toContainText('Änderungen verwerfen?');
    await page.keyboard.press('Escape');
    await expect(discard).toHaveCount(0);
    await expect(editor(page)).toBeVisible();
    await page.getByTestId('te-close').click();
    await discard.getByTestId('dialog-ok').click();
    await expect(editor(page)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(1);
    expect((await menuItem(app, 'edit.undo'))?.enabled).toBe(undoBefore);
  } finally {
    await closeApp(app);
  }
});

test('Freigegebene Revision: nachholen, ohne den Entwurf zu verlieren', async () => {
  const { app, page } = await newProject();
  try {
    const name = await makeAssignedCopy(page);
    await clickMenu(app, 'tools.manageRevisions');
    const window = page.getByTestId('revision-window');
    await window.getByTestId('revision-new').click();
    const start = page.getByTestId('revision-start');
    await start.getByTestId('revision-author').fill('Anwender');
    await start.getByTestId('revision-description').fill('Erstausgabe');
    await start.getByTestId('revision-description').press('Enter');
    await page.getByTestId('revision-release').click();
    await page.getByTestId('release-dialog').getByTestId('sign-name').press('Enter');
    await expect(page.getByTestId('release-dialog')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(window).toHaveCount(0);

    await editAssigned(page, name);
    await commit(page, 'te-tb-width', '190');
    await page.getByTestId('te-save').click();
    await page.getByTestId('te-save-confirm').getByTestId('dialog-ok').click();
    const prompt = page.getByTestId('revision-prompt');
    await expect(prompt).toBeVisible();
    await shot(page, '10-gesperrt');
    // Ablehnen: Entwurf bleibt
    await prompt.getByTestId('dialog-cancel').click();
    await expect(editor(page)).toBeVisible();
    await expect(page.getByTestId('te-tb-width')).toHaveValue('190');
    await expect(page.getByTestId('te-notice')).toContainText('Noch nicht gespeichert');

    await page.getByTestId('te-save').click();
    await page.getByTestId('te-save-confirm').getByTestId('dialog-ok').click();
    await prompt.getByTestId('revision-description').fill('Schriftfeld breiter');
    await prompt.getByTestId('revision-description').press('Enter');
    await expect(editor(page)).toHaveCount(0);
    await closeTemplates(page);
    await editAssigned(page, name);
    await expect(page.getByTestId('te-tb-width')).toHaveValue('190');
  } finally {
    await closeApp(app);
  }
});

test('Entwurf übersteht Projektwechsel und Neustart und wird angeboten', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-te-'));
  const file = join(dir, 'entwurf.ecad');
  const first = await newProject();
  try {
    const { app, page } = first;
    await makeAssignedCopy(page);
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('entwurf.ecad');
    await editAssigned(page, Copy);
    await commit(page, 'te-tb-width', '170');

    // Projektwechsel bei offenem Editor: Meldung, der Entwurf bleibt gesichert
    await clickMenu(app, 'file.close');
    await expect(page.getByTestId('te-switched')).toContainText(Copy);
    await expect(editor(page)).toHaveCount(0);
    await shot(page, '11-gewechselt');
    await page.getByTestId('te-switched').getByTestId('dialog-cancel').click();
  } finally {
    await closeApp(first.app);
  }

  const second = await launchApp(first.userDataDir);
  try {
    const { app, page } = second;
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    const restore = page.getByTestId('te-restore');
    await expect(restore).toContainText(Copy);
    await shot(page, '12-angeboten');
    await restore.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('te-tb-width')).toHaveValue('170');
    await page.getByTestId('te-close').click();
    await page.getByTestId('te-discard').getByTestId('dialog-ok').click();
    await expect(editor(page)).toHaveCount(0);
  } finally {
    await closeApp(second.app);
  }
});
