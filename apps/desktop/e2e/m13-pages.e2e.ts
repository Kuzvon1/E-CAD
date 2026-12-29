/**
 * M13 T4: Seiten blättern mit Bild auf/ab samt Vorrang, und die Einstellung „Automatisch verbinden“ über einen Neustart.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { EntityChange, Logger } from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  setContentSize,
  stubOpenPath,
  waitForRender,
} from './helpers';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

/**
 * Seiten über zwei Funktionen und ohne Struktur, absichtlich in anderer Reihenfolge angelegt als sortiert, dazu so
 * viele Betriebsmittel, dass die Betriebsmittelliste rollt.
 */
async function createProjectFile(dir: string): Promise<string> {
  const { createProjectStore } = await import('@ecad/db');
  const core = await import('@ecad/core');
  const store = createProjectStore({
    workDir: join(dir, 'working'),
    appVersion: '0.0.0',
    logger: silent,
  });
  const created = await store.createNew({ name: 'Blättern' });
  if (!created.ok) throw new Error('createNew');
  const session = created.value;
  const base = await session.loadDocument();
  if (!base.ok) throw new Error('load');
  const state = core.createDocumentState(base.value);
  if (!state.ok) throw new Error('state');
  let next = 0;
  const editor = core.createDocumentEditor(state.value, {
    generateId: () => `cccccccc-0000-4000-8000-${String(++next).padStart(12, '0')}`,
    now: () => 0,
  });
  const changes: EntityChange[] = [];
  const run = (command: Parameters<typeof editor.execute>[0]): void => {
    const result = editor.execute(command);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    changes.push(...result.value.changes);
  };
  run(core.createStructureNode({ aspect: 'function', code: 'B' }));
  run(core.createStructureNode({ aspect: 'function', code: 'A' }));
  const node = (code: string): string =>
    [...editor.getState().structureNodes.values()].find((n) => n.code === code)?.id ?? '';
  for (const [code, title] of [
    ['B', 'B eins'],
    ['A', 'A eins'],
    [null, 'Ohne eins'],
    ['B', 'B zwei'],
    ['A', 'A zwei'],
  ] as const) {
    run(
      core.createPage({
        title,
        kind: 'schematic',
        ...(code === null ? {} : { functionNodeId: node(code) }),
      }),
    );
  }
  for (let i = 1; i <= 80; i++) {
    run(
      core.createDevice({
        functionNodeId: null,
        locationNodeId: null,
        productCode: `K${String(i)}`,
        description: '',
        properties: {},
      }),
    );
  }
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: base.value.revision,
    changeSet: { changes },
  });
  if (!applied.ok) throw new Error(JSON.stringify(applied.error));
  const file = join(dir, 'blaettern.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error('save');
  await session.close();
  return file;
}

const currentPage = (page: Page) =>
  page.locator('[data-testid=nav-page][aria-current=page]').getAttribute('data-page-id');

/** Reihenfolge, wie sie der Seitenbaum zeigt. */
const treeOrder = (page: Page) =>
  page
    .getByTestId('nav-page')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-page-id') ?? ''));

async function expectPage(page: Page, id: string | undefined): Promise<void> {
  await expect.poll(() => currentPage(page)).toBe(id);
}

/** Taste drücken; die Seite darf sich nicht ändern. */
async function expectUnmoved(page: Page, key: 'PageUp' | 'PageDown'): Promise<void> {
  const before = await currentPage(page);
  await page.keyboard.press(key);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  expect(await currentPage(page)).toBe(before);
}

async function open(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await setContentSize(app, 1600, 900);
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await expect(page.getByTestId('status-file')).toContainText('blaettern.ecad');
  await waitForRender(page);
}

