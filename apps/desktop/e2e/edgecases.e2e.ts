import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { _electron as electron } from '@playwright/test';
import {
  clickMenu,
  launchApp,
  prepareSettings,
  menuLabels,
  shownBoxes,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  windowTitle,
} from './helpers';

test('Umlaute, Leerzeichen und Emoji in Projektname und Pfad: Neu → Speichern unter → Öffnen', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'ecad-e2e-')), 'Mein Projekt ÄÖÜ ß 🔧');
  mkdirSync(dir);
  const file = join(dir, 'Schrank Größe №1.ecad');
  const name = 'Übergröße ⚡ „Anlage“ 日本';
  const { app, page } = await launchApp();
  try {
    await clickMenu(app, 'file.new');
    const upd = await page.evaluate((n) => window.ecad.project.updateInfo({ name: n }), name);
    expect(upd.ok).toBe(true);
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('Schrank Größe №1.ecad');
    expect(await windowTitle(app)).toBe('Schrank Größe №1.ecad – ECAD Studio');
    await clickMenu(app, 'file.close');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('placeholder')).toHaveText(name);
    expect(readdirSync(dir)).toEqual(['Schrank Größe №1.ecad']);
  } finally {
    await app.close();
  }
});

test('Mehrfaches Speichern und Speichern unter auf die geöffnete Datei', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-'));
  const file = join(dir, 'x.ecad');
  const { app, page } = await launchApp();
  try {
    await clickMenu(app, 'file.new');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('x.ecad');
    for (let i = 0; i < 5; i++) {
      const r = await page.evaluate(
        (n) => window.ecad.project.updateInfo({ name: n }),
        `Stand ${i}`,
      );
      expect(r.ok).toBe(true);
      await expect(page.getByTestId('status-dirty')).toBeVisible();
      await clickMenu(app, 'file.save');
      await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    }
    await page.evaluate(() => window.ecad.project.updateInfo({ name: 'Final' }));
    await clickMenu(app, 'file.saveAs'); // Dialog liefert denselben Pfad
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect(await shownBoxes(app)).toEqual([]);
    expect(readdirSync(dir)).toEqual(['x.ecad']);
    await clickMenu(app, 'file.close');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('placeholder')).toHaveText('Final');
  } finally {
    await app.close();
  }
});

test('Beschreibung an der Limitgrenze (4000 ok, 4001 → VALIDATION_FAILED), Name 200/201', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-'));
  const file = join(dir, 'limit.ecad');
  const { app, page } = await launchApp();
  try {
    await clickMenu(app, 'file.new');
    const ok = await page.evaluate(() =>
      window.ecad.project.updateInfo({ description: 'ä'.repeat(4000), name: 'n'.repeat(200) }),
    );
    expect(ok.ok).toBe(true);
    const tooLong = await page.evaluate(() =>
      window.ecad.project.updateInfo({ description: 'ä'.repeat(4001) }),
    );
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.error.code).toBe('VALIDATION_FAILED');
    const badName = await page.evaluate(() =>
      window.ecad.project.updateInfo({ name: 'n'.repeat(201) }),
    );
    expect(badName.ok).toBe(false);
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('limit.ecad');
    expect(statSync(file).size).toBeGreaterThan(4000);
  } finally {
    await app.close();
  }
});

test('Sprachwechsel mit offenem Projekt: Menü und Oberfläche, Projekt und Dirty bleiben', async () => {
  const { app, page } = await launchApp();
  try {
    await clickMenu(app, 'file.new');
    await page.evaluate(() => window.ecad.project.updateInfo({ name: 'Sprache' }));
    await expect(page.getByTestId('status-dirty')).toBeVisible();
    await clickMenu(app, 'view.language.en');
    expect(await menuLabels(app)).toContain('File');
    await expect(page.getByTestId('placeholder')).toHaveText('Sprache');
    await expect(page.getByTestId('status-dirty')).toBeVisible();
    expect(await windowTitle(app)).toBe('Sprache* – ECAD Studio');
    // Dialoge folgen der Sprache
    await stubMessageBox(app, 2);
    await clickMenu(app, 'file.new');
    await expect.poll(async () => (await shownBoxes(app)).length).toBe(1);
    expect((await shownBoxes(app))[0]).toMatch(/save|unsaved/i);
    await clickMenu(app, 'view.language.de');
    expect(await menuLabels(app)).toContain('Datei');
    await stubMessageBox(app, 1); // Verwerfen, damit app.close() nicht an der Rückfrage hängt
  } finally {
    await app.close();
  }
});

test('Datei während der Sitzung gelöscht: Speichern bleibt kontrolliert (keine Abstürze)', async () => {
  const { rmSync, existsSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-'));
  const file = join(dir, 'weg.ecad');
  const { app, page } = await launchApp();
  try {
    await clickMenu(app, 'file.new');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('weg.ecad');
    rmSync(file);
    await page.evaluate(() => window.ecad.project.updateInfo({ name: 'Nach Löschen' }));
    await stubMessageBox(app, 0);
    await clickMenu(app, 'file.save');
    await expect.poll(() => existsSync(file) || false, { timeout: 5000 }).toBe(true);
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    expect(readFileSync(file).subarray(0, 15).toString('latin1')).toBe('SQLite format 3');
    expect(app.windows()).toHaveLength(1);
  } finally {
    await app.close();
  }
});

test('Messung: Zeit von Prozessstart bis Fenster sichtbar und Renderer bereit', async () => {
  const times: number[] = [];
  for (let i = 0; i < 3; i++) {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-e2e-'));
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
    delete env['ELECTRON_RUN_AS_NODE'];
    prepareSettings(dir);
    env['ECAD_USER_DATA_DIR'] = dir;
    env['ECAD_E2E_WINDOW'] ??= 'background';
    const t0 = Date.now();
    const app = await electron.launch({ args: [process.cwd()], env });
    try {
      const page = await app.firstWindow();
      await page.getByTestId('placeholder').waitFor();
      await expect
        .poll(() =>
          app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible()),
        )
        .toBe(true);
      times.push(Date.now() - t0);
    } finally {
      await app.close();
    }
  }
  // eslint-disable-next-line no-console
  console.log(`PERF Start bis Fenster sichtbar + Platzhalter: ${times.join(' ms, ')} ms`);
  expect(Math.min(...times)).toBeLessThan(10_000);
});

test('Logdatei: "app starting" wird pro Start genau einmal protokolliert', async () => {
  const { app, userDataDir } = await launchApp();
  await app.close();
  const dir = join(userDataDir, 'logs');
  const files = readdirSync(dir).filter((f) => f.endsWith('.log'));
  const all = files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  const count = all.split('\n').filter((l) => l.includes('"message":"app starting"')).length;
  expect({ files: files.length, count }).toEqual({ files: 1, count: 1 });
});
