import { copyFileSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  pagePoint,
  placeAt,
  setContentSize,
  startPlacing,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

async function newProject(): Promise<Awaited<ReturnType<typeof launchApp>>> {
  const launched = await launchApp();
  await setContentSize(launched.app, 1600, 1000);
  await clickMenu(launched.app, 'file.new');
  await waitForRender(launched.page);
  return launched;
}

/** Ein Klick beim Platzieren, ohne abschließendes Esc (das würde einen sich öffnenden Dialog schließen). */
async function clickPlace(page: Page, x: number, y: number): Promise<void> {
  const p = await pagePoint(page, x, y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
}

interface LibraryJson extends Record<string, unknown> {
  symbols: Record<string, unknown>[];
  categories: Record<string, unknown>[];
}

/**
 * Baut aus der mitgelieferten Bibliothek (Manifest + Schützspule) eine gültige Bibliotheksdatei als Vorlage
 * für Mutationen. Der Export im Programm liefert nur Projektsymbole, daher wird die Datei hier zusammengesetzt.
 */
function exportBaseLibrary(dir: string): LibraryJson {
  const libDir = resolve(process.cwd(), '../../packages/symbols/library');
  const manifest = JSON.parse(readFileSync(join(libDir, 'manifest.json'), 'utf8')) as object;
  const symbol = JSON.parse(
    readFileSync(join(libDir, 'coils', 'coil.contactor.symbol.json'), 'utf8'),
  ) as Record<string, unknown>;
  const lib = {
    format: 'ecad-studio.symbol-library',
    formatVersion: 1,
    ...manifest,
    libraryId: 'user.basis',
    symbols: [symbol],
  } as unknown as LibraryJson;
  writeFileSync(join(dir, 'basis.ecadlib.json'), JSON.stringify(lib));
  return lib;
}

/** Wählt das Objekt an Seitenposition (mm) mit dem Auswahlwerkzeug. */
async function selectAt(page: Page, x: number, y: number): Promise<void> {
  await page.getByTestId('tool-select').click();
  const p = await pagePoint(page, x, y);
  await page.mouse.click(p.x, p.y);
}

test('BMK-Dialog bei ausgeschaltetem Auto-BMK: Eingabe setzt das Kennzeichen, Abbruch lässt es leer', async () => {
  const { app, page } = await newProject();
  try {
    await clickMenu(app, 'file.projectProperties');
    const auto = page.getByTestId('project-designation-autoAssignOnPlace');
    await expect(auto).toBeChecked();
    await auto.uncheck();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('dialog-ok')).toHaveCount(0);

    // 1. Platzieren: Dialog erscheint, Eingabe -K7
    await startPlacing(page, 'Schützspule');
    await clickPlace(page, 100, 100);
    await expect(page.getByTestId('designation-dialog')).toBeVisible();
    await page.getByTestId('designation-input').fill('-K7');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('designation-dialog')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await selectAt(page, 100, 100);
    await expect(page.getByTestId('prop-device.designation')).toHaveValue('-K7');

    // 2. Platzieren: Abbruch, Kennzeichen bleibt leer, Symbol bleibt platziert
    await startPlacing(page, 'Schützspule');
    await clickPlace(page, 200, 100);
    await expect(page.getByTestId('designation-dialog')).toBeVisible();
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByTestId('designation-dialog')).toHaveCount(0);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 2');
    await page.keyboard.press('Escape');
    await selectAt(page, 200, 100);
    await expect(page.getByTestId('prop-device.designation')).toHaveValue(/^(-\?)?$/);

    // 3. Doppeltes Kennzeichen im Dialog: Rückfrage „zuordnen“ statt stillem Duplikat
    await startPlacing(page, 'Schützspule');
    await clickPlace(page, 300, 100);
    await page.getByTestId('designation-input').fill('-K7');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('assign-dialog')).toBeVisible();
    await page.getByTestId('dialog-cancel').click();
    await page.getByTestId('tab-devices').click();
    const labels = await page
      .getByTestId('device-row')
      .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-device-label')));
    expect(labels.filter((l) => l === '-K7')).toHaveLength(1);
  } finally {
    await closeApp(app);
  }
});

