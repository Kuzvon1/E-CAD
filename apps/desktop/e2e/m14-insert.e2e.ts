/**
 * M14 T5: `Einfügen › Gerät …` mit der Maus (B1), Rest später aus der Geräteliste, Ziehen einer bestimmten Funktion,
 * Hilfskontaktblock (B2), Artikel ohne Funktionen, abweichende Projektkopie, freigegebene Revision, Menüzustand.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  computeCrossReferences,
  computeDeviceOccupancy,
  createDocumentState,
  getArticleFunctionTemplate,
} from '@ecad/core';
import type {
  ArticleData,
  ArticleFunctionTemplateId,
  DocumentState,
  EntityId,
  SymbolInstanceObject,
} from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  stubSavePath,
  waitForRender,
} from './helpers';

const Shots = process.env['ECAD_M14_SHOTS'];

function article(orderNumber: string, over: Partial<ArticleData> = {}): ArticleData {
  return {
    manufacturer: 'Beispiel AG',
    orderNumber,
    typeDesignation: '',
    description: `Prüfling ${orderNumber}`,
    category: '',
    unit: 'piece',
    price: null,
    dimensions: { width: null, height: null, depth: null },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories: [],
    properties: {},
    ...over,
  };
}
const fromTemplate = (orderNumber: string, id: ArticleFunctionTemplateId, description: string) =>
  article(orderNumber, { functions: getArticleFunctionTemplate(id), description });

const Library: readonly ArticleData[] = [
  fromTemplate('S-100', 'contactor3pNoNc', 'Schütz, dreipolig, 1S 1Ö'),
  fromTemplate('H-400', 'auxContactor4No', 'Hilfsschütz, 4S'),
  fromTemplate('B-200', 'auxBlock2No', 'Hilfskontaktblock, 2S'),
  article('O-900', { description: 'Gerät ohne Angaben' }),
];

interface Session {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly state: () => Promise<DocumentState>;
}

async function upsert(page: Page, articles: readonly ArticleData[]): Promise<void> {
  const done = await page.evaluate(
    async (list) => (await window.ecad.articles.upsert(list, 'addAndUpdate')).ok,
    articles,
  );
  expect(done).toBe(true);
}

async function start(run: (session: Session) => Promise<void>): Promise<void> {
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await upsert(page, Library);
    const state = async (): Promise<DocumentState> => {
      const snapshot = await page.evaluate(async () => {
        const result = await window.ecad.document.getSnapshot();
        return result.ok ? result.value : null;
      });
      if (snapshot === null) throw new Error('getSnapshot');
      const created = createDocumentState(snapshot);
      if (!created.ok) throw new Error(created.error.code);
      return created.value;
    };
    await run({ app, page, state });
  } finally {
    await closeApp(app);
  }
}

async function shot(page: Page, name: string): Promise<void> {
  if (Shots !== undefined) await page.screenshot({ path: join(Shots, `${name}.png`) });
}

async function chooseDevice({ app, page }: Session, orderNumber: string): Promise<void> {
  await clickMenu(app, 'insert.device');
  const dialog = page.getByTestId('device-insert-dialog');
  await dialog.getByTestId('device-insert-search').fill(orderNumber);
  await dialog.locator(`[data-order-number="${orderNumber}"]`).click();
}

async function insertDevice(session: Session, orderNumber: string): Promise<void> {
  await chooseDevice(session, orderNumber);
  await session.page.getByTestId('dialog-ok').click();
  await expect(session.page.getByTestId('device-insert-dialog')).toBeHidden();
}

async function click(page: Page, x: number, y: number): Promise<void> {
  const at = await pagePoint(page, x, y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
}

/** Regeln, die den Vorrat mit dem Gezeichneten vergleichen. */
const StockRules = [
  'article.contactsExceeded',
  'article.connectionNameUnknown',
  'article.contactKindMismatch',
  'article.duplicateConnectionName',
];
const finding = (page: Page, code: string) =>
  page.locator(`[data-testid=rule-message][data-code="${code}"]`);

/** Zeilen der Stückliste aus dem Berichtsfenster, die einen Artikel des Prüflings nennen. */
async function bomLines({ app, page }: Session): Promise<string[]> {
  const file = join(mkdtempSync(join(tmpdir(), 'ecad-m14bom-')), 'stueckliste.csv');
  await clickMenu(app, 'reports.show');
  const window = page.getByTestId('report-window');
  await expect(window).toBeVisible();
  await page.getByTestId('report-kind').selectOption('billOfMaterials');
  await expect(page.getByTestId('report-page-title')).toHaveAttribute('data-page-count', /[1-9]/);
  await stubSavePath(app, file);
  const before = Number(await window.getAttribute('data-export-seq'));
  await page.getByTestId('report-export-csv').click();
  await expect(window).toHaveAttribute('data-export-seq', String(before + 1));
  await page.getByTestId('report-close').click();
  const lines = readFileSync(file, 'latin1').split(/\r?\n/);
  return lines.filter((line) => line.includes('Beispiel AG'));
}

