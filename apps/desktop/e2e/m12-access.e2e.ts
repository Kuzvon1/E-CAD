import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { Shortcuts, UiZoomLevels } from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  launchApp,
  setContentSize,
  stubSavePath,
  waitForRender,
} from './helpers';

/**
 * M12 T6: Abnahme 3 (nur mit Tastatur), 4 (alle Dialoge: Name, Fokus, Esc), 5 (jedes Bedienelement hat einen
 * Namen) und der Zoom 200 % bei 1280 × 800. Der Bildschirmvorleser selbst wird nicht geprüft.
 */

/**
 * Menükürzel: Native Kürzel lassen sich nicht über das Fenster auslösen. Geprüft wird deshalb, dass der
 * Menüeintrag das Kürzel der Tabelle trägt, dann wird er ausgelöst.
 */
async function shortcut(app: ElectronApplication, id: string): Promise<void> {
  const expected = Shortcuts.find((s) => s.id === id)?.keys[0];
  const actual = await app.evaluate(
    ({ Menu }, itemId) => Menu.getApplicationMenu()?.getMenuItemById(itemId)?.accelerator,
    id,
  );
  expect(actual, `Kürzel ${id}`).toBe(expected);
  await clickMenu(app, id);
}

const focusedId = (page: Page): Promise<string> =>
  page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');

/** Tab, bis das Element mit dieser Kennung den Fokus hat. */
async function tabTo(page: Page, testId: string, key = 'Tab'): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    if ((await focusedId(page)) === testId) return;
    await page.keyboard.press(key);
  }
  throw new Error(`mit ${key} nicht erreicht: ${testId}`);
}

test('nur mit Tastatur: Projekt, Seite, Symbol, Kennzeichen, Prüfen, Speichern', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m12kb-'));
  const file = join(dir, 'tastatur.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await shortcut(app, 'file.new');
    await waitForRender(page);

    // Seite anlegen: in den Bereich des Seitenbaums, dann zum Knopf „Neue Seite“.
    await tabTo(page, 'nav-new-page');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
    // Seitenbaum mit Pfeiltasten: zweite Seite öffnen.
    const inTree = () =>
      page.evaluate(
        () => document.activeElement?.closest('[data-testid=page-tree]') instanceof Element,
      );
    for (let i = 0; i < 20 && !(await inTree()); i += 1) await page.keyboard.press('Tab');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('nav-page').last()).toHaveAttribute('aria-current', 'page');

    // Symbol aus der Bibliothek: Suche, Eingabe nimmt den Treffer, Pfeile und Eingabe setzen es.
    await shortcut(app, 'insert.symbol');
    await expect.poll(() => focusedId(page)).toBe('library-search');
    await page.keyboard.type('Schütz');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('status-keyboard-place')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-keyboard-place')).toHaveCount(0);

    // Objekt wählen (N), Statuszeile nennt es, Kennzeichen ändern.
    await page.keyboard.press('Escape');
    await page.keyboard.press('n');
    await expect(page.getByTestId('status-announce')).toContainText('Ausgewählt: Symbol');
    await shortcut(app, 'edit.properties');
    await tabTo(page, 'prop-device.designation');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('-K7');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('prop-device.designation')).toHaveValue('-K7');

    await shortcut(app, 'tools.checkProject');
    await expect(page.getByTestId('rule-check-panel')).toBeVisible();

    await stubSavePath(app, file);
    await shortcut(app, 'file.save');
    await expect(page.getByTestId('status-file')).toContainText('tastatur.ecad');
    expect(existsSync(file)).toBe(true);
  } finally {
    await closeApp(app);
  }
});

const NamedRoles = new Set([
  'button',
  'checkbox',
  'combobox',
  'dialog',
  'link',
  'listbox',
  'menuitem',
  'option',
  'radio',
  'searchbox',
  'slider',
  'spinbutton',
  'tab',
  'textbox',
  'tree',
  'treeitem',
  'ColorWell',
  'Date',
]);

