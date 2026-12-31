import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import type { DocumentState } from '@ecad/core/contracts';

export interface Launched {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly userDataDir: string;
}

export interface LaunchOptions {
  /**
   * „Automatisch verbinden“ eingeschaltet starten (ab Werk aus, ADR 0083). Wirkt nur, solange der Ordner noch keine
   * `settings.json` hat.
   */
  readonly autoConnect?: boolean;
  /** Wie beim ersten Start: die Führung erscheint. */
  readonly tour?: boolean;
}

/**
 * Einstellungen vor dem Start: Die Führung (ADR 0100) gilt als gesehen, sonst läge sie über dem Fenster jedes Tests.
 * Eine vorhandene Datei behält ihren Inhalt; eine nicht lesbare bleibt, wie sie ist.
 */
export function prepareSettings(
  userDataDir: string,
  options: Pick<LaunchOptions, 'autoConnect'> = {},
): void {
  const file = join(userDataDir, 'settings.json');
  mkdirSync(userDataDir, { recursive: true });
  let content: Record<string, unknown> = {
    language: 'de',
    ...(options.autoConnect === true ? { autoConnect: true } : {}),
  };
  if (existsSync(file)) {
    try {
      content = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch {
      return;
    }
  }
  if ('tourSeen' in content) return;
  writeFileSync(file, `${JSON.stringify({ ...content, tourSeen: true })}\n`, 'utf8');
}

/**
 * Startet den Produktions-Build mit eigenem, temporärem userData-Verzeichnis. Mit `ECAD_E2E_EXE=<Pfad>` statt dessen
 * die Testfassung des Pakets (`pnpm dist:e2e`, ADR 0071).
 */
export async function launchApp(
  userDataDir?: string,
  options: LaunchOptions = {},
): Promise<Launched> {
  const dir = userDataDir ?? mkdtempSync(join(tmpdir(), 'ecad-e2e-'));
  if (options.tour !== true) prepareSettings(dir, options);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env['ELECTRON_RUN_AS_NODE'];
  delete env['ELECTRON_RENDERER_URL'];
  env['ECAD_USER_DATA_DIR'] = dir;
  // Fenster unsichtbar und ohne Fokus, damit der Anwender am selben PC weiterarbeiten kann.
  // `ECAD_E2E_WINDOW=foreground` schaltet das ab.
  env['ECAD_E2E_WINDOW'] ??= 'background';
  const exe = process.env['ECAD_E2E_EXE'];
  const app = await electron.launch(
    exe === undefined || exe === ''
      ? { args: [process.cwd()], env }
      : { executablePath: resolve(exe), args: [], env },
  );
  // Testdateien landen nie im Papierkorb des Rechners; ein Test darf das selbst noch einmal ersetzen.
  await app.evaluate(({ shell }) => {
    shell.trashItem = async (path: string) => {
      await process.getBuiltinModule('node:fs/promises').rm(path);
    };
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page, userDataDir: dir };
}

/** Löst einen Menüeintrag aus (native Menüs sind per Playwright nicht klickbar). */
export async function clickMenu(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
    if (!item) throw new Error(`menu item ${itemId} not found`);
    const click = item.click as (...args: unknown[]) => void;
    click.call(item);
  }, id);
}

export async function menuLabels(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(({ Menu }) => {
    const walk = (items: Electron.MenuItem[]): string[] =>
      items.flatMap((item) => [item.label, ...(item.submenu ? walk(item.submenu.items) : [])]);
    return walk(Menu.getApplicationMenu()?.items ?? []).filter((label) => label !== '');
  });
}

export async function windowTitle(app: ElectronApplication): Promise<string> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle() ?? '');
}

