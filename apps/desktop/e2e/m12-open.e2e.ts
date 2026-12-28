/**
 * M12 T4: Öffnen aus der Aufrufzeile und über eine zweite Instanz (der Weg eines Doppelklicks; die Zuordnung in der
 * Registry legt erst der Installer an).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  shownBoxes,
  stubMessageBox,
  stubSavePath,
  windowTitle,
} from './helpers';

/** Umgebung und Aufruf wie in `launchApp`, hier mit zusätzlichen Angaben. */
function environment(userDataDir: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env['ELECTRON_RUN_AS_NODE'];
  delete env['ELECTRON_RENDERER_URL'];
  env['ECAD_USER_DATA_DIR'] = userDataDir;
  env['ECAD_E2E_WINDOW'] ??= 'background';
  return env;
}
const packaged = process.env['ECAD_E2E_EXE'] ?? '';
const appArgs = packaged === '' ? [process.cwd()] : [];

/** Zweite Instanz mit diesen Angaben; endet von selbst. */
function secondInstance(
  exe: string,
  userDataDir: string,
  args: string[],
  cwd: string,
): Promise<number> {
  return new Promise((done, reject) => {
    const child = spawn(exe, [...appArgs, ...args], {
      cwd: packaged === '' ? process.cwd() : cwd,
      env: environment(userDataDir),
      stdio: 'ignore',
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('second instance did not quit'));
    }, 20_000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      done(code ?? -1);
    });
  });
}

test('zweite Instanz öffnet im ersten Fenster; anderes bleibt ohne Wirkung', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ecad-e2e-open-'));
  const fileA = join(root, 'Erste.ecad');
  const fileB = join(root, 'Zweite Anlage.ecad');
  writeFileSync(join(root, 'notiz.txt'), 'x');
  const { app, page, userDataDir } = await launchApp();
  try {
    const exe = await app.evaluate(() => process.execPath);
    await stubSavePath(app, fileB);
    await page.evaluate(async () => {
      await window.ecad.project.newProject({ name: 'Zweite' });
      await window.ecad.project.save();
    });
    await stubSavePath(app, fileA);
    await page.evaluate(async () => {
      await window.ecad.project.newProject({ name: 'Erste' });
      await window.ecad.project.save();
    });
    const title = await windowTitle(app);
    expect(title).toContain('Erste');
    await stubMessageBox(app, 2);

    for (const args of [
      [join(root, 'notiz.txt')],
      [join(root, 'fehlt.ecad')],
      ['--irgendein-schalter', `--datei=${fileB}`],
    ]) {
      expect(await secondInstance(exe, userDataDir, args, root)).toBe(0);
    }
    await page.waitForTimeout(1_000);
    expect(await windowTitle(app)).toBe(title);
    expect(await shownBoxes(app)).toEqual([]);

    await secondInstance(exe, userDataDir, [fileB], root);
    await expect.poll(() => windowTitle(app)).toContain('Zweite');
    expect(await shownBoxes(app)).toEqual([]);
    await expect(page.getByTestId('status-dirty')).toBeHidden();

    // Mit ungespeicherten Änderungen erst die Rückfrage; „Abbrechen“ behält den Stand.
    await page.evaluate(() => window.ecad.project.updateInfo({ name: 'Geändert' }));
    await secondInstance(exe, userDataDir, [fileA], root);
    await expect.poll(async () => (await shownBoxes(app)).length).toBe(1);
    expect((await shownBoxes(app))[0]).toContain('Geändert');
    expect(await windowTitle(app)).toContain('Zweite');
    await expect(page.getByTestId('status-dirty')).toBeVisible();

    await stubMessageBox(app, 1);
    await secondInstance(exe, userDataDir, [fileA], root);
    await expect.poll(() => windowTitle(app)).toContain('Erste');
  } finally {
    await closeApp(app);
  }
});

test('Aufrufzeile beim Start öffnet die Projektdatei', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ecad-e2e-argv-'));
  const file = join(root, 'Start.ecad');
  const first = await launchApp();
  await stubSavePath(first.app, file);
  await first.page.evaluate(async () => {
    await window.ecad.project.newProject({ name: 'Vom Doppelklick' });
    await window.ecad.project.save();
  });
  await closeApp(first.app);

  const app = await electron.launch({
    ...(packaged === '' ? {} : { executablePath: resolve(packaged) }),
    args: [...appArgs, '--unbekannt', file],
    env: environment(first.userDataDir),
  });
  try {
    await app.firstWindow();
    await expect.poll(() => windowTitle(app)).toContain('Start.ecad');
  } finally {
    await closeApp(app);
  }
});

test('Menü Hilfe und Zoom der Oberfläche', async () => {
  const launched = await launchApp();
  const { app, page, userDataDir } = launched;
  const zoom = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.zoomFactor);
  try {
    const opened = app.waitForEvent('window');
    await clickMenu(app, 'help.licenses');
    const licenses = await opened;
    await expect(licenses.locator('pre')).toContainText('Apache License');
    await expect(licenses.locator('pre')).toContainText('react');
    const closed = licenses.waitForEvent('close');
    await licenses.getByRole('button', { name: 'Schließen' }).click();
    await closed;

    // Die Handbuchseite öffnet in einem eigenen Fenster; ihr Inhalt wird in m12-manual geprüft.
    const manualOpened = app.waitForEvent('window');
    await page.evaluate(() => window.ecad.help.openManual({ topic: null }));
    const manual = await manualOpened;
    await expect(manual.getByRole('heading', { level: 1 })).toBeVisible();
    await manual.close();
    await stubMessageBox(app, 0);
    await clickMenu(app, 'help.about');
    await expect.poll(async () => (await shownBoxes(app)).length).toBe(1);
    expect((await shownBoxes(app))[0]).toContain('ECAD Studio 0.');

    await clickMenu(app, 'view.uiZoomIn');
    await expect.poll(zoom).toBeCloseTo(1.1);
  } finally {
    await closeApp(app);
  }
  const again = await launchApp(userDataDir);
  try {
    await expect
      .poll(() =>
        again.app.evaluate(
          ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.zoomFactor,
        ),
      )
      .toBeCloseTo(1.1);
    await clickMenu(again.app, 'view.uiZoomReset');
  } finally {
    await closeApp(again.app);
  }
});
