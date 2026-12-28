/**
 * M12 T10: Wechselwirkungen zwischen den Aufgaben, die kein einzelnes Paket prüft: Wiederherstellung mit
 * Doppelklick und freigegebener Revision, Zwischenbild nach Makro und Undo während der Geste, Export direkt nach
 * Änderungen, Handbuchfenster beim Beenden, Diagnosepaket nach Fehlern.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import {
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  startPlacing,
  stubMessageBox,
  stubSavePath,
  stubOpenPath,
  waitForRender,
  windowTitle,
} from './helpers';

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

async function kill(app: ElectronApplication): Promise<void> {
  const child = app.process();
  const gone = new Promise((done) => child.once('exit', done));
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
  else child.kill('SIGKILL');
  await gone;
}

/** Start wie ein Doppelklick auf `file`; hält an, bis die nativen Dialoge ersetzt sind. */
async function doubleClickStart(userDataDir: string, file: string) {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env['ELECTRON_RUN_AS_NODE'];
  delete env['ELECTRON_RENDERER_URL'];
  env['ECAD_USER_DATA_DIR'] = userDataDir;
  env['ECAD_E2E_WINDOW'] ??= 'background';
  env['ECAD_E2E_STARTUP_GATE'] = '1';
  const exe = process.env['ECAD_E2E_EXE'] ?? '';
  const app = await electron.launch({
    ...(exe === ''
      ? { args: [process.cwd(), file] }
      : { executablePath: resolve(exe), args: [file] }),
    env,
  });
  return { app, page: await app.firstWindow() };
}

/** Antworten je Nachrichtenfenster der Reihe nach; die letzte gilt weiter. Merkt sich die Texte. */
async function answer(app: ElectronApplication, ...responses: number[]): Promise<void> {
  await app.evaluate(({ dialog }, list) => {
    const g = globalThis as unknown as { asked: { message: string; buttons: string[] }[] };
    g.asked = [];
    dialog.showMessageBox = (...args: unknown[]) => {
      const options = args.at(-1) as { message: string; buttons?: string[] };
      g.asked.push({ message: options.message, buttons: options.buttons ?? [] });
      const response = list[Math.min(g.asked.length, list.length) - 1] ?? 0;
      return Promise.resolve({ response, checkboxChecked: false });
    };
  }, responses);
}

const asked = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      (globalThis as unknown as { asked?: { message: string; buttons: string[] }[] }).asked ?? [],
  );