/** Ersetzt das native Nachrichtenfenster in Main; protokolliert Aufrufe und liefert `buttonIndex`. */
export async function stubMessageBox(app: ElectronApplication, buttonIndex: number): Promise<void> {
  await app.evaluate(({ dialog }, index) => {
    const g = globalThis as unknown as { __boxes: string[] };
    g.__boxes = [];
    dialog.showMessageBox = (...args: unknown[]) => {
      const options = args.find((a) => typeof a === 'object' && a !== null && 'message' in a) as
        { message: string } | undefined;
      g.__boxes.push(options?.message ?? '');
      return Promise.resolve({ response: index, checkboxChecked: false });
    };
  }, buttonIndex);
}

export async function shownBoxes(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as unknown as { __boxes?: string[] }).__boxes ?? []);
}

export async function stubSavePath(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath });
  }, path);
}

export async function stubOpenPath(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [filePath] });
  }, path);
}

/** Feste Fenstergröße (Inhaltsbereich), damit Kamera und Pixel reproduzierbar sind. */
export async function setContentSize(
  app: ElectronApplication,
  width: number,
  height: number,
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) throw new Error('no window');
      win.setContentSize(size.width, size.height);
    },
    { width, height },
  );
}

/** Wartet, bis die Zeichenfläche den ersten Frame gezeichnet hat und die Schrift geladen ist. */
export async function waitForRender(page: Page): Promise<void> {
  await page.waitForSelector('[data-testid=scene-canvas][data-render-ready=true]');
  await page.evaluate(async () => {
    await document.fonts.load("16px 'ECAD Standard'");
    await document.fonts.ready;
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          resolve();
        });
      });
    });
  });
}

/** Seitenkoordinaten (mm, Blatt A3 quer: 420 × 297) → Seitenkoordinaten im Fenster (Pixel) bei „Ganze Seite“. */
export async function pagePoint(
  page: Page,
  xMm: number,
  yMm: number,
  sheetMm = { width: 420, height: 297 },
): Promise<{ x: number; y: number }> {
  const box = await page.getByTestId('overlay-canvas').boundingBox();
  if (!box) throw new Error('canvas not visible');
  const margin = 16;
  const scale = Math.min(
    (box.width - 2 * margin) / sheetMm.width,
    (box.height - 2 * margin) / sheetMm.height,
  );
  return {
    x: box.x + box.width / 2 + (xMm - sheetMm.width / 2) * scale,
    y: box.y + box.height / 2 + (yMm - sheetMm.height / 2) * scale,
  };
}

export async function clickPage(page: Page, xMm: number, yMm: number): Promise<void> {
  const p = await pagePoint(page, xMm, yMm);
  await page.mouse.click(p.x, p.y);
}

/** Inhalt beider Canvas als Daten-URL (pixelgenauer Vergleich innerhalb eines Laufs). */
export async function canvasPixels(page: Page): Promise<string> {
  return page.evaluate(() => {
    const scene = document.querySelector<HTMLCanvasElement>('[data-testid=scene-canvas]');
    const overlay = document.querySelector<HTMLCanvasElement>('[data-testid=overlay-canvas]');
    return `${scene?.toDataURL() ?? ''}|${overlay?.toDataURL() ?? ''}`;
  });
}

/** Texte der Menüeinträge nach ID. */
export async function menuItem(
  app: ElectronApplication,
  id: string,
): Promise<{ label: string; enabled: boolean; checked: boolean } | null> {
  return app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
    return item ? { label: item.label, enabled: item.enabled, checked: item.checked } : null;
  }, id);
}

/** Beendet die App ohne Rückfrage zu ungespeicherten Änderungen („Verwerfen“). */
export async function closeApp(app: ElectronApplication): Promise<void> {
  await stubMessageBox(app, 1);
  await app.close();
}

