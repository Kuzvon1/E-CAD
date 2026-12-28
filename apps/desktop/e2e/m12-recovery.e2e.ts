/**
 * M12 T4: Wiederherstellung nach hartem Abbruch (ADR 0073), Absturz des Fensters, Diagnosepaket und
 * Absturzabbilder ohne Netz (ADR 0074). Native Dialoge sind ersetzt; `ECAD_E2E_STARTUP_GATE` hält den Start an,
 * bis der Ersatz steht.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  stubMessageBox,
  stubSavePath,
  type Launched,
} from './helpers';

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

async function gatedLaunch(userDataDir: string): Promise<Launched> {
  process.env['ECAD_E2E_STARTUP_GATE'] = '1';
  try {
    return await launchApp(userDataDir);
  } finally {
    delete process.env['ECAD_E2E_STARTUP_GATE'];
  }
}

interface Box {
  readonly buttons: readonly string[];
  readonly message: string;
  readonly defaultId?: number;
  readonly cancelId?: number;
}

/** Antwortet auf jedes Nachrichtenfenster mit `answer` (`'escape'` = dessen Abbruchwahl) und merkt es sich. */
async function answerBoxes(app: ElectronApplication, answer: number | 'escape'): Promise<void> {
  await app.evaluate(({ dialog }, choice) => {
    const g = globalThis as unknown as { boxes: unknown[] };
    g.boxes = [];
    dialog.showMessageBox = (...args: unknown[]) => {
      const options = args.at(-1) as { cancelId?: number };
      g.boxes.push(options);
      const response = choice === 'escape' ? (options.cancelId ?? 0) : choice;
      return Promise.resolve({ response, checkboxChecked: false });
    };
  }, answer);
}

const boxes = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { boxes?: unknown[] }).boxes ?? []) as Promise<
    Box[]
  >;

const resume = (app: ElectronApplication) =>
  app.evaluate(() => {
    (globalThis as unknown as { ecadStartupContinue: () => void }).ecadStartupContinue();
  });

const projectState = (page: Page) =>
  page.evaluate(async () => {
    const result = await window.ecad.project.getState();
    return result.ok ? result.value : null;
  });

/** Gespeichertes Projekt, danach eine nicht gespeicherte Umbenennung. */
async function dirtyProject(launched: Launched, file: string): Promise<void> {
  const { app, page } = launched;
  await stubSavePath(app, file);
  await page.evaluate(async () => {
    await window.ecad.project.newProject({ name: 'Vorher' });
    await window.ecad.project.save();
    await window.ecad.project.updateInfo({ name: 'Nachher' });
  });
  expect(await projectState(page)).toMatchObject({ isDirty: true, filePath: file });
}

async function kill(app: ElectronApplication): Promise<void> {
  const child = app.process();
  const gone = new Promise((done) => child.once('exit', done));
  // Alle Prozesse der App wie bei einem Absturz: Sonst hielten Hilfsprozesse das Benutzerverzeichnis noch.
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
  } else {
    child.kill('SIGKILL');
  }
  await gone;
}

const workCopies = (userDataDir: string) =>
  readdirSync(join(userDataDir, 'working')).filter((name) => name.endsWith('.sqlite'));

test('hart beendet: „Später“ und Esc löschen nichts, Wiederherstellen bringt die Änderungen', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ecad-e2e-rec-'));
  const file = join(root, 'Anlage.ecad');
  const first = await launchApp();
  const { userDataDir } = first;
  await dirtyProject(first, file);
  const original = sha(file);
  await kill(first.app);
  const copies = workCopies(userDataDir);
  expect(copies).toHaveLength(1);

  for (const answer of [1, 'escape'] as const) {
    const later = await gatedLaunch(userDataDir);
    try {
      await answerBoxes(later.app, answer);
      await resume(later.app);
      await expect.poll(async () => (await boxes(later.app)).length).toBe(1);
      const [box] = await boxes(later.app);
      expect(box?.message).toContain('Nachher');
      expect(box?.message).not.toContain('undefined');
      expect(box).toMatchObject({ defaultId: 1, cancelId: 1 });
      expect(box?.buttons).toEqual(['Wiederherstellen', 'Später', 'Verwerfen']);
      expect(await projectState(later.page)).toEqual({ status: 'none' });
    } finally {
      await closeApp(later.app);
    }
    expect(workCopies(userDataDir)).toEqual(copies);
    expect(sha(file)).toBe(original);
  }

  const again = await gatedLaunch(userDataDir);
  try {
    await answerBoxes(again.app, 0);
    await resume(again.app);
    await expect
      .poll(() => projectState(again.page))
      .toMatchObject({ status: 'open', isDirty: true, filePath: file, info: { name: 'Nachher' } });
    await expect(again.page.getByTestId('status-dirty')).toBeVisible();
    // Nichts wird von selbst gespeichert.
    expect(sha(file)).toBe(original);
    await clickMenu(again.app, 'file.save');
    await expect.poll(() => projectState(again.page)).toMatchObject({ isDirty: false });
    expect(sha(file)).not.toBe(original);
    expect(workCopies(userDataDir)).toHaveLength(1);
    expect(workCopies(userDataDir)).not.toEqual(copies);
  } finally {
    await closeApp(again.app);
  }
});