test('Wiederherstellung, Doppelklick und freigegebene Revision', async () => {
  test.setTimeout(180_000);
  const root = mkdtempSync(join(tmpdir(), 'ecad-m12x-rec-'));
  const file = join(root, 'Anlage.ecad');
  const other = join(root, 'Andere.ecad');
  const first = await launchApp();
  const { userDataDir } = first;
  let saved: string[] = [];
  {
    const { app, page } = first;
    await stubSavePath(app, other);
    await page.evaluate(async () => {
      await window.ecad.project.newProject({ name: 'Andere' });
      await window.ecad.project.save();
    });
    await stubSavePath(app, file);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('Anlage.ecad');
    // Revision A beginnen und freigeben.
    await clickMenu(app, 'tools.manageRevisions');
    const revisions = page.getByTestId('revision-window');
    await revisions.getByTestId('revision-new').click();
    const start = page.getByTestId('revision-start');
    await start.getByTestId('revision-author').fill('QA');
    await start.getByTestId('revision-description').fill('Erstausgabe');
    await start.getByTestId('revision-description').press('Enter');
    await page.getByTestId('revision-release').click();
    const release = page.getByTestId('release-dialog');
    await expect(release.getByTestId('revision-page').first()).toBeVisible();
    await release.getByTestId('sign-name').press('Enter');
    await expect(revisions.getByTestId('revision-row')).toHaveAttribute('data-status', 'released');
    await page.keyboard.press('Escape');
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
    saved = [sha(file), sha(other)];
    // Änderung nach der Freigabe: Revision B, nicht gespeichert.
    await startPlacing(page, 'Schützspule');
    const point = await pagePoint(page, 100, 100);
    await page.mouse.move(point.x, point.y);
    await page.mouse.click(point.x, point.y);
    const prompt = page.getByTestId('revision-prompt');
    await prompt.getByTestId('revision-description').fill('Spule ergänzt');
    await prompt.getByTestId('revision-description').press('Enter');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await expect(page.getByTestId('status-revision')).toHaveText('Revision B: in Arbeit');
    await page.waitForTimeout(1_000);
    await kill(app);
  }

  // Neustart mit Doppelklick auf eine andere Datei: erst Wiederherstellen (0), dann Rückfrage wegen der
  // ungespeicherten Änderungen, dort „Abbrechen“ (2).
  const again = await doubleClickStart(userDataDir, other);
  try {
    await answer(again.app, 0, 2);
    await again.app.evaluate(() => {
      (globalThis as unknown as { ecadStartupContinue: () => void }).ecadStartupContinue();
    });
    await expect.poll(async () => (await asked(again.app)).length, { timeout: 30_000 }).toBe(2);
    const [recover, unsaved] = await asked(again.app);
    expect(recover?.buttons).toEqual(['Wiederherstellen', 'Später', 'Verwerfen']);
    expect(unsaved?.buttons.join()).toContain('Abbrechen');
    await expect(again.page.getByTestId('status-file')).toContainText('Anlage.ecad');
    await expect(again.page.getByTestId('status-dirty')).toBeVisible();
    await expect(again.page.getByTestId('status-revision')).toHaveText('Revision B: in Arbeit');
    await waitForRender(again.page);
    await expect(again.page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    expect([sha(file), sha(other)], 'nichts von selbst gespeichert').toEqual(saved);
    // Der Stand der Freigabe A ist noch vergleichbar.
    await clickMenu(again.app, 'tools.manageRevisions');
    const revisions = again.page.getByTestId('revision-window');
    await revisions.getByTestId('compare-from').selectOption({ label: 'Revision A' });
    await revisions.getByTestId('compare-run').click();
    await expect(revisions.getByTestId('compare-change').first()).toBeVisible();
    await expect(revisions.getByTestId('revision-states-missing')).toBeHidden();
  } finally {
    await closeApp(again.app);
  }
});

test('Zwischenbild: Undo und Redo eines Makros während des Verschiebens', async () => {
  test.setTimeout(180_000);
  const { app, page, userDataDir } = await launchApp();
  void userDataDir;
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    for (const [name, x, y] of [
      ['Sicherung, 1-polig', 60, 60],
      ['Schützspule', 60, 120],
      ['Drucktaster, Öffner', 100, 60],
    ] as const) {
      await startPlacing(page, name);
      const point = await pagePoint(page, x, y);
      await page.mouse.move(point.x, point.y);
      await page.mouse.click(point.x, point.y);
      await page.keyboard.press('Escape');
    }
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 3');
    await clickMenu(app, 'edit.selectAll');
    await clickMenu(app, 'edit.createMacro');
    const create = page.getByTestId('macro-create');
    await create.getByTestId('macro-name').fill('Zwischenbild');
    await create.getByTestId('dialog-ok').click();
    await expect(create).toBeHidden();
    await clickMenu(app, 'insert.macro');
    const library = page.getByTestId('macro-library');
    await library.locator('[data-testid=macro-item][data-name="Zwischenbild"]').click();
    await expect(library.getByTestId('macro-preview')).toBeVisible();
    await library.getByTestId('dialog-ok').click(); // „Weiter“
    await expect(library.getByTestId('macro-plan')).toBeVisible();
    await library.getByTestId('dialog-ok').click(); // „Platzieren“
    await expect(library).toBeHidden();
    await expect(page.getByTestId('status-macro')).toBeVisible();
    const target = await pagePoint(page, 220, 60);
    await page.mouse.move(target.x, target.y);
    await page.mouse.click(target.x, target.y);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 6');

    const image = () =>
      page.evaluate(() => {
        const scene = document.querySelector<HTMLCanvasElement>('[data-testid=scene-canvas]');
        return scene?.toDataURL() ?? '';
      });
    const settle = async () => {
      await page.waitForTimeout(700);
      await waitForRender(page);
    };
    const rebuild = async () => {
      await setContentSize(app, 1500, 940);
      await settle();
      await setContentSize(app, 1600, 1000);
      await settle();
    };
    const pointer = (type: string, x: number, button: number, buttons: number) =>
      page.evaluate(
        (e) => {
          const overlay = document.querySelector<HTMLCanvasElement>('[data-testid=overlay-canvas]');
          if (!overlay) throw new Error('overlay-canvas fehlt');
          const r = overlay.getBoundingClientRect();
          overlay.dispatchEvent(
            new PointerEvent(e.type, {
              bubbles: true,
              pointerId: 7,
              clientX: r.left + r.width / 2 + e.x,
              clientY: r.top + r.height / 2,
              button: e.button,
              buttons: e.buttons,
            }),
          );
        },
        { type, x, button, buttons },
      );
    for (const [command, count] of [
      ['edit.undo', 'Objekte: 3'],
      ['edit.redo', 'Objekte: 6'],
    ] as const) {
      await settle();
      const before = await image();
      await pointer('pointerdown', 0, 1, 4);
      await pointer('pointermove', 40, -1, 4);
      await clickMenu(app, command);
      await expect(page.getByTestId('status-objects')).toHaveText(count);
      await pointer('pointermove', 80, -1, 4);
      await pointer('pointerup', 80, 1, 0);
      await settle();
      const after = await image();
      expect(after, command).not.toBe(before);
      await rebuild();
      expect(await image(), `${command}: Bild gleich dem Neuaufbau`).toBe(after);
    }
  } finally {
    await closeApp(app);
  }
});