const objects = (page: Page, count: number): Promise<void> =>
  expect(page.getByTestId('status-objects')).toHaveText(`Objekte: ${String(count)}`);

const symbolsOf = (state: DocumentState): SymbolInstanceObject[] =>
  [...state.pageObjects.values()]
    .filter((o): o is SymbolInstanceObject => o.kind === 'symbol')
    .sort((a, b) => a.position.x - b.position.x);

const namesOf = (state: DocumentState): string[] =>
  symbolsOf(state).map((o) =>
    (state.projectSymbols.get(o.symbolId)?.definition.connections ?? [])
      .map((c) => o.connectionNames[c.id] ?? c.defaultName)
      .join('/'),
  );

const firstDevice = (state: DocumentState): EntityId => [...state.devices.keys()][0] ?? '';

async function openDevice(page: Page): Promise<void> {
  await page.getByTestId('tab-devices').click();
  const row = page.getByTestId('device-row').first();
  if ((await row.getAttribute('aria-expanded')) === 'false') {
    await row.click();
    await page.keyboard.press('ArrowRight');
  }
}

async function dragFunction(page: Page, names: string, x: number, y: number): Promise<void> {
  const canvas = page.getByTestId('overlay-canvas');
  const box = await canvas.boundingBox();
  if (box === null) throw new Error('canvas');
  const at = await pagePoint(page, x, y);
  await page
    .locator(`[data-testid=device-free-function][data-names="${names}"]`)
    .dragTo(canvas, { targetPosition: { x: at.x - box.x, y: at.y - box.y } });
}

test('B1: Schütz einfügen, alle Funktionen nacheinander, Querverweise, Stückliste, ein Undo je Klick', async () => {
  test.setTimeout(180_000);
  await start(async (session) => {
    const { app, page, state } = session;
    await chooseDevice(session, 'S-100');
    await expect(page.getByTestId('device-insert-functions').locator('li')).toHaveText([
      'Schützspule A1/A2 – zuerst',
      'Hauptkontakt (Schließer) 1/2 3/4 5/6',
      'Schließer 13/14',
      'Öffner 21/22',
    ]);
    await shot(page, 'b1-dialog');
    await page.getByTestId('dialog-ok').click();
    const status = page.getByTestId('status-function');
    await expect(status).toHaveText('Nächste Funktion: Schützspule A1/A2 (noch 4)');
    await click(page, 100, 200);
    await expect(status).toHaveText(
      'Nächste Funktion: Hauptkontakt (Schließer) 1/2 3/4 5/6 (noch 3)',
    );
    const hover = await pagePoint(page, 150, 100);
    await page.mouse.move(hover.x, hover.y);
    await shot(page, 'b1-folge');
    await click(page, 160, 100);
    await click(page, 220, 100);
    await expect(status).toHaveText('Nächste Funktion: Öffner 21/22 (noch 1)');
    await click(page, 280, 100);
    await expect(status).toHaveCount(0);
    await expect(page.getByTestId('message')).toHaveText(
      'Alle Funktionen des Geräts sind gezeichnet.',
    );
    await objects(page, 4);
    await openDevice(page);
    await expect(page.getByTestId('device-representation').locator('.function-names')).toHaveText([
      'A1/A2',
      '1/2 3/4 5/6',
      '13/14',
      '21/22',
    ]);
    await shot(page, 'b1-fertig');

    const done = await state();
    expect(done.devices.size).toBe(1);
    expect(namesOf(done)).toEqual(['A1/A2', '1/2/3/4/5/6', '13/14', '21/22']);
    const main = symbolsOf(done).find((o) => o.role === 'main');
    const mirror = computeCrossReferences(done).getObjectReferences(main?.id ?? '')?.contactMirror;
    const mirrored = [mirror?.main.no, mirror?.auxiliary.no, mirror?.auxiliary.nc].map((list) =>
      list?.map((entry) => entry.connectionNames.join('/')),
    );
    expect(mirrored).toEqual([['1/2', '3/4', '5/6'], ['13/14'], ['21/22']]);
    // Stückliste: genau ein Artikel, ohne Handeingabe zugeordnet
    expect([...done.articleAssignments.values()].map((a) => a.quantity)).toEqual([1000]);
    expect([...done.articles.values()].map((a) => a.orderNumber)).toEqual(['S-100']);

    // … und so steht sie im Bericht
    expect(await bomLines(session)).toEqual([expect.stringContaining('S-100')]);
    await clickMenu(app, 'tools.checkProject');
    await expect(page.getByTestId('rule-check-panel')).toBeVisible();
    for (const code of ['device.duplicateConnectionName', ...StockRules]) {
      await expect(finding(page, code), code).toHaveCount(0);
    }
    await page.getByTestId('rule-close').click();

    for (const left of [3, 2, 1, 0]) {
      await clickMenu(app, 'edit.undo');
      await objects(page, left);
    }
    expect((await state()).devices.size).toBe(0);
  });
});

