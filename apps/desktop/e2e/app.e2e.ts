import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  clickMenu,
  launchApp,
  menuLabels,
  shownBoxes,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  windowTitle,
} from './helpers';

const FIXTURE_V1 = resolve(process.cwd(), '../../packages/db/test/fixtures/schema-v1.ecad');

test('App startet mit genau einem sichtbaren Fenster und sicherer Renderer-Umgebung', async () => {
  const { app, page } = await launchApp();
  try {
    expect(app.windows()).toHaveLength(1);
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false),
      )
      .toBe(true);
    expect(await windowTitle(app)).toContain('ECAD Studio');

    expect(await page.evaluate(() => typeof (window as unknown as { ecad?: object }).ecad)).toBe(
      'object',
    );
    const leaks = await page.evaluate(() => ({
      require: typeof (globalThis as { require?: unknown }).require,
      process: typeof (globalThis as { process?: unknown }).process,
    }));
    expect(leaks).toEqual({ require: 'undefined', process: 'undefined' });

    // Platzhalter im leeren Arbeitsfenster, Deutsch ist Standard
    await expect(page.getByTestId('placeholder')).toHaveText('Kein Projekt geöffnet');
  } finally {
    await app.close();
  }
});

test('Menü ist deutsch; Sprachwechsel ändert Menü und Oberfläche', async () => {
  const { app, page } = await launchApp();
  try {
    const de = await menuLabels(app);
    expect(de).toEqual(
      expect.arrayContaining(['Datei', 'Neu', 'Öffnen …', 'Speichern', 'Beenden']),
    );

    await clickMenu(app, 'view.language.en');
    await expect(page.getByTestId('placeholder')).toHaveText('No project open');
    const en = await menuLabels(app);
    expect(en).toEqual(expect.arrayContaining(['File', 'New', 'Open …', 'Save', 'Exit']));
  } finally {
    await app.close();
  }
});

test('Sprache bleibt nach Neustart erhalten', async () => {
  const first = await launchApp();
  await clickMenu(first.app, 'view.language.en');
  await expect(first.page.getByTestId('placeholder')).toHaveText('No project open');
  await first.app.close();

  const second = await launchApp(first.userDataDir);
  try {
    await expect(second.page.getByTestId('placeholder')).toHaveText('No project open');
  } finally {
    await second.app.close();
  }
});

test('Neu-Ablauf mit echtem Store: Titel, Dirty-Markierung, Rückfrage', async () => {
  const { app, page } = await launchApp();
  try {
    expect(await shownBoxes(app)).toEqual([]);
    await clickMenu(app, 'file.new');
    await expect(page.getByTestId('placeholder')).toHaveText('Neues Projekt');
    expect(await windowTitle(app)).toBe('Neues Projekt – ECAD Studio');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);

    // Änderung über die validierte IPC-Schnittstelle → Dirty
    const updated = await page.evaluate(() => window.ecad.project.updateInfo({ name: 'Anlage 1' }));
    expect(updated.ok).toBe(true);
    await expect(page.getByTestId('status-dirty')).toBeVisible();
    expect(await windowTitle(app)).toBe('Anlage 1* – ECAD Studio');

    // Rückfrage: Abbrechen (Button 2) behält das Projekt
    await stubMessageBox(app, 2);
    await clickMenu(app, 'file.new');
    await expect.poll(async () => (await shownBoxes(app)).length).toBe(1);
    expect((await shownBoxes(app))[0]).toContain('Anlage 1');
    await expect(page.getByTestId('placeholder')).toHaveText('Anlage 1');

    // Nicht speichern (Button 1) verwirft und legt ein neues Projekt an
    await stubMessageBox(app, 1);
    await clickMenu(app, 'file.new');
    await expect(page.getByTestId('placeholder')).toHaveText('Neues Projekt');
    expect(await windowTitle(app)).toBe('Neues Projekt – ECAD Studio');
  } finally {
    await app.close();
  }
});

test('Neu → Speichern unter → Schließen → Öffnen mit echter .ecad-Datei', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-proj-'));
  const { app, page } = await launchApp();
  try {
    await clickMenu(app, 'file.new');
    await page.evaluate(() => window.ecad.project.updateInfo({ name: 'Schrank A' }));
    await stubSavePath(app, join(dir, 'schrank-a')); // ohne Endung: .ecad wird ergänzt
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('schrank-a.ecad');
    expect(await windowTitle(app)).toBe('schrank-a.ecad – ECAD Studio');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);

    const file = join(dir, 'schrank-a.ecad');
    expect(readdirSync(dir)).toEqual(['schrank-a.ecad']);
    const bytes = readFileSync(file);
    expect(bytes.subarray(0, 16).toString('latin1')).toBe('SQLite format 3\0');
    expect(bytes.readUInt32BE(68)).toBe(0x45434144); // application_id

    await clickMenu(app, 'file.close');
    await expect(page.getByTestId('placeholder')).toHaveText('Kein Projekt geöffnet');

    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('placeholder')).toHaveText('Schrank A');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect(await windowTitle(app)).toBe('schrank-a.ecad – ECAD Studio');
  } finally {
    await app.close();
  }
});

