import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  waitForRender,
  windowTitle,
} from './helpers';
import { createSourceProject, createTargetProject } from './m11-macros.fixture';
import {
  draftPath,
  macroFixture,
  macroPath,
  readMacroFile,
  workingCopy,
  writeImageProject,
  writeMacro,
} from './m15-macros.fixture';

/** M15 T10 (docs/plans/M15.md): Makros pflegen und die Makro-Werkstatt. */

const Name = 'Motorabgang';

/** Harter Abbruch samt Kindprozessen (wie `m12-recovery`). */
async function kill(app: ElectronApplication): Promise<void> {
  const child = app.process();
  const gone = new Promise((done) => child.once('exit', done));
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
  else child.kill('SIGKILL');
  await gone;
}
const macro = { ...macroFixture(), name: Name };
const temp = (name: string): string => mkdtempSync(join(tmpdir(), `ecad-m15t10-${name}-`));

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['ECAD_E2E_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

async function start(userDataDir: string | undefined, project: string) {
  const launched = await launchApp(userDataDir);
  await setContentSize(launched.app, 1400, 900);
  await stubOpenPath(launched.app, project);
  await clickMenu(launched.app, 'file.open');
  await waitForRender(launched.page);
  return launched;
}

async function selectInLibrary(app: ElectronApplication, page: Page, name = Name): Promise<void> {
  await clickMenu(app, 'insert.macro');
  await page.locator(`[data-testid=macro-item][data-name="${name}"]`).click();
  await expect(page.getByTestId('macro-preview')).toBeVisible();
}

const workshop = (page: Page) => page.getByTestId('macro-workshop');
const workshopState = (page: Page) => page.getByTestId('macro-workshop-state');

async function ready(page: Page): Promise<void> {
  await expect(workshop(page)).toBeVisible();
  await page.waitForSelector('[data-testid=ws-scene-canvas][data-render-ready=true]');
}

async function openWorkshop(app: ElectronApplication, page: Page, name = Name): Promise<void> {
  await selectInLibrary(app, page, name);
  await page.getByTestId('macro-edit-drawing').click();
  await ready(page);
}

/** Seitenkoordinaten (mm, A3 quer bei „Ganze Seite“) → Fensterpunkt der Werkstatt. */
async function point(page: Page, xMm: number, yMm: number): Promise<{ x: number; y: number }> {
  const box = await page.getByTestId('ws-overlay-canvas').boundingBox();
  if (box === null) throw new Error('canvas');
  const scale = Math.min((box.width - 32) / 420, (box.height - 32) / 297);
  return {
    x: box.x + box.width / 2 + (xMm - 210) * scale,
    y: box.y + box.height / 2 + (yMm - 148.5) * scale,
  };
}

/** Zeichnet eine Linie in die Werkstatt: die kleinste sichtbare Änderung. */
async function drawLine(page: Page, y = 250): Promise<void> {
  await page.getByTestId('ws-tool-line').click();
  for (const x of [300, 360]) {
    const p = await point(page, x, y);
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(workshopState(page)).toHaveAttribute('data-dirty', 'true');
}

/** Erstes Teilstück einer Leitung des Makros (Seitenkoordinaten in 1/100 mm). */
async function wireRoute(id: string): Promise<{ x: number; y: number }[]> {
  const { createDocumentState, openMacroWorkshop, wirePoints } = await import('@ecad/core');
  const opened = openMacroWorkshop(macro);
  if (!opened.ok) throw new Error('open');
  const state = createDocumentState(opened.value.snapshot);
  if (!state.ok) throw new Error('state');
  const wire = state.value.pageObjects.get(id);
  if (wire?.kind !== 'wire') throw new Error('wire');
  return [...wirePoints(state.value, wire)];
}

const lines = (m: { content: { objects: readonly { kind: string }[] } }): number =>
  m.content.objects.filter((o) => o.kind === 'line').length;

test('T10-1: Name, Ordner, Beschreibung, Stichwörter und Wertesätze ändern', async () => {
  const userData = temp('angaben');
  writeMacro(userData, macro);
  const { app, page } = await start(userData, await createTargetProject(temp('p')));
  try {
    await selectInLibrary(app, page);
    await page.getByTestId('macro-edit-details').click();
    const dialog = page.getByTestId('macro-details');
    await expect(dialog.getByTestId('macro-details-name')).toBeFocused();
    await dialog.getByTestId('macro-details-name').fill('Abgang klein');
    await dialog.getByTestId('macro-details-category').fill('Antriebe / Direkt');
    await dialog.getByTestId('macro-details-description').fill('Direktstart mit Schütz');
    await dialog.getByTestId('macro-details-keywords').fill('Motor, Schütz');
    const sets = dialog.getByTestId('macro-details-set');
    const before = await sets.count();
    await dialog.getByTestId('macro-details-set-add').click();
    await dialog.getByTestId('dialog-ok').click();
    await expect(dialog.getByTestId('dialog-error')).toContainText('braucht einen Namen');
    await sets.nth(before).getByTestId('macro-details-set-name').fill('Sondergröße');
    await shot(page, 'angaben');
    await dialog.getByTestId('dialog-ok').click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('macro-info')).toContainText('Abgang klein');
    await expect(page.locator('[data-testid=macro-item][data-name="Abgang klein"]')).toBeVisible();

    const stored = readMacroFile(userData, macro.id);
    expect(stored).toMatchObject({
      name: 'Abgang klein',
      category: 'Antriebe/Direkt',
      description: 'Direktstart mit Schütz',
      keywords: ['Motor', 'Schütz'],
    });
    expect(stored.valueSets.map((s) => s.name)).toContain('Sondergröße');
    expect(stored.content).toEqual(macro.content);
  } finally {
    await closeApp(app);
  }
});

test('T10-2/5: Speichern, Rückgängig und Zwischenablage treffen nie das Projekt', async () => {
  const userData = temp('werkstatt');
  writeMacro(userData, macro);
  const project = await createSourceProject(temp('p'));
  const { app, page } = await start(userData, project);
  try {
    // Eine Änderung im Projekt, damit es einen Undo-Verlauf zu schützen gibt.
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'edit.rotate');
    await clickMenu(app, 'file.save');
    await expect.poll(async () => (await windowTitle(app)).includes('•')).toBe(false);
    const undo = await menuItem(app, 'edit.undo');
    const objects = await page.getByTestId('status-objects').innerText();

    await openWorkshop(app, page);
    const before = workingCopy(userData);
    const title = await windowTitle(app);
    const saved = readFileSync(project);
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'false');
    await expect.poll(async () => (await menuItem(app, 'edit.undo'))?.enabled).toBe(false);
    await shot(page, 'werkstatt-offen');

    await drawLine(page);
    await expect.poll(async () => (await menuItem(app, 'edit.undo'))?.enabled).toBe(true);
    await clickMenu(app, 'edit.undo');
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'false');
    await clickMenu(app, 'edit.redo');
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'true');
    // Zwischenablage der Werkstatt.
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'edit.copy');
    await expect.poll(async () => (await menuItem(app, 'edit.paste'))?.enabled).toBe(true);
    await clickMenu(app, 'insert.image');
    await expect(page.getByTestId('macro-workshop-message')).toContainText('keine neuen Bilder');
    await expect(workshop(page).getByTestId('assign-article-button')).toBeHidden();

    // Strg+S fragt nach und schreibt nur das Makro.
    await page.keyboard.press('Control+s');
    const confirm = page.getByTestId('macro-save');
    await expect(confirm).toBeVisible();
    await shot(page, 'werkstatt-speichern');
    await confirm.getByTestId('dialog-ok').click();
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'false');
    expect(lines(readMacroFile(userData, macro.id))).toBe(lines(macro) + 1);
    expect(existsSync(draftPath(userData, macro.id))).toBe(false);

    // Der Menüklick auf Speichern ebenso; der Undo-Verlauf der Werkstatt überlebt das Speichern.
    await clickMenu(app, 'edit.undo');
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'true');
    await clickMenu(app, 'file.save');
    await page.getByTestId('macro-save').getByTestId('dialog-ok').click();
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'false');
    expect(lines(readMacroFile(userData, macro.id))).toBe(lines(macro));

    expect(workingCopy(userData)).toEqual(before);
    expect(readFileSync(project).equals(saved)).toBe(true);
    expect(await windowTitle(app)).toBe(title);

    await page.getByTestId('macro-workshop-close').click();
    await expect(workshop(page)).toBeHidden();
    await expect.poll(async () => (await menuItem(app, 'edit.undo'))?.label).toBe(undo?.label);
    await expect(page.getByTestId('status-objects')).toHaveText(objects);
  } finally {
    await closeApp(app);
  }
});

