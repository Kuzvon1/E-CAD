/**
 * M14 T4: Funktionen im Artikelfenster, Vorlage auf Auswahl, Import, Dialog „Vorschlag und Tausch“ (docs/plans/M14.md,
 * Abnahme 1 bis 5). `M14_SHOTS=<Ordner>` legt Bildschirmfotos der Dialoge ab.
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { ArticleData, DocumentState, EntityId } from '@ecad/core/contracts';
import {
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  menuItem,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createProject, librarySource } from './m13-accept.fixture';

const Maker = 'Beispiel AG';
const Contactor = 'Schützspule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22';

async function shot(app: ElectronApplication, name: string): Promise<void> {
  const dir = process.env['M14_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  // Aus dem Fenster selbst: `page.screenshot` schneidet bei vergrößerter Oberfläche ab.
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const image = await BrowserWindow.getAllWindows()[0]?.webContents.capturePage();
    return image?.toPNG().toString('base64') ?? '';
  });
  writeFileSync(join(dir, `${name}.png`), Buffer.from(png, 'base64'));
}

async function sendMenuCommand(app: ElectronApplication, command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, cmd) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('editor:menu-command', { command: cmd });
  }, command);
}

/** Gleich nach dem Start hört die Oberfläche noch nicht auf Menübefehle; deshalb wiederholen. */
async function openLibrary(app: ElectronApplication, page: Page): Promise<void> {
  await expect(async () => {
    await sendMenuCommand(app, 'manageArticleLibrary');
    await expect(page.getByTestId('article-library-window')).toBeVisible({ timeout: 500 });
  }).toPass();
}

/** Artikel in den Stamm; `notation` undefined = Funktionen nicht erfasst. */
async function stock(
  page: Page,
  list: readonly (readonly [order: string, notation?: string])[],
): Promise<void> {
  const { parseFunctionNotation } = await import('@ecad/core');
  const records = list.map(([orderNumber, notation]): ArticleData => {
    const parsed = parseFunctionNotation(notation ?? '');
    if (!parsed.ok) throw new Error(parsed.error.reason);
    return {
      manufacturer: Maker,
      orderNumber,
      typeDesignation: '',
      description: `Artikel ${orderNumber}`,
      category: '',
      unit: 'piece',
      price: null,
      dimensions: { width: null, height: null, depth: null },
      datasheetUrl: '',
      eclassCode: '',
      eclassVersion: '',
      accessories: [],
      properties: {},
      ...(parsed.functions === null ? {} : { functions: parsed.functions }),
    };
  });
  const r = await page.evaluate((x) => window.ecad.articles.upsert(x, 'addAndUpdate'), records);
  expect(r).toMatchObject({ ok: true });
}

/** Funktionen im Stamm als Kurzschreibweise; `null` = nicht erfasst. */
async function stored(page: Page, orderNumber: string): Promise<string | null> {
  const { formatFunctionNotation } = await import('@ecad/core');
  const r = await page.evaluate((key) => window.ecad.articles.getByKeys([key]), {
    manufacturer: Maker,
    orderNumber,
  });
  const functions = r.ok ? r.value[0]?.functions : undefined;
  return functions === undefined ? null : formatFunctionNotation(functions, 'de');
}

const row = (page: Page, testId: string, order: string): Locator =>
  page.locator(`[data-testid=${testId}][data-order-number="${order}"]`);

const NamedRoles = 'button, input, select, textarea';
/** Bedienelemente des obersten Dialogs ohne zugänglichen Namen. */
async function unnamed(page: Page): Promise<string[]> {
  const out: string[] = [];
  const dialog = page.locator('[role=dialog]').last();
  await expect(dialog).toHaveAccessibleName(/\S/);
  for (const el of await dialog.locator(NamedRoles).all()) {
    const named = await expect(el)
      .toHaveAccessibleName(/\S/, { timeout: 200 })
      .then(() => true)
      .catch(() => false);
    if (!named) out.push(await el.evaluate((e) => e.outerHTML.slice(0, 160)));
  }
  return out;
}