test('Dirty-Rückfrage vor Öffnen mit echtem Store (Speichern schreibt die Datei)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-proj-'));
  const other = join(dir, 'andere.ecad');
  copyFileSync(FIXTURE_V1, other);
  const { app, page } = await launchApp();
  try {
    await clickMenu(app, 'file.new');
    await page.evaluate(() => window.ecad.project.updateInfo({ name: 'Ungesichert' }));
    await stubOpenPath(app, other);

    // Abbrechen: Projekt bleibt, Datei wird nicht geöffnet
    await stubMessageBox(app, 2);
    await clickMenu(app, 'file.open');
    await expect.poll(async () => (await shownBoxes(app)).length).toBe(1);
    await expect(page.getByTestId('placeholder')).toHaveText('Ungesichert');

    // Speichern (Button 0): Speichern-unter-Dialog, danach wird geöffnet
    const target = join(dir, 'gesichert.ecad');
    await stubSavePath(app, target);
    await stubMessageBox(app, 0);
    await clickMenu(app, 'file.open');
    await expect.poll(() => existsSync(target)).toBe(true);
    await expect(page.getByTestId('status-file')).toContainText('andere.ecad');
    await expect(page.getByTestId('placeholder')).not.toHaveText('Ungesichert');
  } finally {
    await app.close();
  }
});

test('Öffnen einer Nicht-.ecad-Datei zeigt den übersetzten Fehlerdialog', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-proj-'));
  const bogus = join(dir, 'kein-projekt.ecad');
  writeFileSync(bogus, 'das ist keine SQLite-Datei, nur Text', 'utf8');
  const { app, page } = await launchApp();
  try {
    await stubMessageBox(app, 0);
    await stubOpenPath(app, bogus);
    await clickMenu(app, 'file.open');
    await expect.poll(async () => (await shownBoxes(app)).length).toBe(1);
    expect((await shownBoxes(app))[0]).toContain('Die Datei ist kein ECAD-Studio-Projekt.');
    await expect(page.getByTestId('placeholder')).toHaveText('Kein Projekt geöffnet');
    // Datei bleibt unverändert
    expect(readFileSync(bogus, 'utf8')).toBe('das ist keine SQLite-Datei, nur Text');
  } finally {
    await app.close();
  }
});

test('Öffnen der Fixture schema-v1.ecad (Kopie) funktioniert', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-proj-'));
  const copy = join(dir, 'schema-v1.ecad');
  copyFileSync(FIXTURE_V1, copy);
  const original = readFileSync(copy);
  const { app, page } = await launchApp();
  try {
    await stubOpenPath(app, copy);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('schema-v1.ecad');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect(await shownBoxes(app)).toEqual([]);
    const state = await page.evaluate(() => window.ecad.project.getState());
    expect(state.ok).toBe(true);
    if (state.ok) expect(state.value.status).toBe('open');
    // Öffnen verändert die Datei nicht
    expect(readFileSync(copy).equals(original)).toBe(true);
  } finally {
    await app.close();
  }
});

test('Beenden mit ungespeicherten Änderungen: Abbrechen, Verwerfen, Speichern', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-proj-'));
  const { app, page } = await launchApp();
  await clickMenu(app, 'file.new');
  await page.evaluate(() => window.ecad.project.updateInfo({ name: 'Beenden-Test' }));

  // Abbrechen: App läuft weiter, Projekt bleibt dirty
  await stubMessageBox(app, 2);
  await clickMenu(app, 'file.quit');
  await expect.poll(async () => (await shownBoxes(app)).length).toBe(1);
  expect((await shownBoxes(app))[0]).toContain('Beenden-Test');
  await expect(page.getByTestId('status-dirty')).toBeVisible();
  expect(app.windows()).toHaveLength(1);

  // Speichern (Button 0) → Datei wird geschrieben, App beendet sich
  const target = join(dir, 'beenden.ecad');
  await stubSavePath(app, target);
  await stubMessageBox(app, 0);
  const closed = app.waitForEvent('close');
  await clickMenu(app, 'file.quit');
  await closed;
  expect(existsSync(target)).toBe(true);

  // Verwerfen (Button 1) beendet ohne Datei
  const second = await launchApp();
  await clickMenu(second.app, 'file.new');
  await second.page.evaluate(() => window.ecad.project.updateInfo({ name: 'Verwerfen' }));
  await stubMessageBox(second.app, 1);
  const closed2 = second.app.waitForEvent('close');
  await clickMenu(second.app, 'file.quit');
  await closed2;
});