test('Esc in der Folge, 33/34 ziehen, Rest aus der Liste, danach Speichern', async () => {
  test.setTimeout(180_000);
  await start(async (session) => {
    const { app, page, state } = session;
    await insertDevice(session, 'H-400');
    await click(page, 100, 200);
    await click(page, 140, 100);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-function')).toHaveCount(0);
    await objects(page, 2);

    await openDevice(page);
    await expect(page.getByTestId('device-free-function')).toHaveCount(3);
    await shot(page, 'liste-frei');
    await dragFunction(page, '33/34', 180, 100);
    await objects(page, 3);
    expect(namesOf(await state())).toEqual(['A1/A2', '13/14', '33/34']);
    await expect(page.getByTestId('device-free-function')).toHaveCount(2);
    await clickMenu(app, 'edit.undo');
    await objects(page, 2);
    await clickMenu(app, 'edit.redo');
    await objects(page, 3);

    // Rest über das Kontextmenü
    await page.getByTestId('device-row').first().click({ button: 'right' });
    await page.getByTestId('context-item-placeRemaining').click();
    await expect(page.getByTestId('status-function')).toContainText('23/24 (noch 2)');
    await page.getByTestId('status-skip-rest').click();
    await expect(page.getByTestId('status-function')).toHaveCount(0);
    // Eingabetaste auf der Zeile
    await page.locator('[data-names="43/44"]').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('status-function')).toContainText('43/44');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await objects(page, 4);
    await dragFunction(page, '23/24', 260, 100);
    await objects(page, 5);
    await expect(page.getByTestId('device-free-function')).toHaveCount(0);
    expect(namesOf(await state()).sort()).toEqual(['13/14', '23/24', '33/34', '43/44', 'A1/A2']);

    const file = join(mkdtempSync(join(tmpdir(), 'ecad-m14-')), 'geraet.ecad');
    await stubSavePath(app, file);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('geraet.ecad');
    await expect(page.getByTestId('status-dirty')).toHaveCount(0);
  });
});

test('B2: Hilfskontaktblock dazu ergibt genau zwei freie Schließer, der dritte ist zu viel', async () => {
  test.setTimeout(180_000);
  await start(async (session) => {
    const { app, page, state } = session;
    await insertDevice(session, 'S-100');
    for (const x of [100, 160, 220, 280]) await click(page, x, 100);
    await objects(page, 4);

    // Vorschlag und Tausch: nur bei genau einem passenden Gerät
    const enabled = async () => [
      (await menuItem(app, 'tools.suggestArticle'))?.enabled,
      (await menuItem(app, 'tools.swapArticle'))?.enabled,
    ];
    await expect.poll(enabled).toEqual([false, false]);
    await clickMenu(app, 'edit.selectAll');
    await expect.poll(enabled).toEqual([true, true]);

    await clickMenu(app, 'tools.assignArticles');
    await page.getByTestId('assign-search').fill('B-200');
    await page.locator('[data-testid=assign-row][data-order-number="B-200"]').click();
    await page.getByTestId('dialog-ok').click();
    await openDevice(page);
    const free = page.getByTestId('device-free-function');
    await expect(free).toHaveCount(2);
    await expect(free.nth(0)).toHaveAttribute('data-names', '53/54');
    await expect(free.nth(1)).toHaveAttribute('data-names', '63/64');
    await dragFunction(page, '63/64', 180, 200);
    await dragFunction(page, '53/54', 220, 200);
    await objects(page, 6);
    await expect(free).toHaveCount(0);

    await page.getByTestId('device-row').first().click({ button: 'right' });
    await page.getByTestId('context-item-place').click();
    await page.getByTestId('library-search').fill('Schließer');
    await page.locator('[data-testid=library-symbol][data-symbol-key="contact.no"]').dblclick();
    await click(page, 260, 200);
    await page.keyboard.press('Escape');
    await objects(page, 7);
    const after = await state();
    const drawn = computeDeviceOccupancy(after, firstDevice(after))?.drawn ?? [];
    const statuses = drawn.map((d) => d.status);
    expect(statuses.filter((s) => s === 'exceeded')).toHaveLength(1);
    expect(statuses.filter((s) => s === 'matched')).toHaveLength(statuses.length - 1);

    // Die Prüfung meldet genau diesen Kontakt, die Stückliste nennt beide Artikel
    await clickMenu(app, 'tools.checkProject');
    await expect(finding(page, 'article.contactsExceeded')).toHaveCount(1);
    await expect(finding(page, 'article.contactsExceeded')).toContainText('-K1');
    await page.getByTestId('rule-close').click();
    const lines = await bomLines(session);
    expect(lines).toHaveLength(2);
    expect(lines.join()).toContain('S-100');
    expect(lines.join()).toContain('B-200');

    // Zwei Geräte gewählt: ausgegraut
    await insertDevice(session, 'H-400');
    await click(page, 340, 200);
    await page.keyboard.press('Escape');
    await clickMenu(app, 'edit.selectAll');
    await expect.poll(enabled).toEqual([false, false]);
  });
});