/** Bedienelemente ohne Namen laut Barrierefreiheitsbaum des Fensters. */
async function unnamed(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const out: string[] = [];
  for (const node of nodes) {
    const role = String(node.role?.value ?? '');
    if (node.ignored || !NamedRoles.has(role)) continue;
    if (String(node.name?.value ?? '').trim() !== '') continue;
    let html = '';
    if (node.backendDOMNodeId !== undefined) {
      const described = await cdp.send('DOM.getOuterHTML', {
        backendNodeId: node.backendDOMNodeId,
      });
      html = described.outerHTML.slice(0, 160);
    }
    out.push(`${role}: ${html}`);
  }
  await cdp.detach();
  return out;
}

/** Knöpfe, die auch nach dem Hinrollen nicht ganz sichtbar und frei anklickbar sind. */
function clipped(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((selector) => {
    const out: string[] = [];
    const root = [...document.querySelectorAll(selector)].at(-1);
    for (const button of root?.querySelectorAll<HTMLElement>('button') ?? []) {
      // auch nicht in zugeklappten Abschnitten
      if (!button.checkVisibility() || button.closest('[hidden]') !== null) continue;
      button.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = button.getBoundingClientRect();
      const inside =
        r.left >= -0.5 &&
        r.top >= -0.5 &&
        r.right <= window.innerWidth + 0.5 &&
        r.bottom <= window.innerHeight + 0.5;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const free = hit !== null && (button === hit || button.contains(hit));
      // Gekürzte Listenzeilen (Auslassungspunkte) sind kein abgeschnittener Knopf.
      const cut =
        button.scrollWidth > button.clientWidth + 1 &&
        getComputedStyle(button).textOverflow !== 'ellipsis';
      if (!inside || !free || cut) {
        out.push(
          `${button.getAttribute('data-testid') ?? button.textContent} inside=${String(inside)} free=${String(free)} cut=${String(cut)}`,
        );
      }
    }
    return out;
  }, scope);
}

/** Menüeinträge, die ein Fenster öffnen (ohne Systemdialoge). */
const MenuDialogs = [
  'file.projectProperties',
  'edit.pageProperties',
  'edit.renumberDevices',
  'insert.device',
  'insert.macro',
  'insert.potentialConnector',
  'insert.continuation',
  'insert.terminal',
  'insert.cableDefinition',
  'tools.managePlugins',
  'tools.manageScripts',
  'tools.symbolEditor',
  'tools.managePotentials',
  'tools.numberWires',
  'tools.manageTerminalStrips',
  'tools.manageTerminalTypes',
  'tools.manageCables',
  'tools.manageCableTypes',
  'tools.managePlc',
  'tools.manageCabinets',
  'tools.manageArticleLibrary',
  'tools.manageProjectArticles',
  'tools.assignArticles',
  'tools.suggestArticle',
  'tools.ruleSettings',
  'tools.manageRevisions',
  'tools.manageTranslations',
  'reports.manageDefinitions',
  'reports.manageTemplates',
  'help.shortcuts',
];
/** Knöpfe im Arbeitsfenster, die ein Fenster öffnen. */
const ButtonDialogs = ['open-templates', 'open-project-properties', 'nav-new-function', 'nav-edit'];

const dialogs = '[role=dialog]';

/** Öffnet jedes Fenster, prüft es mit `check` und schließt es mit Esc; der Fokus kehrt zurück. */
async function eachDialog(
  app: ElectronApplication,
  page: Page,
  check: (name: string) => Promise<void>,
): Promise<string[]> {
  const opened: string[] = [];
  const run = async (name: string, origin: string, open: () => Promise<void>): Promise<void> => {
    await page.getByTestId(origin).focus();
    await open();
    const dialog = page.locator(dialogs).last();
    try {
      await dialog.waitFor({ timeout: 2_000 });
    } catch {
      return;
    }
    opened.push(name);
    await expect.soft(dialog, `${name}: Name`).toHaveAccessibleName(/\S/, { timeout: 2_000 });
    await expect
      .poll(() => dialog.evaluate((element) => element.contains(document.activeElement)), {
        message: `${name}: Fokus im Dialog`,
      })
      .toBe(true);
    // Tab bleibt im Dialog.
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('Shift+Tab');
    expect
      .soft(
        await dialog.evaluate((element) => element.contains(document.activeElement)),
        `${name}: Fokus festgehalten`,
      )
      .toBe(true);
    await check(name);
    // Fenster, in denen Esc zuerst ein Feld verlässt, brauchen ein zweites.
    for (let i = 0; i < 3 && (await page.locator(dialogs).count()) > 0; i += 1) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
    }
    await expect(page.locator(dialogs), `${name}: Esc schließt`).toHaveCount(0);
    await expect.poll(() => focusedId(page), { message: `${name}: Fokus zurück` }).toBe(origin);
  };
  for (const id of MenuDialogs) await run(id, 'zoom-fit', () => clickMenu(app, id));
  await page.getByTestId('tab-pages').click();
  await page.getByTestId('nav-page').first().click();
  for (const id of ButtonDialogs) {
    await run(id, id, async () => {
      await page.keyboard.press('Enter');
    });
  }
  return opened;
}

