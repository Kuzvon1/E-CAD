import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { DocumentState, Macro } from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  shownBoxes,
  stateOfFile,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createSourceProject } from './m11-macros.fixture';

/**
 * M11 E2E G3 und G4 (docs/plans/M11.md, T10): Beispiel-Plugin installieren, ausführen, ein Undo, Neustart,
 * entfernen; Skripte mit und ohne Schreibrecht, Endlosschleife abbrechen, freigegebene Revision.
 */

const root = join(process.cwd(), '..', '..');
const shots = join(root, 'tmp', 'm11-t10');
const example = join(root, 'examples', 'plugins', 'funktionstexte', 'plugin.json');

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(shots, `${name}.png`) });
}

async function openProject(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await waitForRender(page);
}

async function save(app: ElectronApplication, page: Page, file: string): Promise<DocumentState> {
  await clickMenu(app, 'file.save');
  await expect(page.locator('footer')).toContainText('Gespeichert');
  return stateOfFile(file);
}

/** `Kennzeichen=Funktionstext` aller Betriebsmittel. */
const texts = (state: DocumentState): string[] =>
  [...state.devices.values()].map((d) => `${d.productCode}=${d.description}`).sort();

const undoLabel = async (app: ElectronApplication): Promise<string> =>
  (await menuItem(app, 'edit.undo'))?.label ?? '';

test('M11 G3: Beispiel-Plugin installieren, ausführen, rückgängig, Neustart, entfernen', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m11g3-'));
  const file = await createSourceProject(dir);
  const csv = join(dir, 'liste.csv');
  const before = texts(await stateOfFile(file));

  const first = await launchApp();
  try {
    const { app, page } = first;
    await setContentSize(app, 1400, 950);
    await openProject(app, page, file);
    await clickMenu(app, 'tools.managePlugins');
    const window = page.getByTestId('plugins-window');
    await expect(window).toContainText('Noch kein Plugin installiert.');

    // Zustimmung: Vorgabe „Abbrechen“ installiert nichts
    await stubOpenPath(app, example);
    await stubMessageBox(app, 0);
    await window.getByTestId('plugin-install').click();
    await expect.poll(async () => (await shownBoxes(app)).length).toBe(1);
    await expect(window.getByTestId('plugin-item')).toHaveCount(0);
    await stubMessageBox(app, 1);
    await window.getByTestId('plugin-install').click();
    const item = window.getByTestId('plugin-item');
    await expect(item).toContainText('Funktionstexte (Beispiel)');
    await expect(item.getByTestId('plugin-rights')).toContainText(
      'das Projekt lesen, das Projekt ändern',
    );
    await shot(page, 'g3-erweiterungen');

    // Tabelle mit Sprung
    await item.locator('[data-command=list]').click();
    await expect(window).toHaveCount(0);
    const table = page.getByTestId('plugin-table');
    await expect(table).toContainText('Funktionstexte (Beispiel)');
    const rows = table.getByTestId('plugin-table-row');
    await expect(rows.filter({ hasText: '-Q1' })).toHaveCount(1);
    await expect(rows.filter({ hasText: '-M1' })).toHaveCount(0);
    await rows.filter({ hasText: '-K1' }).click();
    await expect(page.getByTestId('property-title')).toBeVisible();
    await expect(page.getByTestId('prop-device.designation')).toHaveValue('-K1');
    await shot(page, 'g3-tabelle-sprung');
    await stubSavePath(app, csv);
    await table.getByTestId('plugin-table-csv').click();
    await expect.poll(() => statSync(csv, { throwIfNoEntry: false })?.size ?? 0).toBeGreaterThan(0);
    expect(readFileSync(csv, 'utf8')).toContain("'-K1");

    // Formular und Eintragen: ein Schritt für „Rückgängig“
    await clickMenu(app, 'tools.managePlugins');
    await window.locator('[data-command=fill]').click();
    const form = page.getByTestId('plugin-form');
    await expect(form).toContainText('Erweiterung „Funktionstexte (Beispiel)“');
    await form.getByTestId('plugin-field-pattern').fill('Gerät {bmk}');
    await form.getByTestId('plugin-field-motorsOnly').uncheck();
    await shot(page, 'g3-formular');
    await form.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('plugin-output')).toContainText('Eingetragen:');
    await expect
      .poll(() => undoLabel(app))
      .toBe('Rückgängig: Funktionstexte (Beispiel): Funktionstexte eintragen');
    await shot(page, 'g3-ausgabe');
    const after = texts(await save(app, page, file));
    expect(after).toContain('Q1=Gerät -Q1');
    expect(after).toContain('K1=Gerät -K1');
    await clickMenu(app, 'edit.undo');
    await expect.poll(async () => texts(await save(app, page, file))).toEqual(before);
  } finally {
    await closeApp(first.app);
  }

  // Neustart: noch da, ausschalten, entfernen
  const second = await launchApp(first.userDataDir);
  try {
    const { app, page } = second;
    await setContentSize(app, 1400, 950);
    await openProject(app, page, file);
    await clickMenu(app, 'tools.managePlugins');
    const window = page.getByTestId('plugins-window');
    const item = window.getByTestId('plugin-item');
    await expect(item).toContainText('Funktionstexte (Beispiel)');
    await item.getByTestId('plugin-enable').click();
    await expect(item).toContainText('ausgeschaltet');
    await expect(item.locator('[data-command=list]')).toBeDisabled();
    await item.getByTestId('plugin-enable').click();
    await expect(item.locator('[data-command=list]')).toBeEnabled();
    await item.getByTestId('plugin-remove').click();
    await item.getByTestId('plugin-remove').click();
    await expect(window.getByTestId('plugin-item')).toHaveCount(0);
  } finally {
    await closeApp(second.app);
  }
});