test('T10-3: Verwerfen fragt nach, lässt das Makro wie es war und räumt auf', async () => {
  const userData = temp('abbrechen');
  writeMacro(userData, macro);
  const file = readFileSync(macroPath(userData, macro.id));
  const { app, page } = await start(userData, await createTargetProject(temp('p')));
  try {
    await openWorkshop(app, page);
    await drawLine(page);
    await expect.poll(() => existsSync(draftPath(userData, macro.id))).toBe(true);
    await page.getByTestId('macro-workshop-close').click();
    const dialog = page.getByTestId('macro-discard');
    await dialog.getByTestId('dialog-cancel').click();
    await expect(workshop(page)).toBeVisible();
    await page.getByTestId('macro-workshop-close').click();
    await dialog.getByTestId('dialog-ok').click();
    await expect(workshop(page)).toBeHidden();
    expect(existsSync(draftPath(userData, macro.id))).toBe(false);
    expect(readFileSync(macroPath(userData, macro.id)).equals(file)).toBe(true);
    await openWorkshop(app, page);
    await expect(page.getByTestId('macro-draft')).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});

test('T10-4: nach einem Absturz wird der Zwischenstand angeboten', async () => {
  const userData = temp('absturz');
  writeMacro(userData, macro);
  const projectFile = await createTargetProject(temp('p'));
  const saved = readFileSync(projectFile);
  const first = await start(userData, projectFile);
  await openWorkshop(first.app, first.page);
  await drawLine(first.page);
  // Höchstens die letzten 2 s dürfen fehlen.
  await first.page.waitForTimeout(2_000);
  await kill(first.app);
  expect(existsSync(draftPath(userData, macro.id))).toBe(true);
  expect(readMacroFile(userData, macro.id)).toEqual(macro);
  expect(readFileSync(projectFile).equals(saved)).toBe(true);

  const { app, page } = await start(userData, projectFile);
  try {
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await selectInLibrary(app, page);
    await page.getByTestId('macro-edit-drawing').click();
    const offer = page.getByTestId('macro-draft');
    await expect(offer).toBeVisible();
    // Schon die Rückfrage hält Menübefehle vom Projekt fern.
    await expect.poll(async () => (await menuItem(app, 'file.saveAs'))?.enabled).toBe(false);
    await shot(page, 'zwischenstand');
    await offer.getByTestId('dialog-ok').click();
    await ready(page);
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'true');
    await page.keyboard.press('Control+s');
    await page.getByTestId('macro-save').getByTestId('dialog-ok').click();
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'false');
    expect(lines(readMacroFile(userData, macro.id))).toBe(lines(macro) + 1);
    expect(existsSync(draftPath(userData, macro.id))).toBe(false);
  } finally {
    await closeApp(app);
  }
});