test('Funktionen: aus Vorlage anlegen, ändern, neu öffnen; „nicht erfasst“ und „hat keine“', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'ecad-m14art-'));
  const first = await launchApp(userData);
  try {
    const { app, page } = first;
    await setContentSize(app, 1600, 1000);
    await openLibrary(app, page);
    await page.getByTestId('article-new').click();
    await page.getByTestId('article-field-manufacturer').fill(Maker);
    await page.getByTestId('article-field-orderNumber').fill('K-1');
    await expect(page.getByTestId('functions-mode-notRecorded')).toBeChecked();
    await page.getByTestId('function-template').selectOption('contactor3pNoNc');
    await page.getByTestId('function-template-insert').click();
    await expect(page.getByTestId('functions-mode-recorded')).toBeChecked();
    await expect(page.getByTestId('function-row')).toHaveCount(4);
    await expect(page.getByTestId('function-notation')).toHaveValue(Contactor);
    // Jede Zeile zeigt ihr Schaltzeichen.
    for (const i of [0, 1, 2, 3]) {
      await expect(page.getByTestId(`function-preview-${String(i)}`).locator('svg')).toHaveCount(1);
    }
    await page.getByTestId('article-functions').scrollIntoViewIfNeeded();
    await shot(app, 'editor');
    expect(await unnamed(page)).toEqual([]);

    // Tabelle ändern: Namen, Text, Reihenfolge.
    await page.getByTestId('function-poles-2').fill('53/54');
    await page.getByTestId('function-text-2').fill('Rückmeldung');
    await page.getByTestId('function-up-3').click();
    const changed = 'Schützspule A1/A2; Haupt 1/2 3/4 5/6; Ö 21/22; S 53/54 "Rückmeldung"';
    await expect(page.getByTestId('function-notation')).toHaveValue(changed);

    // Kurzschreibweise mit Fehler: Stelle lesbar, Speichern gesperrt, Tabelle unverändert.
    await page.getByTestId('function-notation').fill(`${changed}; W 11/12`);
    await expect(page.getByTestId('function-notation-error')).toContainText('11/12');
    await expect(page.getByTestId('function-notation-error')).toContainText(
      `Stelle ${String(changed.length + 5)}`,
    );
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('dialog-error')).toContainText('11/12');
    await shot(app, 'editor-fehler');
    await page.getByTestId('function-notation').fill(`${changed}; W 11/12/14`);
    await expect(page.getByTestId('function-notation-error')).toHaveCount(0);
    await expect(page.getByTestId('function-row')).toHaveCount(5);
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-message')).toBeVisible();
    expect(await stored(page, 'K-1')).toBe(`${changed}; W 11/12/14`);

    // „Hat keine“ und „nicht erfasst“ bleiben verschieden.
    for (const [order, mode, want] of [
      ['SCHILD', 'none', '-'],
      ['OFFEN', 'notRecorded', null],
    ] as const) {
      await page.getByTestId('article-new').click();
      await page.getByTestId('article-field-manufacturer').fill(Maker);
      await page.getByTestId('article-field-orderNumber').fill(order);
      await page.getByTestId(`functions-mode-${mode}`).check();
      await page.getByTestId('dialog-ok').click();
      await expect(row(page, 'article-row', order)).toHaveCount(1);
      expect(await stored(page, order)).toBe(want);
    }
    await shot(app, 'stamm');
  } finally {
    await closeApp(first.app);
  }

  const second = await launchApp(userData);
  try {
    const { app, page } = second;
    await setContentSize(app, 1600, 1000);
    await openLibrary(app, page);
    await row(page, 'article-row', 'K-1').dblclick();
    await expect(page.getByTestId('function-row')).toHaveCount(5);
    await expect(page.getByTestId('function-poles-3')).toHaveValue('53/54');
    await expect(page.getByTestId('function-text-3')).toHaveValue('Rückmeldung');
    await expect(page.getByTestId('function-poles-4')).toHaveValue('11/12/14');
    await page.getByTestId('dialog-cancel').click();
    await row(page, 'article-row', 'SCHILD').dblclick();
    await expect(page.getByTestId('functions-mode-none')).toBeChecked();
    await page.getByTestId('dialog-cancel').click();
    await row(page, 'article-row', 'OFFEN').dblclick();
    await expect(page.getByTestId('functions-mode-notRecorded')).toBeChecked();
  } finally {
    await closeApp(second.app);
  }
});

