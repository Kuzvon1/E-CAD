/**
 * M15 T9, eigene Symbolbibliotheken: importieren und nach dem Neustart wiederfinden (C4), beschädigte Datei,
 * die fünf Fälle beim Ersetzen, Entfernen ohne Wirkung aufs Projekt, Symbol aus dem Editor in eine Bibliothek.
 * Jeder Lauf hat seinen eigenen Benutzerordner im Temp-Ordner. Mit `ECAD_E2E_SHOTS=<Ordner>` entstehen Fotos.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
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
  type Launched,
} from './helpers';

const Shots = process.env['ECAD_E2E_SHOTS'] ?? '';

async function shot(page: Page, name: string): Promise<void> {
  if (Shots === '') return;
  mkdirSync(Shots, { recursive: true });
  await page.screenshot({ path: join(Shots, `${name}.png`) });
}

const stroke = { width: null, lineType: null };

/** Selbst gezeichnetes Testsymbol: Kasten mit Diagonale und zwei Anschlüssen. */
function boxSymbol(key: string, name: string) {
  return {
    key,
    revision: 1,
    name: { de: name, en: name },
    description: { de: 'Testsymbol', en: 'Test symbol' },
    keywords: [],
    categoryId: 'custom',
    functionKind: 'resistor',
    representation: 'multiLine',
    graphics: [
      {
        kind: 'rectangle',
        origin: { x: -200, y: -400 },
        width: 400,
        height: 800,
        filled: false,
        stroke,
      },
      { kind: 'line', start: { x: -200, y: 400 }, end: { x: 200, y: -400 }, stroke },
    ],
    connections: [
      { id: '1', defaultName: '1', position: { x: 0, y: -400 }, direction: 'up', nameLabel: null },
      { id: '2', defaultName: '2', position: { x: 0, y: 400 }, direction: 'down', nameLabel: null },
    ],
    textSlots: [],
  };
}

function libraryText(version: string, symbolName = 'Prüfkasten', libraryId = 'user.probe'): string {
  return JSON.stringify({
    format: 'ecad-studio.symbol-library',
    formatVersion: 1,
    libraryId,
    version,
    name: { de: 'Probebibliothek', en: 'Probe library' },
    license: 'LicenseRef-User-Defined',
    connectionGrid: 400,
    categories: [
      { id: 'custom', parentId: null, name: { de: 'Eigene', en: 'Own' }, sortOrder: 10 },
    ],
    symbols: [boxSymbol('probe.box', symbolName)],
  });
}

const tempDir = (): string => mkdtempSync(join(tmpdir(), 'ecad-m15-lib-'));

function write(dir: string, name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

/** Papierkorb ersetzen: Testdateien sollen nicht im Papierkorb des Rechners landen. */
async function stubTrash(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    shell.trashItem = async (path: string) => {
      await process.getBuiltinModule('node:fs/promises').rm(path);
    };
  });
}

async function start(userDataDir?: string): Promise<Launched> {
  const launched = await launchApp(userDataDir);
  // Vorher hört noch niemand auf Menübefehle.
  await expect(launched.page.getByTestId('workspace')).toBeVisible();
  await setContentSize(launched.app, 1500, 900);
  await stubTrash(launched.app);
  return launched;
}

async function openManager(app: ElectronApplication, page: Page): Promise<void> {
  await clickMenu(app, 'tools.symbolLibraries');
  await expect(page.getByTestId('library-manager')).toBeVisible();
  await expect(page.getByTestId('library-loading')).toHaveCount(0);
}

async function importViaManager(app: ElectronApplication, page: Page, path: string): Promise<void> {
  await stubOpenPath(app, path);
  await page.getByTestId('library-import').click();
}

async function closeManager(page: Page): Promise<void> {
  await page.getByTestId('library-manager').getByTestId('dialog-cancel').click();
}

const storedFile = (userDataDir: string, id: string): string =>
  join(userDataDir, 'symbol-libraries', `${id}.ecadlib.json`);

const storedVersion = (userDataDir: string, id: string): string =>
  (JSON.parse(readFileSync(storedFile(userDataDir, id), 'utf8')) as { version: string }).version;