test('Berichte: Export unmittelbar nach Änderungen enthält den neuen Stand', async () => {
  test.setTimeout(180_000);
  const root = mkdtempSync(join(tmpdir(), 'ecad-m12x-rep-'));
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await startPlacing(page, 'Schützspule');
    await clickPage(page, 100, 100);
    await page.keyboard.press('Escape');
    await clickMenu(app, 'reports.createDefaults');
    await page.getByTestId('tool-select').click();
    await clickPage(page, 100, 100);
    const designation = page.getByTestId('prop-device.designation');
    await expect(designation).toHaveValue('-K1');
    await clickMenu(app, 'reports.show');
    const window = page.getByTestId('report-window');
    await window.getByTestId('report-kind').selectOption('deviceList');
    await expect(window.getByTestId('report-page-title')).toHaveAttribute(
      'data-page-count',
      /[1-9]/,
    );
    await window.getByTestId('report-close').click();
    for (const [index, name] of ['-K7', '-K8', '-K9'].entries()) {
      await designation.fill(name);
      await designation.press('Enter');
      await expect(designation).toHaveValue(name);
      const csv = join(root, `liste-${String(index)}.csv`);
      await stubSavePath(app, csv);
      await clickMenu(app, 'reports.show');
      await window.getByTestId('report-kind').selectOption('deviceList');
      await window.getByTestId('report-export-csv').click();
      await expect.poll(() => existsSync(csv) && readFileSync(csv, 'utf8')).toContain(name);
      await window.getByTestId('report-close').click();
    }
    // Gleich nach Undo: die Liste zeigt wieder den vorigen Namen.
    await clickMenu(app, 'edit.undo');
    const csv = join(root, 'liste-undo.csv');
    await stubSavePath(app, csv);
    await clickMenu(app, 'reports.show');
    await window.getByTestId('report-kind').selectOption('deviceList');
    await window.getByTestId('report-export-csv').click();
    await expect.poll(() => existsSync(csv) && readFileSync(csv, 'utf8')).toContain('-K8');
    expect(readFileSync(csv, 'utf8')).not.toContain('-K9');
  } finally {
    await closeApp(app);
  }
});

test('Handbuchfenster offen: Hauptfenster schließen beendet das Programm', async () => {
  const { app, page } = await launchApp();
  const opened = app.waitForEvent('window');
  await clickMenu(app, 'help.manual');
  const manual = await opened;
  await manual.waitForLoadState('domcontentloaded');
  await page.evaluate(() => window.ecad.project.newProject({ name: 'Offen' }));
  await page.evaluate(() => window.ecad.project.updateInfo({ name: 'Geändert' }));
  // „Abbrechen“: beide Fenster bleiben.
  await answer(app, 2);
  const closeMain = () =>
    app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().includes('index.html'))
        ?.close();
    });
  await closeMain();
  await expect.poll(async () => (await asked(app)).length).toBe(1);
  expect(app.windows()).toHaveLength(2);
  // „Verwerfen“: genau eine Rückfrage, dann endet der Prozess samt Handbuchfenster.
  await answer(app, 1);
  const child = app.process();
  await closeMain();
  await expect.poll(() => child.exitCode, { timeout: 20_000 }).toBe(0);
});

test('Diagnosepaket nach Fehlern: Einträge da, keine Namen und Pfade', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ecad-m12x-Kiwipfad-'));
  const broken = join(root, 'Papayadatei.ecad');
  writeFileSync(broken, 'keine Datenbank');
  const target = join(root, 'diagnose.json');
  const { app, page } = await launchApp();
  try {
    await stubOpenPath(app, broken);
    await stubMessageBox(app, 0);
    const failed = await page.evaluate(() => window.ecad.project.open().then((r) => r.ok));
    expect(failed).toBe(false);
    await stubSavePath(app, target);
    const opened = app.waitForEvent('window');
    await clickMenu(app, 'help.diagnostics');
    const preview = await opened;
    await preview.getByRole('button', { name: 'Speichern …' }).click();
    await expect.poll(() => existsSync(target)).toBe(true);
    const text = readFileSync(target, 'utf8').toLowerCase();
    for (const secret of ['kiwipfad', 'papaya']) expect(text).not.toContain(secret);
    expect(text).toContain('project action failed');
    expect(await windowTitle(app)).not.toContain('Papaya');
  } finally {
    await closeApp(app);
  }
});