test('Vorlage auf Auswahl: abweichende Funktionen nur nach Ankreuzen', async () => {
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stock(page, [['A-NEU'], ['B-GLEICH', 'S 53/54 63/64'], ['C-ANDERS', 'S 13/14'], ['D']]);
    await openLibrary(app, page);
    await expect(page.getByTestId('article-row')).toHaveCount(4);
    await expect(page.getByTestId('article-apply-template')).toBeDisabled();
    for (const order of ['A-NEU', 'B-GLEICH', 'C-ANDERS']) {
      await row(page, 'article-row', order).getByTestId('article-mark').check();
    }
    await page.getByTestId('article-apply-template').click();
    await expect(page.getByTestId('apply-row')).toHaveCount(3);
    await expect(page.getByTestId('dialog-ok')).toBeDisabled();
    await page.getByTestId('apply-template').selectOption('auxBlock2No');
    for (const [order, status] of [
      ['A-NEU', 'set'],
      ['B-GLEICH', 'equal'],
      ['C-ANDERS', 'conflict'],
    ] as const) {
      await expect(row(page, 'apply-row', order)).toHaveAttribute('data-status', status);
    }
    await expect(page.getByTestId('apply-overwrite')).toHaveCount(1);
    await expect(page.getByTestId('apply-overwrite')).not.toBeChecked();
    await shot(app, 'vorlage-auf-auswahl');
    expect(await unnamed(page)).toEqual([]);
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-message')).toBeVisible();
    expect(await stored(page, 'A-NEU')).toBe('S 53/54 63/64');
    expect(await stored(page, 'C-ANDERS')).toBe('S 13/14');
    expect(await stored(page, 'D')).toBeNull();

    // Ausdrücklich angekreuzt wird überschrieben.
    await row(page, 'article-row', 'C-ANDERS').getByTestId('article-mark').check();
    await page.getByTestId('article-apply-template').click();
    await page.getByTestId('apply-template').selectOption('auxBlock2No');
    await page.getByTestId('apply-overwrite').check();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-message')).toBeVisible();
    expect(await stored(page, 'C-ANDERS')).toBe('S 53/54 63/64');
  } finally {
    await closeApp(app);
  }
});