test('Arbeitskopien werden nach Schließen entfernt, verwaiste beim Start protokolliert, nur alte (>14 Tage) entfernt', async () => {
  const first = await launchApp();
  const working = join(first.userDataDir, 'working');
  try {
    await clickMenu(first.app, 'file.new');
    await expect.poll(() => existsSync(working) && readdirSync(working).length > 0).toBe(true);
    await clickMenu(first.app, 'file.close');
    await expect(first.page.getByTestId('placeholder')).toHaveText('Kein Projekt geöffnet');
    await expect.poll(() => readdirSync(working).length).toBe(0);
  } finally {
    await first.app.close();
  }
  const youngId = '11111111-1111-4111-8111-111111111111';
  const oldId = '22222222-2222-4222-8222-222222222222';
  const oldTime = new Date(Date.now() - 15 * 86_400_000);
  // Sitzung "jung": alte Hauptdatei, aber junges WAL -> bleibt komplett erhalten.
  writeFileSync(join(working, `${youngId}.sqlite`), 'x');
  writeFileSync(join(working, `${youngId}.sqlite-wal`), 'x');
  utimesSync(join(working, `${youngId}.sqlite`), oldTime, oldTime);
  // Sitzung "alt": alle Dateien älter als 14 Tage -> wird komplett entfernt.
  for (const suffix of ['.sqlite', '.sqlite-wal']) {
    const file = join(working, `${oldId}${suffix}`);
    writeFileSync(file, 'x');
    utimesSync(file, oldTime, oldTime);
  }
  // Beide Kopien sind laut Begleitdatei sauber: Ungespeicherte Stände bietet das Programm erst zur
  // Wiederherstellung an und räumt sie nicht nach dieser Frist weg (ADR 0073, e2e/m12-recovery).
  for (const id of [youngId, oldId]) {
    const file = join(working, `${id}.session.json`);
    writeFileSync(
      file,
      JSON.stringify({
        formatVersion: 1,
        sessionId: id,
        filePath: null,
        knownStat: null,
        dirty: false,
        pendingBackup: null,
      }),
    );
    utimesSync(file, oldTime, oldTime);
  }
  const second = await launchApp(first.userDataDir);
  try {
    await expect(second.page.getByTestId('placeholder')).toHaveText('Kein Projekt geöffnet');
    // Aufgeräumt wird nach dem Angebot, also nach dem Laden der Oberfläche.
    await expect
      .poll(() => readdirSync(working).sort())
      .toEqual([`${youngId}.session.json`, `${youngId}.sqlite`, `${youngId}.sqlite-wal`]);
  } finally {
    await second.app.close();
  }
  const logDir = join(first.userDataDir, 'logs');
  const log = readdirSync(logDir)
    .map((f) => readFileSync(join(logDir, f), 'utf8'))
    .join('\n');
  expect(log).toContain('orphaned working copies found');
});

test('Ungültige IPC-Payloads liefern VALIDATION_FAILED', async () => {
  const { app, page } = await launchApp();
  try {
    const result = await page.evaluate(() => window.ecad.project.updateInfo({ bogus: 1 } as never));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('VALIDATION_FAILED');
  } finally {
    await app.close();
  }
});

test('Logdatei wird als JSON Lines geschrieben', async () => {
  const { app, page, userDataDir } = await launchApp();
  try {
    await page.evaluate(() => {
      window.ecad.log.write('info', 'e2e hello', { a: 1 });
    });
  } finally {
    await app.close();
  }
  const dir = join(userDataDir, 'logs');
  const files = readdirSync(dir).filter((f) => f.endsWith('.log'));
  expect(files.length).toBeGreaterThan(0);
  const lines = readFileSync(join(dir, files[0] ?? ''), 'utf8')
    .trim()
    .split('\n');
  const records = lines.map((l) => JSON.parse(l) as { scope: string; message: string });
  expect(records.some((r) => r.scope === 'renderer' && r.message === 'e2e hello')).toBe(true);
});