test('T10-6: Projekt schließen und Beenden bei offener Werkstatt behalten den Zwischenstand', async () => {
  const userData = temp('beenden');
  writeMacro(userData, macro);
  const projectFile = await createTargetProject(temp('p'));
  const first = await start(userData, projectFile);
  await openWorkshop(first.app, first.page);
  await drawLine(first.page);
  await clickMenu(first.app, 'file.close');
  await expect(first.page.locator('.empty-hint')).toBeVisible();
  await expect(workshop(first.page)).toBeVisible();
  await drawLine(first.page, 270);
  await first.page.waitForTimeout(2_000);
  await closeApp(first.app);
  expect(lines(readMacroFile(userData, macro.id))).toBe(lines(macro));

  const { app, page } = await start(userData, projectFile);
  try {
    await selectInLibrary(app, page);
    await page.getByTestId('macro-edit-drawing').click();
    await page.getByTestId('macro-draft').getByTestId('dialog-ok').click();
    await ready(page);
    await page.keyboard.press('Control+s');
    await page.getByTestId('macro-save').getByTestId('dialog-ok').click();
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'false');
    expect(lines(readMacroFile(userData, macro.id))).toBe(lines(macro) + 2);
  } finally {
    await closeApp(app);
  }
});

test('T10-5: bei freigegebener Revision geht die Werkstatt', async () => {
  const userData = temp('revision');
  writeMacro(userData, macro);
  const { app, page } = await start(userData, await createTargetProject(temp('p')));
  try {
    await clickMenu(app, 'tools.manageRevisions');
    const window = page.getByTestId('revision-window');
    await window.getByTestId('revision-new').click();
    const begin = page.getByTestId('revision-start');
    await begin.getByTestId('revision-author').fill('Probe');
    await begin.getByTestId('revision-description').fill('Erstausgabe');
    await begin.getByTestId('revision-description').press('Enter');
    await window.getByTestId('revision-release').click();
    const release = page.getByTestId('release-dialog');
    await expect(release.getByTestId('revision-page').first()).toBeVisible();
    await release.getByTestId('sign-name').fill('Probe');
    await release.getByTestId('sign-name').press('Enter');
    await expect(release).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision A: freigegeben');

    await openWorkshop(app, page);
    const before = workingCopy(userData);
    await drawLine(page);
    await expect(page.getByTestId('revision-prompt')).toHaveCount(0);
    await page.keyboard.press('Control+s');
    await page.getByTestId('macro-save').getByTestId('dialog-ok').click();
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'false');
    expect(lines(readMacroFile(userData, macro.id))).toBe(lines(macro) + 1);
    expect(workingCopy(userData)).toEqual(before);
  } finally {
    await closeApp(app);
  }
});