test('M11 G4: Skripte mit Beispielen, Rechten, Abbruch und freigegebener Revision', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m11g4-'));
  const file = await createSourceProject(dir, { funktion: '' });
  const macro = (
    JSON.parse(
      readFileSync(
        join(root, 'packages/core/test/fixtures/m11/macros/motorabgang.ecadmacro.json'),
        'utf8',
      ),
    ) as { macro: Macro }
  ).macro;
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1400, 950);
    await openProject(app, page, file);
    const scripts = page.getByTestId('scripts-window');
    const openScripts = async (): Promise<void> => {
      await clickMenu(app, 'tools.manageScripts');
      await expect(scripts).toBeVisible();
    };
    const output = scripts.getByTestId('script-output');

    // Beispiel laden und ohne Schreibrecht ausführen: verständliche Meldung mit Zeile
    await openScripts();
    await scripts.getByTestId('script-example').selectOption('motorTexts');
    await expect(scripts.getByTestId('script-hint')).toContainText('Darf das Projekt ändern');
    await expect(scripts.getByTestId('script-write')).not.toBeChecked();
    await scripts.getByTestId('script-run').click();
    await expect(output).toContainText('Dafür fehlt das Recht');
    await expect(output).toContainText(/\(Zeile \d+\)/);
    await shot(page, 'g4-recht-fehlt');
    expect(texts(await stateOfFile(file))).toContain('M1=');

    // mit Recht ändert es
    await scripts.getByTestId('script-write').check();
    await scripts.getByTestId('script-run').click();
    await expect(output).toContainText('Geänderte Motoren: 1');
    await expect
      .poll(() => undoLabel(app))
      .toBe('Rückgängig: Motoren beschriften: Motortexte eintragen');
    await scripts.getByTestId('dialog-cancel').click();
    // Einmal speichern; die Anzeige „Gespeichert“ kann noch vom vorigen Stand sein, deshalb zählt die Datei.
    await save(app, page, file);
    await expect.poll(async () => texts(await stateOfFile(file))).toContain('M1=Antrieb -M1');
    await clickMenu(app, 'edit.undo');
    await expect.poll(async () => texts(await save(app, page, file))).toContain('M1=');

    // Tippfehler: Meldung mit Zeile
    await openScripts();
    await scripts.getByTestId('script-new').click();
    await scripts.getByTestId('script-name').fill('Tippfehler');
    await scripts.getByTestId('script-code').fill('ecad.log("a");\necad.log("b";');
    await scripts.getByTestId('script-run').click();
    await expect(output).toContainText('Tippfehler im Skript');
    await expect(output).toContainText('(Zeile 2)');

    // Ein Skript, das mit Fenstern festhält, lässt sich aus dem Fenster heraus beenden
    await scripts.getByTestId('script-new').click();
    await scripts.getByTestId('script-name').fill('Fensterflut');
    await scripts
      .getByTestId('script-code')
      .fill("for (;;) await ecad.ui.showMessage('noch eins');");
    await scripts.getByTestId('script-run').click();
    const message = page.getByTestId('plugin-message');
    await expect(message).toContainText('Skript „Fensterflut“');
    await message.getByTestId('dialog-cancel').click();
    await message.getByTestId('plugin-prompt-stop').click();
    await expect(message).toHaveCount(0);
    await expect(output).toContainText('abgebrochen');

    // Endlosschleife: nebenher weiterzeichnen, dann abbrechen
    await scripts.getByTestId('script-new').click();
    await scripts.getByTestId('script-name').fill('Schleife');
    await scripts.getByTestId('script-code').fill('ecad.log("los");\nfor (;;) {}');
    await scripts.getByTestId('script-run').click();
    await expect(output).toContainText('los');
    await expect(scripts.getByTestId('script-stop')).toBeVisible();
    await scripts.getByTestId('dialog-cancel').click();
    const panel = page.getByTestId('plugin-panel');
    await expect(panel.getByTestId('plugin-running')).toContainText('Schleife');
    const objects = await page.getByTestId('status-objects').innerText();
    await page.getByTestId('tool-line').click();
    for (const [x, y] of [
      [300, 60],
      [350, 60],
    ] as const) {
      const p = await pagePoint(page, x, y);
      await page.mouse.click(p.x, p.y);
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-objects')).not.toHaveText(objects);
    await shot(page, 'g4-schleife-laeuft');
    await panel.getByTestId('plugin-stop').click();
    await expect(panel.getByTestId('plugin-running')).toHaveCount(0);
    await expect(panel.getByTestId('plugin-output')).toContainText('Schleife: abgebrochen.');

    // Beispiel „Motorabgänge aus einer Liste“
    const saved = await page.evaluate((m) => window.ecad.extensions.saveMacro({ macro: m }), macro);
    expect(saved.ok).toBe(true);
    await openScripts();
    await scripts.getByTestId('script-example').selectOption('motorFeeders');
    await scripts.getByTestId('script-write').check();
    await shot(page, 'g4-skripte');
    await scripts.getByTestId('script-run').click();
    const form = page.getByTestId('plugin-form');
    await expect(form.getByTestId('plugin-field-liste')).toHaveValue('0,75 kW; 2,2 kW');
    await shot(page, 'g4-formular-motorabgaenge');
    await form.getByTestId('dialog-ok').click();
    await expect(output).toContainText('Eingefügte Abgänge: 2');
    await scripts.getByTestId('dialog-cancel').click();
    const state = await save(app, page, file);
    expect([...state.devices.values()].filter((d) => /^M\d+$/.test(d.productCode))).toHaveLength(3);
    expect(state.pages.size).toBe(3);
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-page').last().dblclick();
    await waitForRender(page);
    await shot(page, 'g4-eingefuegte-abgaenge');
    await clickMenu(app, 'edit.undo');
    await expect.poll(async () => (await save(app, page, file)).pages.size).toBe(1);

    // freigegebene Revision: abgelehnt, ohne Rückfrage
    await clickMenu(app, 'tools.manageRevisions');
    const revisions = page.getByTestId('revision-window');
    await revisions.getByTestId('revision-new').click();
    const start = page.getByTestId('revision-start');
    await start.getByTestId('revision-author').fill('Probe');
    await start.getByTestId('revision-description').fill('Erstausgabe');
    await start.getByTestId('revision-description').press('Enter');
    await revisions.getByTestId('revision-release').click();
    const release = page.getByTestId('release-dialog');
    await expect(release.getByTestId('revision-page').first()).toBeVisible();
    await release.getByTestId('sign-name').fill('Probe');
    await release.getByTestId('sign-name').press('Enter');
    await expect(release).toBeHidden();
    await page.keyboard.press('Escape');
    await openScripts();
    await scripts.getByTestId('script-example').selectOption('motorTexts');
    await scripts.getByTestId('script-write').check();
    await scripts.getByTestId('script-run').click();
    await expect(output.last()).toContainText('freigegeben');
    await expect(page.getByTestId('revision-prompt')).toHaveCount(0);
    await shot(page, 'g4-revision-gesperrt');
    await scripts.getByTestId('dialog-cancel').click();
    expect(texts(await save(app, page, file))).toContain('M1=');
  } finally {
    await closeApp(app);
  }
});