/** Display-Liste der ersten Seite einer .ecad-Datei, berechnet im Testprozess (db + core + render). */
export async function displayListOfFile(filePath: string, pageIndex = 0): Promise<string> {
  const { createProjectStore } = await import('@ecad/db');
  const { createDocumentState, getOrderedPages } = await import('@ecad/core');
  const { buildPageDisplayList, displayListToJson } = await import('@ecad/render');
  const workDir = mkdtempSync(join(tmpdir(), 'ecad-dl-'));
  const silent = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => silent,
  };
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const opened = await store.open(filePath);
  if (!opened.ok) throw new Error(`open failed: ${opened.error.code}`);
  const snapshot = await opened.value.session.loadDocument();
  if (!snapshot.ok) throw new Error(`loadDocument failed: ${snapshot.error.code}`);
  const created = createDocumentState(snapshot.value);
  if (!created.ok) throw new Error(`state failed: ${created.error.code}`);
  const state = created.value;
  const info = await opened.value.session.getInfo();
  if (!info.ok) throw new Error(`info failed: ${info.error.code}`);
  const page = getOrderedPages(state)[pageIndex];
  if (page === undefined) throw new Error('no page');
  const list = buildPageDisplayList(page.id, {
    state,
    projectInfo: info.value,
    translate: (key: string) => key,
    language: 'de',
    purpose: 'screen',
  });
  await opened.value.session.close();
  return displayListToJson(list);
}

/** Öffnet die Symbolbibliothek, sucht und beginnt per Doppelklick auf den ersten Treffer das Platzieren. */
export async function startPlacing(page: Page, query: string): Promise<void> {
  await page.getByTestId('tab-library').click();
  await page.getByTestId('library-search').fill(query);
  await page.getByTestId('library-symbol').first().dblclick();
}

/** Setzt `count` Symbole an den Punkten (mm) ab; beendet mit Esc. */
export async function placeAt(
  page: Page,
  points: readonly (readonly [number, number])[],
): Promise<void> {
  for (const [x, y] of points) {
    const p = await pagePoint(page, x, y);
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
  }
  await page.keyboard.press('Escape');
}

/** Dokumentzustand einer .ecad-Datei (db + core), für Prüfungen am gespeicherten Modell. */
export async function stateOfFile(filePath: string): Promise<DocumentState> {
  const { createProjectStore } = await import('@ecad/db');
  const { createDocumentState } = await import('@ecad/core');
  const workDir = mkdtempSync(join(tmpdir(), 'ecad-st-'));
  const silent = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => silent,
  };
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const opened = await store.open(filePath);
  if (!opened.ok) throw new Error(`open failed: ${opened.error.code}`);
  const snapshot = await opened.value.session.loadDocument();
  await opened.value.session.close();
  if (!snapshot.ok) throw new Error(`loadDocument failed: ${snapshot.error.code}`);
  const created = createDocumentState(snapshot.value);
  if (!created.ok) throw new Error(`state failed: ${created.error.code}`);
  return created.value;
}

/** Zieht mit der Maus von a nach b (mm), in Schritten (Ziehschwelle). */
export async function dragPage(
  page: Page,
  from: readonly [number, number],
  to: readonly [number, number],
): Promise<void> {
  const a = await pagePoint(page, from[0], from[1]);
  const b = await pagePoint(page, to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

/**
 * Zahl der Pixel einer Zeichenfläche (`scene-canvas` oder `overlay-canvas`), deren Farbe je Kanal
 * höchstens `tolerance` von `rgb` abweicht (deckend). Prüft, was der Anwender tatsächlich sieht.
 */
export async function colorPixels(
  page: Page,
  canvasTestId: 'scene-canvas' | 'overlay-canvas',
  rgb: readonly [number, number, number],
  tolerance = 40,
): Promise<number> {
  return page.evaluate(
    ({ id, color, tol }) => {
      const canvas = document.querySelector<HTMLCanvasElement>(`[data-testid=${id}]`);
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) throw new Error(`keine Zeichenfläche ${id}`);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (
          (data[i + 3] ?? 0) > 96 &&
          Math.abs((data[i] ?? 0) - color[0]) <= tol &&
          Math.abs((data[i + 1] ?? 0) - color[1]) <= tol &&
          Math.abs((data[i + 2] ?? 0) - color[2]) <= tol
        )
          n++;
      }
      return n;
    },
    { id: canvasTestId, color: rgb, tol: tolerance },
  );
}