test('C4: importieren, beenden, starten; beschädigte Datei verhindert den Start nicht', async () => {
  const dir = tempDir();
  const lib = write(dir, 'probe.ecadlib.json', libraryText('1.0.0'));
  let run = await start();
  const userData = run.userDataDir;
  try {
    // Ohne Projekt: Fenster geht auf, noch nichts Eigenes da.
    await openManager(run.app, run.page);
    await expect(run.page.getByTestId('library-none')).toBeVisible();
    await importViaManager(run.app, run.page, lib);
    await expect(run.page.getByTestId('library-entry')).toHaveCount(1);
    await expect(run.page.getByTestId('library-message')).toContainText('importiert');
    await closeManager(run.page);
  } finally {
    await closeApp(run.app);
  }
  expect(existsSync(storedFile(userData, 'user.probe'))).toBe(true);
  write(join(userData, 'symbol-libraries'), 'kaputt.ecadlib.json', '{ kein JSON');

  run = await start(userData);
  try {
    const { app, page } = run;
    await expect(page.getByTestId('library-notice')).toContainText('1');
    await shot(page, 'start-hinweis');
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-select').selectOption({ label: 'Probebibliothek' });
    await expect(page.getByTestId('library-symbol')).toHaveCount(1);
    await page.getByTestId('library-symbol').dblclick();
    await placeAt(page, [[100, 100]]);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');

    await page.getByTestId('library-notice-show').click();
    await expect(page.getByTestId('library-entry')).toHaveCount(1);
    await expect(page.getByTestId('library-invalid')).toContainText('kaputt.ecadlib.json');
    await expect(page.getByTestId('library-invalid')).toContainText('keine gültige');
    await shot(page, 'verwaltung');
    await closeManager(page);
    // Einmal je Start: der Hinweis kommt nicht wieder.
    await expect(page.getByTestId('library-notice')).toHaveCount(0);
    // Die beschädigte Datei bleibt liegen.
    expect(readdirSync(join(userData, 'symbol-libraries')).sort()).toEqual([
      'kaputt.ecadlib.json',
      'user.probe.ecadlib.json',
    ]);
  } finally {
    await closeApp(run.app);
  }
});

test('Ersetzen: neu, gleich, neuer, älter, gleiche Version mit anderem Inhalt', async () => {
  const dir = tempDir();
  const { app, page, userDataDir } = await start();
  try {
    await openManager(app, page);
    const ask = page.getByTestId('library-replace');
    const text = page.getByTestId('library-replace-text');
    const file = (name: string, version: string, symbol?: string): string =>
      write(dir, `${name}.ecadlib.json`, libraryText(version, symbol));

    // neu: ohne Rückfrage
    await importViaManager(app, page, file('neu', '1.0.1'));
    await expect(page.getByTestId('library-entry')).toContainText('1.0.1');
    await expect(ask).toHaveCount(0);

    // gleich: nur Mitteilung
    await importViaManager(app, page, file('gleich', '1.0.1'));
    await expect(text).toHaveAttribute('data-kind', 'same');
    await expect(ask.getByTestId('dialog-ok')).toHaveCount(0);
    await ask.getByTestId('dialog-cancel').click();

    // neuer: ersetzen
    await importViaManager(app, page, file('neuer', '1.1.0'));
    await expect(text).toHaveAttribute('data-kind', 'newer');
    await expect(ask).toContainText('unverändert');
    await shot(page, 'ersetzen');
    await ask.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('library-entry')).toContainText('1.1.0');
    expect(storedVersion(userDataDir, 'user.probe')).toBe('1.1.0');

    // älter: abgebrochen, nichts geschrieben
    await importViaManager(app, page, file('alt', '1.0.0'));
    await expect(text).toHaveAttribute('data-kind', 'older');
    await ask.getByTestId('dialog-cancel').click();
    await expect(ask).toHaveCount(0);
    expect(storedVersion(userDataDir, 'user.probe')).toBe('1.1.0');

    // gleiche Version, anderer Inhalt: ersetzen
    await importViaManager(app, page, file('anders', '1.1.0', 'Anderer Kasten'));
    await expect(text).toHaveAttribute('data-kind', 'sameVersionDifferent');
    await ask.getByTestId('dialog-ok').click();
    await expect(ask).toHaveCount(0);
    await expect(page.getByTestId('library-message')).toContainText('importiert');
    expect(readFileSync(storedFile(userDataDir, 'user.probe'), 'utf8')).toContain('Anderer Kasten');

    // Mitgelieferte Kennung wird abgelehnt.
    await importViaManager(
      app,
      page,
      write(dir, 'fremd.ecadlib.json', libraryText('9.0.0', 'X', 'ecad.iec60617')),
    );
    await expect(page.getByTestId('library-message')).toContainText('mitgelieferten');
  } finally {
    await closeApp(app);
  }
});

