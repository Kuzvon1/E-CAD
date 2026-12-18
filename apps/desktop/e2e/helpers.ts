import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

export interface Launched {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly userDataDir: string;
}

/** Startet den Produktions-Build mit eigenem, temporärem userData-Verzeichnis. */
export async function launchApp(userDataDir?: string): Promise<Launched> {
  const dir = userDataDir ?? mkdtempSync(join(tmpdir(), 'ecad-e2e-'));
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env['ELECTRON_RUN_AS_NODE'];
  delete env['ELECTRON_RENDERER_URL'];
  env['ECAD_USER_DATA_DIR'] = dir;
  const app = await electron.launch({ args: [process.cwd()], env });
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