test('Import: Preisliste ohne Funktionen behält sie, Fehlerzeilen nennen Zeile und Stelle', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m14imp-'));
  const prices = join(dir, 'preise.csv');
  writeFileSync(
    prices,
    'Hersteller;Bestellnummer;Bezeichnung;Preis\r\nBeispiel AG;K-1;neuer Text;12,50\r\nBeispiel AG;K-2;Text;3,00\r\n',
  );
  const functions = join(dir, 'funktionen.csv');
  writeFileSync(
    functions,
    [
      'Hersteller;Bestellnummer;Funktionen',
      `Beispiel AG;K-1;`,
      `Beispiel AG;K-2;"${Contactor}"`,
      'Beispiel AG;K-3;"S 13/14; W 11/12"',
      'Beispiel AG;K-4;"Spuhle A1/A2"',
      'Beispiel AG;K-5;-',
      '',
    ].join('\r\n'),
  );
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stock(page, [['K-1', 'Spule A1/A2; S 13/14']]);
    const load = async (file: string) => {
      await stubOpenPath(app, file);
      await page.getByTestId('dialog-ok').click();
      await page.getByTestId('article-import-mode').selectOption('addAndUpdate');
      await expect(page.getByTestId('article-import-functions-kept')).toBeVisible();
    };
    await openLibrary(app, page);
    await page.getByTestId('article-import').click();
    await load(prices);
    await expect(page.getByTestId('article-import-col-functions')).toHaveValue('');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-import-result')).toContainText('1 aktualisiert');
    await page.getByTestId('dialog-cancel').click();
    expect(await stored(page, 'K-1')).toBe('Spule A1/A2; S 13/14');
    await expect(row(page, 'article-row', 'K-1')).toContainText('neuer Text');

    await page.getByTestId('article-import').click();
    await load(functions);
    await expect(page.getByTestId('article-import-col-functions')).toHaveValue('2');
    const errors = page.getByTestId('article-import-errors').locator('li');
    await expect(errors).toHaveCount(2);
    await expect(errors.nth(0)).toContainText('Zeile 4');
    await expect(errors.nth(0)).toContainText('Stelle 12');
    await expect(errors.nth(0)).toContainText('11/12');
    await expect(errors.nth(1)).toContainText('Zeile 5');
    await expect(errors.nth(1)).toContainText('Stelle 1:');
    await expect(errors.nth(1)).toContainText('Spuhle');
    await page.getByTestId('article-import-errors').scrollIntoViewIfNeeded();
    await shot(app, 'import-fehler');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-import-result')).toBeVisible();
    expect(await stored(page, 'K-1')).toBe('Spule A1/A2; S 13/14');
    expect(await stored(page, 'K-2')).toBe(Contactor);
    expect(await stored(page, 'K-3')).toBeNull();
    expect(await stored(page, 'K-5')).toBe('-');
  } finally {
    await closeApp(app);
  }
});

/** Schütz -K1 (Spule, Hauptkontakte, zwei Schließer, ein Öffner), alles ab Werk benannt. */
async function contactorProject(dir: string) {
  return createProject(dir, ({ core, pageId, run, state }) => {
    let deviceId = '';
    const place = (category: string, key: string, x: number): EntityId => {
      const id = run(
        core.placeSymbol({
          pageId,
          source: librarySource(category, key),
          placement: { position: { x, y: 10_000 }, rotation: 0, mirrored: false },
          device: deviceId === '' ? { type: 'new' } : { type: 'existing', deviceId },
        }),
      );
      const o = state().pageObjects.get(id);
      if (o?.kind === 'symbol') deviceId = o.deviceId ?? '';
      return id;
    };
    const coil = place('coils', 'coil.contactor', 10_000);
    place('coils', 'contactor.main.3p', 14_000);
    const no1 = place('contacts', 'contact.no', 20_000);
    const no2 = place('contacts', 'contact.no', 24_000);
    const nc = place('contacts', 'contact.nc', 28_000);
    return { coil, no1, no2, nc, deviceId };
  });
}

/** Wirksame Namen der Kontakte in der gespeicherten Datei. */
async function contactNames(file: string, ids: readonly EntityId[]): Promise<string[]> {
  const { drawnPolesOfDevice } = await import('@ecad/core');
  const state: DocumentState = await stateOfFile(file);
  return ids.map((id) => {
    const o = state.pageObjects.get(id);
    if (o?.kind !== 'symbol' || o.deviceId === null) throw new Error('Symbol fehlt');
    const poles = drawnPolesOfDevice(state, o.deviceId).filter((p) => p.objectId === id);
    return poles.map((p) => p.names.join('/')).join(' ');
  });
}

async function openProject(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await waitForRender(page);
}