test('M13 T4: Bild auf/ab in der Reihenfolge des Seitenbaums, mit Vorrang', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m13p-'));
  const file = await createProjectFile(dir);
  const { app, page } = await launchApp();
  try {
    await open(app, page, file);
    await expect(page.getByTestId('nav-page')).toHaveCount(6);
    const order = await treeOrder(page);
    const last = order.length - 1;

    // Anfang: nichts, kein Umlauf; Menü passt dazu.
    await page.getByTestId('nav-page').first().dblclick();
    await expectPage(page, order[0]);
    await expectUnmoved(page, 'PageUp');
    await expect.poll(async () => (await menuItem(app, 'view.previousPage'))?.enabled).toBe(false);
    expect((await menuItem(app, 'view.nextPage'))?.enabled).toBe(true);

    // Zeichenfläche mit Fokus, über die Strukturen hinweg bis zum Ende und zurück.
    for (let i = 1; i <= last; i++) {
      await page.keyboard.press('PageDown');
      await expectPage(page, order[i]);
    }
    await expectUnmoved(page, 'PageDown');
    await expect.poll(async () => (await menuItem(app, 'view.nextPage'))?.enabled).toBe(false);
    await page.keyboard.press('PageUp');
    await expectPage(page, order[last - 1]);

    // Kein Fokus.
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await page.keyboard.press('PageUp');
    await expectPage(page, order[last - 2]);

    // Seitenbaum mit Fokus.
    await page.getByTestId('nav-page').first().focus();
    await page.keyboard.press('PageUp');
    await expectPage(page, order[last - 3]);

    // Menüeintrag.
    await clickMenu(app, 'view.nextPage');
    await expectPage(page, order[last - 2]);

    // Laufendes Werkzeug mit Anhängsel: wie ein Klick im Seitenbaum abgebrochen.
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-search').fill('Spule');
    await page.getByTestId('library-symbol').first().dblclick();
    // (1) Eingabefeld behält die Taste.
    await page.getByTestId('library-search').focus();
    await expectUnmoved(page, 'PageDown');
    await page.getByTestId('overlay-canvas').hover();
    await page.locator('[data-area=canvas]').focus();
    await page.keyboard.press('PageDown');
    await page.getByTestId('tab-pages').click();
    await expectPage(page, order[last - 1]);

    // (1) Offener Dialog.
    await clickMenu(app, 'help.shortcuts');
    await expect(page.getByTestId('shortcuts-dialog')).toBeVisible();
    await expect(page.locator('[data-shortcut="view.previousPage"] kbd')).toHaveText('Bild auf');
    await expectUnmoved(page, 'PageDown');
    await expectUnmoved(page, 'PageUp');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shortcuts-dialog')).toHaveCount(0);

    // (3) Rollbare Liste mit Fokus.
    await page.getByTestId('tab-devices').click();
    const row = page.getByTestId('device-tree').getByRole('treeitem').first();
    await row.focus();
    expect(
      await page.getByTestId('device-tree').evaluate((tree) => {
        for (let node: Element | null = tree; node !== null; node = node.parentElement) {
          if (node.scrollHeight > node.clientHeight + 1) return true;
        }
        return false;
      }),
    ).toBe(true);
    await page.getByTestId('tab-pages').click();
    const before = await currentPage(page);
    await page.getByTestId('tab-devices').click();
    await row.focus();
    await page.keyboard.press('PageDown');
    await page.keyboard.press('PageUp');
    await page.keyboard.press('PageUp');
    await page.getByTestId('tab-pages').click();
    await expectPage(page, before ?? undefined);

    // (2) Berichtsseiten-Ansicht: blättert selbst, auch am ersten und letzten Blatt bleibt die Seite.
    await clickMenu(app, 'reports.createDefaults');
    await page.locator('[data-testid=report-tree-page][data-designation="BML/1"]').click();
    const view = page.getByTestId('report-page-view-title');
    await expect(view).toBeVisible();
    for (const focus of ['inside', 'outside'] as const) {
      if (focus === 'outside') {
        await page.evaluate(() => {
          (document.activeElement as HTMLElement | null)?.blur();
        });
      }
      for (const key of ['PageUp', 'PageDown', 'PageDown', 'PageUp'] as const) {
        await expectUnmoved(page, key);
      }
    }
    await page.getByTestId('report-page-view-close').click();

    // (2) Berichtsfenster: blättert selbst.
    await clickMenu(app, 'reports.show');
    await expect(page.getByTestId('report-window')).toBeVisible();
    await page.getByTestId('report-kind').selectOption('tableOfContents');
    await expect(page.getByTestId('report-page-title')).toHaveAttribute('data-page-count', /[1-9]/);
    await page.getByTestId('report-close').focus();
    for (const key of ['PageUp', 'PageDown', 'PageUp'] as const) await expectUnmoved(page, key);
    await page.getByTestId('report-close').click();

    // Danach blättert wieder die Zeichnung.
    await page.locator('[data-area=canvas]').focus();
    const here = order.indexOf((await currentPage(page)) ?? '');
    await page.keyboard.press(here === 0 ? 'PageDown' : 'PageUp');
    await expectPage(page, order[here === 0 ? 1 : here - 1]);
  } finally {
    await closeApp(app);
  }
});

test('M13 T4: Automatisch verbinden übersteht den Neustart und steht nicht im Projekt', async () => {
  const first = await launchApp();
  const settingsFile = join(first.userDataDir, 'settings.json');
  const checked = async (app: ElectronApplication): Promise<boolean | undefined> =>
    (await menuItem(app, 'view.autoConnect'))?.checked;
  try {
    // Werkszustand: aus.
    await expect.poll(() => checked(first.app)).toBe(false);
    await clickMenu(first.app, 'view.autoConnect');
    await expect.poll(() => checked(first.app)).toBe(true);
  } finally {
    await closeApp(first.app);
  }
  expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toMatchObject({ autoConnect: true });

  const second = await launchApp(first.userDataDir);
  try {
    await expect.poll(() => checked(second.app)).toBe(true);
    // Weg des Werkzeugleisten-Knopfs (T5): über den Kanal, Menühaken folgt.
    const answer = await second.page.evaluate(() => window.ecad.settings.setAutoConnect(false));
    expect(answer.ok && !answer.value.autoConnect).toBe(true);
    await expect.poll(() => checked(second.app)).toBe(false);
  } finally {
    await closeApp(second.app);
  }
});

test('M13 T4: Option der E2E startet mit eingeschaltetem Verbinden', async () => {
  const { app } = await launchApp(undefined, { autoConnect: true });
  try {
    await expect.poll(async () => (await menuItem(app, 'view.autoConnect'))?.checked).toBe(true);
  } finally {
    await closeApp(app);
  }
});