test('Drag und Drop aus der Bibliothek auf die Zeichenfläche platziert mit Auto-BMK', async () => {
  const { app, page } = await newProject();
  try {
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-search').fill('Schützspule');
    const source = page.getByTestId('library-symbol').first();
    await expect(source).toBeVisible();
    const target = await pagePoint(page, 150, 120);
    const canvas = await page.getByTestId('overlay-canvas').boundingBox();
    if (!canvas) throw new Error('Zeichenfläche nicht sichtbar');
    await page.dragAndDrop(
      '[data-testid=library-symbol] >> nth=0',
      '[data-testid=overlay-canvas]',
      {
        targetPosition: {
          x: target.x - canvas.x,
          y: target.y - canvas.y,
        },
      },
    );
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await selectAt(page, 150, 120);
    await expect(page.getByTestId('prop-device.designation')).toHaveValue('-K1');
    // zweiter Drop: nächstes Kennzeichen, Platzieren-Werkzeug ist danach beendet
    const canvasBox = await page.getByTestId('overlay-canvas').boundingBox();
    const second = await pagePoint(page, 250, 120);
    await page.dragAndDrop(
      '[data-testid=library-symbol] >> nth=0',
      '[data-testid=overlay-canvas]',
      {
        targetPosition: { x: second.x - (canvasBox?.x ?? 0), y: second.y - (canvasBox?.y ?? 0) },
      },
    );
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 2');
    await page.getByTestId('tab-devices').click();
    await expect(page.getByTestId('device-row')).toHaveCount(2);
    await expect(page.getByTestId('device-row').nth(1)).toHaveAttribute('data-device-label', '-K2');
  } finally {
    await closeApp(app);
  }
});

test('Duplizieren per Menü vergibt neue Kennzeichen; Undo nimmt es in einem Schritt zurück', async () => {
  const { app, page } = await newProject();
  try {
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[100, 100]]);
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'edit.duplicate');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 2');
    await page.getByTestId('tab-devices').click();
    await expect(page.getByTestId('device-row')).toHaveCount(2);
    await expect(page.getByTestId('device-row').nth(1)).toHaveAttribute('data-device-label', '-K2');
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await expect(page.getByTestId('device-row')).toHaveCount(1);
    await clickMenu(app, 'edit.redo');
    await expect(page.getByTestId('device-row')).toHaveCount(2);
  } finally {
    await closeApp(app);
  }
});

test('Neu kennzeichnen ordnet die Kennzeichen nach Position (y, dann x)', async () => {
  const { app, page } = await newProject();
  try {
    // Reihenfolge der Vergabe: rechts (K1), links (K2), unten (K3)
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [
      [250, 100],
      [100, 100],
      [100, 200],
    ]);
    await selectAt(page, 100, 100);
    await expect(page.getByTestId('prop-device.designation')).toHaveValue('-K2');
    await clickMenu(app, 'edit.selectAll');
    // Auswahl ist asynchron: erst neu kennzeichnen, wenn alle drei ausgewählt sind
    await expect(page.getByTestId('status-selection')).toContainText('3');
    await clickMenu(app, 'edit.renumberDevices');
    await page.keyboard.press('Escape');
    for (const [x, y, label] of [
      [100, 100, '-K1'],
      [250, 100, '-K2'],
      [100, 200, '-K3'],
    ] as const) {
      await selectAt(page, x, y);
      await expect(page.getByTestId('prop-device.designation')).toHaveValue(label);
    }
    await clickMenu(app, 'edit.undo');
    await selectAt(page, 100, 100);
    await expect(page.getByTestId('prop-device.designation')).toHaveValue('-K2');
  } finally {
    await closeApp(app);
  }
});

test('Leuchtdrucktaster: Taster und Leuchtmelder an einem Betriebsmittel, speichern und öffnen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-lp-'));
  const file = join(dir, 'lp.ecad');
  const { app, page } = await newProject();
  try {
    await startPlacing(page, 'Drucktaster, Schließer');
    await placeAt(page, [[100, 100]]);
    await selectAt(page, 100, 100);
    const designation = page.getByTestId('prop-device.designation');
    await expect(designation).toHaveValue(/^-S\d+$/);
    const taster = await designation.inputValue();

    await startPlacing(page, 'Leuchtmelder');
    await placeAt(page, [[200, 100]]);
    await selectAt(page, 200, 100);
    await expect(designation).toHaveValue(/^-H\d+$/);
    await designation.fill(taster);
    await designation.press('Enter');
    await page.getByTestId('assign-dialog').getByTestId('dialog-ok').click();

    await page.getByTestId('tab-devices').click();
    await expect(page.getByTestId('device-row')).toHaveCount(1);
    await expect(page.getByTestId('device-row')).toHaveAttribute('data-representations', '2');
    await expect(page.getByTestId('device-row')).toHaveAttribute('data-device-label', taster);

    // Rolle: genau ein Hauptsymbol, das zweite ist Nebensymbol
    await selectAt(page, 200, 100);
    await expect(page.getByTestId('prop-symbol.role')).toHaveValue('secondary');
    await selectAt(page, 100, 100);
    await expect(page.getByTestId('prop-symbol.role')).toHaveValue('main');

    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('lp.ecad');
    await clickMenu(app, 'file.close');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await page.getByTestId('tab-devices').click();
    await expect(page.getByTestId('device-row')).toHaveAttribute('data-representations', '2');
    await expect(page.getByTestId('device-row')).toHaveAttribute('data-device-label', taster);
    await waitForRender(page);
    await selectAt(page, 200, 100);
    await expect(page.getByTestId('prop-symbol.role')).toHaveValue('secondary');
  } finally {
    await closeApp(app);
  }
});