test('Entfernen lässt das Projekt mit benutzten Symbolen unverändert', async () => {
  const dir = tempDir();
  const lib = write(dir, 'probe.ecadlib.json', libraryText('1.0.0'));
  const project = join(dir, 'projekt.ecad');
  const { app, page, userDataDir } = await start();
  try {
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await stubOpenPath(app, lib);
    await clickMenu(app, 'tools.importSymbolLibrary');
    await expect(page.getByTestId('message')).toContainText('Probebibliothek');
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-select').selectOption({ label: 'Probebibliothek' });
    await page.getByTestId('library-symbol').dblclick();
    await placeAt(page, [[100, 100]]);
    await stubSavePath(app, project);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);

    await page.getByTestId('library-manage').click();
    await page.getByTestId('library-remove').click();
    const confirm = page.getByTestId('library-remove-confirm');
    await expect(confirm).toContainText('bleiben im Projekt');
    await shot(page, 'entfernen');
    await confirm.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('library-entry')).toHaveCount(0);
    expect(existsSync(storedFile(userDataDir, 'user.probe'))).toBe(false);
    await closeManager(page);

    await expect(page.getByTestId('library-select')).not.toContainText('Probebibliothek');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await page.getByTestId('library-select').selectOption({ label: 'Im Projekt verwendet' });
    await expect(page.getByTestId('library-symbol')).toHaveCount(1);
  } finally {
    await closeApp(app);
  }
  const state = await stateOfFile(project);
  expect([...state.projectSymbols.values()].map((s) => [s.libraryId, s.definition.key])).toEqual([
    ['user.probe', 'probe.box'],
  ]);
});

async function copyIntoEditor(app: ElectronApplication, page: Page, key: string): Promise<void> {
  await clickMenu(app, 'tools.symbolEditor');
  await page.getByTestId('editor-library-search').fill('Widerstand');
  await page.getByTestId('editor-library-symbol').first().dblclick();
  const input = page.getByTestId('meta-key');
  await input.fill(key);
  await input.press('Enter');
}

test('Symbol-Editor: in neue und vorhandene Bibliothek; gleicher Schlüssel fragt; anderes Projekt', async () => {
  let run = await start();
  const userData = run.userDataDir;
  try {
    const { app, page } = run;
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    const save = page.getByTestId('save-to-library');
    const notice = page.getByTestId('editor-notice');

    // neue Bibliothek
    await copyIntoEditor(app, page, 'own.first');
    await page.getByTestId('editor-save-library').click();
    await page.getByTestId('save-library-name').fill('Meine Teile');
    await shot(page, 'speichern-neu');
    await save.getByTestId('dialog-ok').click();
    await expect(save).toHaveCount(0);
    await expect(notice).toContainText('1.0.0');
    expect(storedVersion(userData, 'user.meine-teile')).toBe('1.0.0');

    // Esc schließt nur das Fenster darüber
    await page.getByTestId('editor-save-library').click();
    await page.keyboard.press('Escape');
    await expect(save).toHaveCount(0);
    await expect(page.getByTestId('symbol-editor')).toBeVisible();

    // gleicher Schlüssel fragt nach
    await page.getByTestId('editor-save-library').click();
    await expect(page.getByTestId('save-library-target')).toHaveValue('user.meine-teile');
    await save.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('save-library-clash')).toContainText('own.first');
    expect(storedVersion(userData, 'user.meine-teile')).toBe('1.0.0');
    await shot(page, 'speichern-nachfrage');
    await save.getByTestId('dialog-ok').click();
    await expect(save).toHaveCount(0);
    expect(storedVersion(userData, 'user.meine-teile')).toBe('1.0.1');

    // vorhandene Bibliothek, zweites Symbol
    const input = page.getByTestId('meta-key');
    await input.fill('own.second');
    await input.press('Enter');
    await page.getByTestId('editor-save-library').click();
    await save.getByTestId('dialog-ok').click();
    await expect(save).toHaveCount(0);
    expect(storedVersion(userData, 'user.meine-teile')).toBe('1.0.2');
    // Gespeichert: Schließen fragt nicht nach, das Projekt blieb unberührt.
    await page.getByTestId('editor-close').click();
    await expect(page.getByTestId('symbol-editor')).toHaveCount(0);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
  } finally {
    await closeApp(run.app);
  }

  run = await start(userData);
  try {
    const { app, page } = run;
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-select').selectOption({ label: 'Meine Teile' });
    await expect(page.getByTestId('library-symbol')).toHaveCount(2);
    await shot(page, 'bibliotheksbrowser');
    await page.getByTestId('library-symbol').first().dblclick();
    await placeAt(page, [[100, 100]]);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
  } finally {
    await closeApp(run.app);
  }
});