test('Review M11 W6 und W7: offener Dialog heißt „beschäftigt“, Skripttext geht nie verloren', async () => {
  test.setTimeout(150_000);
  const file = await createSourceProject(mkdtempSync(join(tmpdir(), 'ecad-m11w-')));
  const first = await launchApp();
  const draft = '// eine Stunde Arbeit';
  try {
    const { app, page } = first;
    await setContentSize(app, 1400, 950);
    await openProject(app, page, file);
    const scripts = page.getByTestId('scripts-window');
    const openScripts = async (): Promise<void> => {
      await clickMenu(app, 'tools.manageScripts');
      await expect(scripts).toBeVisible();
    };

    // W6: Das Skript ändert, während die Seiteneigenschaften offen sind
    await openScripts();
    await scripts.getByTestId('script-name').fill('Später');
    await scripts.getByTestId('script-code').fill(
      `const p = (await ecad.document.query('page')).records[0];
await new Promise((r) => setTimeout(r, 2500));
try {
  await ecad.document.edit('Titel', [{ type: 'updatePage', id: p.id, title: 'VOM SKRIPT' }]);
  ecad.log('geändert');
} catch (e) {
  ecad.log('abgelehnt ' + e.name);
}`,
    );
    await scripts.getByTestId('script-write').check();
    await scripts.getByTestId('script-run').click();
    await scripts.getByTestId('dialog-cancel').click();
    await page.getByTestId('nav-page').first().click();
    await page.getByTestId('nav-edit').click();
    await expect(page.getByTestId('page-dialog')).toBeVisible();
    await expect(page.getByTestId('plugin-output')).toContainText('abgelehnt Busy');
    await page.getByTestId('page-dialog').getByTestId('dialog-ok').click();
    const state = await save(app, page, file);
    expect([...state.pages.values()].map((p) => p.title)).toEqual(['Motorabgang']);

    // W7: Eine Tabelle schließt das Fenster, während weitergeschrieben wurde
    await openScripts();
    await scripts.getByTestId('script-new').click();
    await scripts.getByTestId('script-name').fill('Tabelle');
    await scripts.getByTestId('script-code').fill(
      `await new Promise((r) => setTimeout(r, 2000));
await ecad.ui.showTable({ title: 't', columns: ['a'], rows: [] });`,
    );
    await scripts.getByTestId('script-run').click();
    await scripts.getByTestId('script-code').fill(draft);
    await expect(scripts).toHaveCount(0);
    await openScripts();
    await expect(scripts.getByTestId('script-code')).toHaveValue(draft);

    // Wechsel zu einem anderen Skript und zurück, dann „Schließen“
    await scripts.getByTestId('script-item').filter({ hasText: 'Später' }).click();
    await expect(scripts.getByTestId('script-code')).toHaveValue(/VOM SKRIPT/);
    await scripts.getByTestId('script-item').filter({ hasText: 'Tabelle' }).click();
    await expect(scripts.getByTestId('script-code')).toHaveValue(draft);
    await scripts.getByTestId('script-new').click();
    await scripts.getByTestId('script-code').fill('// noch nie gespeichert');
    await scripts.getByTestId('dialog-cancel').click();
    await expect(scripts).toHaveCount(0);
  } finally {
    await closeApp(first.app);
  }

  // Auch nach einem Neustart ist nichts weg
  const second = await launchApp(first.userDataDir);
  try {
    const { app, page } = second;
    await openProject(app, page, file);
    await clickMenu(app, 'tools.manageScripts');
    const scripts = page.getByTestId('scripts-window');
    await expect(scripts.getByTestId('script-code')).toHaveValue('// noch nie gespeichert');
    await scripts.getByTestId('script-item').filter({ hasText: 'Tabelle' }).click();
    await expect(scripts.getByTestId('script-code')).toHaveValue(draft);
    await shot(page, 'w7-nicht-gespeichert');
  } finally {
    await closeApp(second.app);
  }
});