test('Vorschlag und Tausch: abgewählte Umbenennung bleibt, ein Schritt zurück stellt alles her', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m14swap-'));
  const { file, result: ids } = await contactorProject(dir);
  const contacts = [ids.no1, ids.no2, ids.nc];
  const before = await contactNames(file, contacts);
  expect(before).toEqual(['13/14', '23/24', '31/32']);
  const { app, page } = await launchApp();
  const save = async (): Promise<void> => {
    await stubSavePath(app, file);
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');
  };
  try {
    await setContentSize(app, 1600, 1000);
    const power = 'Schützspule A1/A2; Haupt 1/2 3/4 5/6';
    await stock(page, [
      ['GENAU', `${power}; S 13/14 23/24; Ö 31/32`],
      ['UMBENANNT', `${power}; S 13/14 43/44; Ö 21/22`],
      ['GROSS', `${power}; S 13/14 23/24 43/44; Ö 31/32`],
      ['ZUWENIG', `${power}; S 13/14`],
      ['UNERFASST'],
    ]);
    await openProject(app, page, file);

    // Ohne Auswahl sind beide Befehle gesperrt; ein veralteter Menüklick öffnet nichts.
    const enabled = async (id: string) => (await menuItem(app, id))?.enabled;
    await expect.poll(() => enabled('tools.suggestArticle')).toBe(false);
    expect(await enabled('tools.swapArticle')).toBe(false);
    await clickMenu(app, 'tools.suggestArticle');
    await expect(page.getByText('Wählen Sie genau ein passendes Gerät')).toBeVisible();
    await expect(page.locator('[role=dialog]')).toHaveCount(0);

    // Vorschlag: Reihenfolge, nichts gewählt, Hinweis sichtbar.
    await clickPage(page, 100, 100);
    await expect.poll(() => enabled('tools.suggestArticle')).toBe(true);
    // Noch ist nichts zugeordnet, was sich tauschen ließe.
    expect(await enabled('tools.swapArticle')).toBe(false);
    await clickMenu(app, 'tools.suggestArticle');
    await expect(page.getByTestId('article-match-dialog')).toHaveCount(1);
    await expect(page.getByTestId('match-row')).toHaveCount(3);
    expect(
      await page
        .getByTestId('match-row')
        .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-order-number'))),
    ).toEqual(['GENAU', 'UMBENANNT', 'GROSS']);
    await expect(page.getByTestId('match-only-contacts')).toBeInViewport();
    await expect(page.getByTestId('dialog-ok')).toBeDisabled();
    await shot(app, 'vorschlag');
    await row(page, 'match-row', 'GENAU').click();
    await expect(page.locator('[data-testid=match-plan-row][data-action=kept]')).toHaveCount(7);
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-match-dialog')).toHaveCount(0);

    await expect.poll(() => enabled('tools.swapArticle')).toBe(true);

    // Tausch: 23/24 → 43/44 und 31/32 → 21/22, die zweite Umbenennung abgewählt.
    await clickMenu(app, 'tools.swapArticle');
    await expect(page.getByTestId('match-required')).toContainText(
      'Hauptkontakt (Schließer) 3-polig',
    );
    // Der bisherige Artikel ist kein Vorschlag.
    await expect(page.getByTestId('match-row')).toHaveCount(2);
    await expect(row(page, 'match-row', 'GENAU')).toHaveCount(0);
    await row(page, 'match-row', 'UMBENANNT').click();
    await expect(page.getByTestId('match-rename')).toHaveCount(2);
    await expect(page.locator('[data-testid=match-rename]:checked')).toHaveCount(2);
    await page
      .locator('[data-testid=match-plan-row][data-names="31/32"]')
      .getByTestId('match-rename')
      .uncheck();
    await page.getByTestId('match-preview').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('match-only-contacts')).toBeInViewport();
    await shot(app, 'tausch');
    expect(await unnamed(page)).toEqual([]);
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-match-dialog')).toHaveCount(0);
    await save();
    expect(await contactNames(file, contacts)).toEqual(['13/14', '43/44', '31/32']);
    const assigned = async (): Promise<string[]> => {
      const state = await stateOfFile(file);
      return [...state.articleAssignments.values()].map(
        (a) => state.articles.get(a.articleId)?.orderNumber ?? '',
      );
    };
    expect(await assigned()).toEqual(['UMBENANNT']);

    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('status-state')).not.toHaveText('Gespeichert');
    await save();
    expect(await contactNames(file, contacts)).toEqual(before);
    expect(await assigned()).toEqual(['GENAU']);

    // Artikel ohne Angabe: nichts wird umbenannt, der Dialog sagt es.
    await clickMenu(app, 'tools.swapArticle');
    await page.getByTestId('match-source').selectOption('library');
    await page.getByTestId('match-search').fill('UNERFASST');
    await expect(page.getByTestId('match-row')).toHaveCount(1);
    await row(page, 'match-row', 'UNERFASST').click();
    await expect(page.getByTestId('match-without-functions')).toBeVisible();
    await expect(page.getByTestId('match-rename')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Unvollständiger Vorrat: Umbenennungen zunächst abgewählt.
    await clickMenu(app, 'tools.swapArticle');
    await page.getByTestId('match-source').selectOption('library');
    await row(page, 'match-row', 'UNERFASST').click();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-match-dialog')).toHaveCount(0);
    await clickMenu(app, 'tools.suggestArticle');
    await row(page, 'match-row', 'UMBENANNT').click();
    await expect(page.getByTestId('match-incomplete')).toBeVisible();
    await expect(page.getByTestId('match-rename')).toHaveCount(2);
    await expect(page.locator('[data-testid=match-rename]:checked')).toHaveCount(0);
    await shot(app, 'tausch-unvollstaendig');
  } finally {
    await closeApp(app);
  }
});