test('Migration v1 -> aktuell über die App: Layer, Backup, Bearbeiten, Wiederöffnen ohne Migration', async () => {
  const fixture = resolve(process.cwd(), '../../packages/db/test/fixtures/schema-v1.ecad');
  const dir = mkdtempSync(join(tmpdir(), 'ecad-v1-'));
  const copy = join(dir, 'schema-v1.ecad');
  copyFileSync(fixture, copy);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, copy);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('schema-v1.ecad');
    await expect(page.getByTestId('status-migration')).toBeVisible();
    for (const key of ['symbols', 'deviceTexts', 'connectionNames']) {
      await expect(page.getByTestId(`layer-row-${key}`)).toBeVisible();
    }
    // Die M0-Datei enthält noch keine Seite: eine anlegen, dann ein Symbol platzieren
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-new-page').click();
    await expect(page.getByTestId('nav-page')).toHaveCount(1);
    await waitForRender(page);

    // Symbol platzieren und speichern: Backup, aktuelle Schemaversion (M3: 4)
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[100, 100]]);
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect(readdirSync(dir).some((n) => n.includes('backup'))).toBe(true);
    await clickMenu(app, 'file.close');

    const db = new DatabaseSync(copy, { readOnly: true });
    const version = db.prepare('PRAGMA user_version').get() as { user_version: number };
    db.close();
    const { CURRENT_SCHEMA_VERSION } = await import('@ecad/db');
    expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(4);
    expect(version.user_version).toBe(CURRENT_SCHEMA_VERSION);

    await stubOpenPath(app, copy);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('schema-v1.ecad');
    await expect(page.getByTestId('status-migration')).toHaveCount(0);
    await expect(page.getByTestId('nav-page')).toHaveCount(1);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await page.getByTestId('tab-devices').click();
    await expect(page.getByTestId('device-row')).toHaveAttribute('data-device-label', '-K1');
  } finally {
    await closeApp(app);
  }
});

test('Import manipulierter und übergroßer Bibliotheksdateien: Meldung, Katalog unverändert', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-badlib-'));
  const { app, page } = await newProject();
  try {
    // Ein Objekt im Projekt, um am Ende zu prüfen, dass die App weiterlebt
    await startPlacing(page, 'Schützspule');
    await placeAt(page, [[60, 60]]);
    const base = exportBaseLibrary(dir);
    const clone = (): LibraryJson => JSON.parse(JSON.stringify(base)) as LibraryJson;
    const first = base.symbols[0] as { key: string; connections: { position: { x: number } }[] };

    const cases: Record<string, string> = {};
    cases['kein-json'] = '{ das ist kein json';
    cases['leer'] = '';
    cases['array'] = '[]';
    cases['falsche-version'] = JSON.stringify({ ...clone(), formatVersion: 999 });
    cases['builtin-id'] = JSON.stringify({ ...clone(), libraryId: 'ecad.iec60617' });
    const dup = clone();
    dup['libraryId'] = 'qa.dup';
    dup.symbols = [...dup.symbols, dup.symbols[0] ?? {}];
    cases['doppelter-schluessel'] = JSON.stringify(dup);
    const off = clone();
    off['libraryId'] = 'qa.off';
    const sym = JSON.parse(JSON.stringify(first)) as typeof first;
    const c0 = sym.connections[0];
    if (c0 === undefined) throw new Error('Symbol ohne Anschluss');
    c0.position.x = 137;
    off.symbols = [sym];
    cases['raster'] = JSON.stringify(off);
    const huge = clone();
    huge['libraryId'] = 'qa.huge';
    huge.symbols = Array.from({ length: 30_000 }, (_, i) => ({ ...first, key: `x.${i}` }));
    cases['zu-viele-symbole'] = JSON.stringify(huge);

    await page.getByTestId('tab-library').click();
    const select = page.getByTestId('library-select');
    const before = await select.locator('option').count();

    const files: [string, string][] = Object.entries(cases).map(([name, text]) => {
      const path = join(dir, `${name}.ecadlib.json`);
      writeFileSync(path, text);
      return [name, path];
    });
    // Größer als die erlaubten 16 MiB: wird vor dem Lesen abgelehnt
    const big = join(dir, 'gross.ecadlib.json');
    writeFileSync(big, Buffer.alloc(16 * 1024 * 1024 + 1024, 0x20));
    files.push(['gross', big]);

    for (const [name, path] of files) {
      await stubOpenPath(app, path);
      await clickMenu(app, 'tools.importSymbolLibrary');
      await expect(page.getByTestId('message'), name).toBeVisible();
      await expect(page.getByTestId('message'), name).toContainText(/\S/);
      await expect(select.locator('option'), name).toHaveCount(before);
      // Meldung wegklicken, damit die nächste frisch erscheint
      await page.getByTestId('message').click();
    }
    // Die App lebt weiter
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
  } finally {
    await closeApp(app);
  }
});