test('Inzwischen geändert: nie still überschreiben', async () => {
  const userData = temp('geaendert');
  writeMacro(userData, macro);
  const { app, page } = await start(userData, await createTargetProject(temp('p')));
  try {
    await openWorkshop(app, page);
    await drawLine(page);
    writeMacro(userData, { ...macro, description: 'von außen geändert' });
    await page.keyboard.press('Control+s');
    const changed = page.getByTestId('macro-changed');
    await expect(changed).toContainText('inzwischen geändert');
    await shot(page, 'werkstatt-geaendert');
    await changed.getByTestId('dialog-cancel').click();
    expect(readMacroFile(userData, macro.id).description).toBe('von außen geändert');

    await page.keyboard.press('Control+s');
    await changed.getByTestId('macro-save-as-new').click();
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'false');
    await expect(workshop(page).getByRole('heading', { level: 2 })).toContainText('(neu)');
    expect(readMacroFile(userData, macro.id)).toEqual({
      ...macro,
      description: 'von außen geändert',
    });
    await page.getByTestId('macro-workshop-close').click();
    await clickMenu(app, 'insert.macro');
    await expect(page.getByTestId('macro-item')).toHaveCount(2);
  } finally {
    await closeApp(app);
  }
});

test('Gelöschte Leitung: die Zuordnung entfällt mit Hinweis', async () => {
  const userData = temp('bindung');
  writeMacro(userData, macro);
  const bound = macro.placeholders
    .flatMap((p) => p.bindings)
    .flatMap((b) => (b.field === 'wire.crossSection' ? [b.objectId] : []));
  const { app, page } = await start(userData, await createTargetProject(temp('p')));
  try {
    await openWorkshop(app, page);
    const [a, b] = await wireRoute(bound[0] ?? '');
    if (a === undefined || b === undefined) throw new Error('route');
    const p = await point(page, (a.x + b.x) / 200, (a.y + b.y) / 200);
    await page.mouse.click(p.x, p.y);
    await expect.poll(async () => (await menuItem(app, 'edit.delete'))?.enabled).toBe(true);
    // `Entf` ist ein Menükürzel; im unsichtbaren Fenster kommt es nur über das Menü an.
    await clickMenu(app, 'edit.delete');
    const notes = page.getByTestId('macro-workshop-notes');
    await expect(notes).toContainText('entfällt');
    await shot(page, 'werkstatt-hinweis');
  } finally {
    await closeApp(app);
  }
});

test('Makro mit Bild: anlegen, in der Werkstatt sehen, in ein anderes Projekt einfügen', async () => {
  const userData = temp('bild');
  const first = await start(userData, await writeImageProject(temp('q')));
  let id: string;
  try {
    const { app, page } = first;
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'edit.createMacro');
    const dialog = page.getByTestId('macro-create');
    await dialog.getByTestId('macro-name').fill('Logo');
    await expect(dialog.locator('[data-testid=macro-preview] image')).toHaveCount(1);
    await dialog.getByTestId('dialog-ok').click();
    await expect(dialog).toBeHidden();
    await selectInLibrary(app, page, 'Logo');
    await expect(page.locator('[data-testid=macro-preview] image')).toHaveCount(1);
    await page.getByTestId('macro-edit-drawing').click();
    await ready(page);
    await shot(page, 'werkstatt-bild');
    // Speichern nach einer Änderung behält die Bilddaten.
    await drawLine(page);
    await page.keyboard.press('Control+s');
    await page.getByTestId('macro-save').getByTestId('dialog-ok').click();
    await expect(workshopState(page)).toHaveAttribute('data-dirty', 'false');
    await page.getByTestId('macro-workshop-close').click();
    const listed = await page.evaluate(() => window.ecad.extensions.listMacros(undefined));
    if (!listed.ok) throw new Error('list');
    id = listed.value.macros[0]?.id ?? '';
    expect(readMacroFile(userData, id).content.images).toHaveLength(1);
  } finally {
    await closeApp(first.app);
  }

  const target = await createTargetProject(temp('z'));
  const { app, page } = await start(userData, target);
  try {
    await selectInLibrary(app, page, 'Logo');
    await page.getByTestId('dialog-ok').click();
    await page.getByTestId('dialog-ok').click();
    const box = await page.getByTestId('overlay-canvas').boundingBox();
    if (box === null) throw new Error('canvas');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.press('Escape');
    await clickMenu(app, 'file.save');
    await expect
      .poll(async () =>
        [...(await stateOfFile(target)).pageObjects.values()].some((o) => o.kind === 'image'),
      )
      .toBe(true);
    const hash = readMacroFile(userData, id).content.images?.[0]?.ref.hash ?? '';
    const data = await page.evaluate((h) => window.ecad.images.getImages({ hashes: [h] }), hash);
    expect(data.ok).toBe(true);
  } finally {
    await closeApp(app);
  }
});