test('Tastatur und 200 % Zoom', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m14key-'));
  const { file } = await contactorProject(dir);
  expect(existsSync(file)).toBe(true);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stock(page, [
      ['K-1', `${Contactor} "a"; S 23/24 33/34; Ö 31/32; W 41/42/44`],
      ['K-2', 'Schützspule A1/A2; Haupt 1/2 3/4 5/6; S 53/54 63/64; Ö 71/72'],
      ['K-3'],
    ]);
    await openProject(app, page, file);
    await openLibrary(app, page);
    await expect(page.getByTestId('article-row')).toHaveCount(3);

    // Stamm: Pfeiltaste wählt, Leertaste kreuzt an, Eingabe bearbeitet.
    await page.getByTestId('article-row').first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'article-row', 'K-2')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(row(page, 'article-row', 'K-2').getByTestId('article-mark')).toBeChecked();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('function-row')).toHaveCount(8);

    // Umordnen behält den Fokus auf der bewegten Zeile.
    await page.getByTestId('function-down-2').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('function-down-3')).toBeFocused();
    await expect(page.getByTestId('function-poles-3')).toHaveValue('13/14');

    // Esc nimmt erst die angefangene Eingabe zurück, dann schließt es den Dialog.
    const notation = page.getByTestId('function-notation');
    const text = await notation.inputValue();
    await notation.focus();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('S 1');
    await expect(page.getByTestId('function-notation-error')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(notation).toHaveValue(text);
    await expect(page.getByTestId('function-row')).toHaveCount(8);

    for (let i = 0; i < 5; i += 1) await clickMenu(app, 'view.uiZoomIn');
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(900);
    // Die Tabelle rollt für sich; der Dialog selbst wird nicht breiter als das Fenster.
    expect(
      await page
        .getByTestId('article-edit-dialog')
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
    await page.getByTestId('function-add').scrollIntoViewIfNeeded();
    await shot(app, 'editor-200');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('article-library-window')).toBeVisible();
    await shot(app, 'stamm-200');
    await page.getByTestId('article-apply-template').click();
    await page.getByTestId('apply-template').selectOption('contactor3pNo');
    await shot(app, 'vorlage-200');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('[role=dialog]')).toHaveCount(0);

    await clickMenu(app, 'view.zoomFit');
    await clickPage(page, 100, 100);
    await clickMenu(app, 'tools.suggestArticle');
    await expect(page.getByTestId('match-row')).toHaveCount(2);
    await page.getByTestId('match-table').getByRole('radio').first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('match-table').getByRole('radio').nth(1)).toBeChecked();
    await expect(page.getByTestId('match-preview')).toBeVisible();
    // Hinweis und Schaltflächen bleiben sichtbar, auch wenn der Inhalt rollt.
    await page.getByTestId('match-free').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('match-only-contacts')).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('dialog-ok')).toBeInViewport({ ratio: 1 });
    await shot(app, 'vorschlag-200');
    await page.getByTestId('dialog-ok').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('article-match-dialog')).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});