test('Absturz des Fensters: Neuladen zeigt den vollständigen Stand', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ecad-e2e-crash-'));
  const file = join(root, 'Anlage.ecad');
  const launched = await launchApp();
  const { app } = launched;
  await dirtyProject(launched, file);
  const original = sha(file);
  await answerBoxes(app, 0);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer();
  });
  await expect.poll(async () => (await boxes(app)).length).toBe(1);
  // Die Playwright-Seite ist mit dem Absturz verloren: über Main in die neu geladene Oberfläche sehen.
  const inRenderer = (script: string) =>
    app.evaluate(async ({ BrowserWindow }, source) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents;
      if (contents === undefined || contents.isCrashed() || contents.isLoading()) return null;
      return (await contents.executeJavaScript(source)) as unknown;
    }, script);
  await expect
    .poll(() => inRenderer(`document.querySelector('[data-testid=status-dirty]') !== null`))
    .toBe(true);
  expect(await inRenderer(`window.ecad.project.getState().then((r) => r.value.info.name)`)).toBe(
    'Nachher',
  );
  expect(
    await inRenderer(`window.ecad.document.getSnapshot().then((r) => r.value.pages.length)`),
  ).toBeGreaterThan(0);
  expect(sha(file)).toBe(original);
  await stubMessageBox(app, 1);
  await app.close();
});

test('Diagnosepaket: Vorschau, dann Speichern; keine Namen, Pfade oder Texte', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ecad-e2e-Quittenpfad-'));
  const file = join(root, 'Mirabellendatei.ecad');
  const target = join(root, 'diagnose.json');
  const launched = await launchApp();
  const { app, page, userDataDir } = launched;
  try {
    await dirtyProject(launched, file);
    await page.evaluate(async () => {
      await window.ecad.project.updateInfo({ name: 'Zitronenanlage', description: 'Stachelbeere' });
      await window.ecad.quality.setUserName({ userName: 'Hagebutte' });
      window.ecad.log.write('error', 'Holunder im Renderer');
    });
    // Ein Fehler mit Pfad in der Meldung landet im Protokoll.
    await app.evaluate(
      ({ dialog }, path) => {
        dialog.showMessageBox = () => Promise.resolve({ response: 0, checkboxChecked: false });
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
      },
      join(root, 'Holunderfehlt.ecad'),
    );
    await page.evaluate(async () => {
      await window.ecad.project.save();
      await window.ecad.project.open();
    });
    await stubSavePath(app, target);

    const opened = app.waitForEvent('window');
    await clickMenu(app, 'help.diagnostics');
    const preview = await opened;
    const shown = await preview.locator('pre').innerText();
    await preview.getByRole('button', { name: 'Speichern …' }).click();
    await expect.poll(() => existsSync(target)).toBe(true);
    const text = readFileSync(target, 'utf8');
    expect(text.trim()).toBe(shown.trim());
    for (const secret of [
      'Vorher',
      'Nachher',
      'Zitronen',
      'Stachelbeere',
      'Hagebutte',
      'Holunder',
      'Quittenpfad',
      'Mirabellen',
      userInfo().username,
      userDataDir.split(/[\\/]/).at(-1) ?? userDataDir,
    ]) {
      expect(text.toLowerCase(), secret).not.toContain(secret.toLowerCase());
    }
    const report = JSON.parse(text) as {
      format: string;
      project: { pages: number };
      log: { message: string }[];
    };
    expect(report.format).toBe('ecad-studio.diagnostics');
    expect(report.project.pages).toBeGreaterThan(0);
    expect(report.log.map((entry) => entry.message)).toEqual(
      expect.arrayContaining(['app starting', 'project action failed', 'renderer']),
    );
  } finally {
    await closeApp(app);
  }
});

test('Absturzabbild entsteht lokal, nichts wird gesendet', async () => {
  let requests = 0;
  const server = createServer((request, response) => {
    requests += 1;
    request.resume();
    response.end('ok');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  process.env['ECAD_E2E_CRASH_URL'] = `http://127.0.0.1:${String(port)}/crash`;
  let launched: Launched;
  try {
    launched = await launchApp();
  } finally {
    delete process.env['ECAD_E2E_CRASH_URL'];
  }
  const { app, userDataDir } = launched;
  const dumps = () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
        if (entry.isDirectory()) walk(join(dir, entry.name));
        else if (entry.name.endsWith('.dmp')) found.push(entry.name);
      }
    };
    walk(join(userDataDir, 'Crashpad'));
    return found.length;
  };
  try {
    expect(await app.evaluate(({ crashReporter }) => crashReporter.getUploadToServer())).toBe(
      false,
    );
    await answerBoxes(app, 0);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer();
    });
    await expect.poll(dumps, { timeout: 20_000 }).toBeGreaterThan(0);
    await new Promise((done) => setTimeout(done, 5_000));
    expect(requests).toBe(0);
  } finally {
    await stubMessageBox(app, 1);
    await app.close();
    server.close();
  }
});