test('Artikel ohne Funktionen, abweichende Projektkopie, freigegebene Revision', async () => {
  test.setTimeout(240_000);
  await start(async (session) => {
    const { app, page, state } = session;
    // Ohne Angabe: Symbol selbst wählen, der Artikel hängt daran
    await chooseDevice(session, 'O-900');
    await expect(page.getByTestId('device-insert-no-main')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await page.getByTestId('library-search').fill('Leuchtmelder');
    await page.getByTestId('library-symbol').first().dblclick();
    await click(page, 60, 100);
    await objects(page, 1);
    await click(page, 60, 140);
    await objects(page, 1);
    let now = await state();
    expect([...now.articleAssignments.values()].map((a) => a.owner.id)).toEqual([firstDevice(now)]);

    // Der Stamm weicht inzwischen ab: Ergänzt werden nur die fehlenden Funktionen
    await upsert(page, [
      article('O-900', {
        description: 'im Stamm geändert',
        functions: getArticleFunctionTemplate('auxBlockNoNc'),
      }),
    ]);
    await chooseDevice(session, 'O-900');
    await expect(page.getByTestId('device-insert-different')).toBeVisible();
    await expect(page.getByTestId('device-insert-adds')).toBeVisible();
    await shot(page, 'abweichend');
    await page.getByTestId('dialog-ok').click();
    await click(page, 100, 100);
    await click(page, 140, 100);
    await objects(page, 3);
    now = await state();
    const [copy] = [...now.articles.values()];
    expect(copy?.description).toBe('Gerät ohne Angaben');
    expect(copy?.functions).toHaveLength(2);
    expect(namesOf(now).slice(1)).toEqual(['53/54', '61/62']);

    // Freigeben, dann einfügen: Rückfrage, Nachholen, Folge läuft weiter
    await clickMenu(app, 'tools.manageRevisions');
    const window = page.getByTestId('revision-window');
    await window.getByTestId('revision-new').click();
    await page.getByTestId('revision-start').getByTestId('revision-description').press('Enter');
    await page.getByTestId('revision-release').click();
    const release = page.getByTestId('release-dialog');
    await expect(release.getByTestId('revision-page').first()).toBeVisible();
    await release.getByTestId('sign-name').fill('Anwender');
    await release.getByTestId('sign-name').press('Enter');
    await expect(release).toBeHidden();
    await page.keyboard.press('Escape');
    await insertDevice(session, 'S-100');
    await click(page, 200, 200);
    const prompt = page.getByTestId('revision-prompt');
    await expect(prompt).toBeVisible();
    await objects(page, 3);
    await prompt.getByTestId('revision-description').fill('Schütz ergänzt');
    await prompt.getByTestId('revision-description').press('Enter');
    await expect(prompt).toBeHidden();
    await objects(page, 4);
    await expect(page.getByTestId('status-function')).toContainText('(noch 3)');
    for (const x of [240, 290, 340]) await click(page, x, 200);
    await objects(page, 7);
    await expect(page.getByTestId('status-function')).toHaveCount(0);
    expect((await state()).devices.size).toBe(3);
  });
});
