import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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

test('Neu-Ablauf mit Fake-Store: Titel, Dirty-Markierung, Rückfrage', async () => {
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

test('Speichern unter und Öffnen mit Fake-Store', async () => {
  const { app, page } = await launchApp();
  try {
    await clickMenu(app, 'file.new');
    await page.evaluate(() => window.ecad.project.updateInfo({ name: 'Schrank A' }));
    await stubSavePath(app, 'C:\\fake\\schrank-a');
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('schrank-a.ecad');
    expect(await windowTitle(app)).toBe('schrank-a.ecad – ECAD Studio');

    await clickMenu(app, 'file.close');
    await expect(page.getByTestId('placeholder')).toHaveText('Kein Projekt geöffnet');

    await stubOpenPath(app, 'C:\\fake\\schrank-a.ecad');
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('placeholder')).toHaveText('Schrank A');
  } finally {
    await app.close();
  }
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