test('Symbole aus Bibliothek aktualisieren: neuere Revision wird ins Projekt übernommen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-upd-'));
  const { app, page } = await newProject();
  try {
    const base = exportBaseLibrary(dir);
    const makeLib = (revision: number, suffix: string): LibraryJson => {
      const lib = JSON.parse(JSON.stringify(base)) as LibraryJson;
      lib['libraryId'] = 'qa.update';
      lib['version'] = `1.0.${revision}`;
      lib['name'] = { de: 'QA-Bibliothek', en: 'QA library' };
      lib.symbols = lib.symbols.slice(0, 1).map((sym) => ({
        ...sym,
        revision,
        name: { de: `QA Spule ${suffix}`, en: `QA coil ${suffix}` },
      }));
      return lib;
    };
    const v1 = join(dir, 'v1.ecadlib.json');
    const v2 = join(dir, 'v2.ecadlib.json');
    writeFileSync(v1, JSON.stringify(makeLib(1, 'v1')));
    writeFileSync(v2, JSON.stringify(makeLib(2, 'v2')));
    const file = join(dir, 'upd.ecad');

    // Neues, leeres Projekt: Symbol aus der importierten Bibliothek v1 platzieren
    await stubMessageBox(app, 1);
    await clickMenu(app, 'file.close');
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await stubOpenPath(app, v1);
    await clickMenu(app, 'tools.importSymbolLibrary');
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-select').selectOption({ label: 'QA-Bibliothek' });
    await page.getByTestId('library-symbol').first().dblclick();
    await placeAt(page, [[100, 100]]);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');

    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);

    // Ohne neuere Revision: nichts ändert sich
    await clickMenu(app, 'tools.updateSymbolsFromLibrary');
    await expect(page.getByTestId('message')).toBeVisible();
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);

    // Neue Revision importieren (gleiche Bibliotheks-ID ersetzt die alte) und aktualisieren
    await stubOpenPath(app, v2);
    await clickMenu(app, 'tools.importSymbolLibrary');
    // M15: Eine neuere Fassung ersetzt die gespeicherte erst nach Rückfrage (ADR 0097).
    await page.getByTestId('library-replace').getByTestId('dialog-ok').click();
    // Der Import ist asynchron: erst der Hinweis „neuere Revision verfügbar“ zeigt, dass er durch ist
    await page.getByTestId('library-select').selectOption({ label: 'Im Projekt verwendet' });
    await expect(page.getByTestId('library-newer')).toHaveCount(1);
    await clickMenu(app, 'tools.updateSymbolsFromLibrary');
    await expect(page.getByTestId('status-dirty')).toBeVisible();
    await expect(page.getByTestId('library-newer')).toHaveCount(0);
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect(readProjectSymbolRevision(file)).toEqual({ revision: 2, nameDe: 'QA Spule v2' });

    // Undo macht die Aktualisierung rückgängig
    await clickMenu(app, 'edit.undo');
    // Undo ist asynchron: erst der wieder erscheinende Hinweis zeigt, dass der alte Stand zurück ist
    await expect(page.getByTestId('library-newer')).toHaveCount(1);
    // Vor dem Speichern muss „geändert“ angekommen sein, sonst liest der Test die Datei vor dem Schreiben.
    await expect(page.getByTestId('status-dirty')).toBeVisible();
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect(readProjectSymbolRevision(file).revision).toBe(1);
  } finally {
    await closeApp(app);
  }
});

function readProjectSymbolRevision(file: string): { revision: number; nameDe: string } {
  const db = new DatabaseSync(file, { readOnly: true });
  const rows = db
    .prepare("SELECT definition FROM project_symbol WHERE library_id = 'qa.update'")
    .all() as { definition: string }[];
  db.close();
  expect(rows).toHaveLength(1);
  const definition = JSON.parse(rows[0]?.definition ?? '{}') as {
    revision: number;
    name: { de: string };
  };
  return { revision: definition.revision, nameDe: definition.name.de };
}