/** Projekt mit einem gewählten Symbol, damit auch die Fenster zur Auswahl aufgehen. */
async function projectWithSymbol(app: ElectronApplication, page: Page): Promise<void> {
  await setContentSize(app, 1600, 1000);
  await clickMenu(app, 'file.new');
  await waitForRender(page);
  await clickMenu(app, 'insert.symbol');
  await page.getByTestId('library-search').fill('Schütz');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
  await page.keyboard.press('n');
  await page.getByTestId('tab-pages').click();
}

test('alle Dialoge: Name, Fokus darin, Tab festgehalten, Esc gibt zurück; alles benannt', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp();
  try {
    await projectWithSymbol(app, page);
    const missing: string[] = [];
    // Arbeitsfenster mit jedem Reiter und dem Meldungsfenster
    await clickMenu(app, 'tools.checkProject');
    for (const tab of ['pages', 'devices', 'library', 'terminals', 'plc']) {
      await page.getByTestId(`tab-${tab}`).click();
      missing.push(...(await unnamed(page)).map((m) => `${tab} ${m}`));
    }
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('rule-close').click();
    // Nicht modale Fenster und Panels
    await clickMenu(app, 'reports.createDefaults');
    await clickMenu(app, 'reports.show');
    await expect(page.getByTestId('report-window')).toBeVisible();
    missing.push(...(await unnamed(page)).map((m) => `Berichtsfenster ${m}`));
    // Esc schließt und gibt den Fokus zurück.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('report-window')).toHaveCount(0);
    await clickMenu(app, 'tools.findReplace');
    missing.push(...(await unnamed(page)).map((m) => `Suchen ${m}`));
    await page.getByTestId('search-close').click();
    const opened = await eachDialog(app, page, async (name) => {
      missing.push(...(await unnamed(page)).map((m) => `${name} ${m}`));
    });
    // eslint-disable-next-line no-console -- Nachweis im Testprotokoll
    console.log(`M12-T6 Dialoge: ${String(opened.length)} geprüft: ${opened.join(', ')}`);
    expect([...new Set(missing)]).toEqual([]);
    expect(opened.length).toBeGreaterThanOrEqual(26);
    expect(opened).toEqual(expect.arrayContaining(['insert.device', 'tools.suggestArticle']));
  } finally {
    await closeApp(app);
  }
});

test('Zoom 200 % bei 1280 × 800: kein Knopf abgeschnitten', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launchApp();
  try {
    await projectWithSymbol(app, page);
    await setContentSize(app, 1280, 800);
    for (const level of UiZoomLevels) if (level > 80) await clickMenu(app, 'view.uiZoomIn');
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(641);
    const cut: string[] = [];
    await clickMenu(app, 'tools.checkProject');
    for (const tab of ['pages', 'devices', 'library', 'terminals', 'plc']) {
      await page.getByTestId(`tab-${tab}`).click();
      cut.push(...(await clipped(page, '.app')).map((c) => `${tab}: ${c}`));
    }
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('rule-close').click();
    await eachDialog(app, page, async (name) => {
      cut.push(...(await clipped(page, dialogs)).map((c) => `${name}: ${c}`));
    });
    expect([...new Set(cut)]).toEqual([]);
  } finally {
    await clickMenu(app, 'view.uiZoomReset');
    await closeApp(app);
  }
});
