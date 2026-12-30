import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type {
  ChangeSet,
  DocumentSnapshot,
  DocumentState,
  EntityChange,
  Logger,
} from '@ecad/core/contracts';
import { buildXlsxFile } from '../test/xlsxFile';
import {
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  setContentSize,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

/**
 * M6 E2E G1 (docs/plans/M6.md, T10): Projekt „Förderband“ öffnen → Import einer im Test erzeugten XLSX-Datei
 * (10 Zeilen, 1 fehlerhaft → Fehlerliste) → Stamm zeigt 9 → Suche „Schütz“ → -K1 zuordnen (Zubehör kommt mit)
 * → Eigenschaften zeigen 2 Artikel → Menge ändern → Undo → Speichern/Öffnen → unverändert; CSV-Import
 * (Windows-1252); Datenblatt-Link: `javascript:` wird abgelehnt, https nur nach Rückfrage geöffnet.
 *
 * Voraussetzung: `renderer/App.tsx` hängt den `ArticleHost` ein (Zeile aus der T10-Übergabe). Die Fenster
 * öffnen die Menübefehle `manageArticleLibrary`/`assignArticles` (Menüeinträge bringt T11), die der Test wie
 * das Menü über `editor:menu-command` schickt.
 */

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

async function sendMenuCommand(app: ElectronApplication, command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, cmd) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('editor:menu-command', { command: cmd });
  }, command);
}

/** Alle Entitäten des Beispielprojekts als ein ChangeSet gegen ein neues Projekt. */
function insertAll(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  const kinds = [
    ['structureNode', 'structureNodes'],
    ['page', 'pages'],
    ['projectSymbol', 'projectSymbols'],
    ['device', 'devices'],
    ['potential', 'potentials'],
    ['terminalType', 'terminalTypes'],
    ['terminalStrip', 'terminalStrips'],
    ['stripEntry', 'stripEntries'],
    ['terminalBridge', 'terminalBridges'],
    ['cableType', 'cableTypes'],
    ['cable', 'cables'],
    ['cableCore', 'cableCores'],
    ['pageObject', 'pageObjects'],
  ] as const;
  for (const [kind, key] of kinds) {
    const existing = new Set((base[key] as readonly { id: string }[]).map((e) => e.id));
    for (const e of target[key] as readonly { id: string }[]) {
      if (!existing.has(e.id)) {
        changes.push({ kind, id: e.id, before: null, after: e } as EntityChange);
      }
    }
  }
  const targetPages = new Set(target.pages.map((p) => p.id));
  for (const p of base.pages) {
    if (!targetPages.has(p.id)) changes.push({ kind: 'page', id: p.id, before: p, after: null });
  }
  return { changes };
}

/** Erzeugt `foerderband.ecad` (Beispielprojekt M5, ohne Artikel) per `@ecad/db`. */
async function createFoerderbandFile(dir: string): Promise<string> {
  const { createProjectStore } = await import('@ecad/db');
  const { buildGoldenTerminalCableDocument } = await import('@ecad/core/test-support');
  const store = createProjectStore({
    workDir: join(dir, 'working'),
    appVersion: '0.0.0',
    logger: silent,
  });
  const created = await store.createNew({ name: 'Förderband' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const base = await session.loadDocument();
  if (!base.ok) throw new Error('loadDocument failed');
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet: insertAll(base.value, buildGoldenTerminalCableDocument()),
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${JSON.stringify(applied.error)}`);
  const file = join(dir, 'foerderband.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error('saveAs failed');
  await session.close();
  return file;
}

async function stateOfFile(path: string): Promise<DocumentState> {
  const { createProjectStore } = await import('@ecad/db');
  const { createDocumentState } = await import('@ecad/core');
  const store = createProjectStore({
    workDir: mkdtempSync(join(tmpdir(), 'ecad-m6-work-')),
    appVersion: '0.0.0',
    logger: silent,
  });
  const opened = await store.open(path);
  if (!opened.ok) throw new Error(`open failed: ${opened.error.code}`);
  const snapshot = await opened.value.session.loadDocument();
  if (!snapshot.ok) throw new Error('loadDocument failed');
  const state = createDocumentState(snapshot.value);
  await opened.value.session.close();
  if (!state.ok) throw new Error('state failed');
  return state.value;
}

const Header = ['Hersteller', 'Bestellnummer', 'Typ', 'Bezeichnung', 'Preis', 'Zubehör'];
/** 10 Zeilen, Zeile 11 der Datei ohne Bestellnummer (Fehlerliste). Alle Daten frei erfunden. */
const Rows: (string | number | null)[][] = [
  ['Beispiel AG', 'S-100', 'Typ S1', 'Schütz 24 V DC', '12,50', 'Z-100'],
  ['Beispiel AG', 'S-101', 'Typ S2', 'Schütz 230 V AC', '14,00', null],
  ['Beispiel AG', 'Z-100', 'Typ Z', 'Hilfskontaktblock', '3,20', null],
  ['Beispiel AG', 'T-200', 'Typ T', 'Taster grün', '5,40', null],
  ['Beispiel AG', 'T-201', 'Typ T', 'Taster rot', '5,40', null],
  ['Beispiel AG', 'L-300', 'Typ L', 'Meldeleuchte', 7.9, null],
  ['Beispiel AG', 'L-301', 'Typ L', 'Meldeleuchte gelb', 7.9, null],
  ['Beispiel AG', 'R-400', 'Typ R', 'Relais 1 Wechsler', '8,10', null],
  ['Beispiel AG', 'R-401', 'Typ R', 'Relais 2 Wechsler', '9,60', null],
  ['Beispiel AG', null, 'Typ X', 'ohne Bestellnummer', '1,00', null],
];

/** Wählt die Hauptkontakte -K1 (Seite 1, Ursprung bei 32/96 mm): Trefferpunkte um den Ursprung probieren. */
async function selectK1Main(page: Page): Promise<void> {
  const title = page.getByTestId('property-title');
  for (const [dx, dy] of [
    [0, 0],
    [0, 4],
    [0, 8],
    [0, 12],
    [-4, 8],
    [4, 8],
    [0, -4],
    [6, 6],
    [-6, 6],
  ] as const) {
    await clickPage(page, 32 + dx, 96 + dy);
    const text = (await title.textContent({ timeout: 1_000 }).catch(() => '')) ?? '';
    if (/Betriebsmittel|Symbol/.test(text)) return;
  }
  throw new Error('-K1 nicht auswählbar');
}

const assignmentIds = async (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="prop-article."]')]
      .map((el) => el.getAttribute('data-testid') ?? '')
      .filter((id) => id.endsWith('.name')),
  );

test('M6 G1: Artikelstamm – Import, Zuordnung mit Zubehör, Menge, Undo, Speichern/Öffnen, CSV, Datenblatt', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m6g1-'));
  const project = await createFoerderbandFile(dir);
  const xlsx = join(dir, 'artikel.xlsx');
  writeFileSync(xlsx, buildXlsxFile([{ name: 'Artikel', rows: [Header, ...Rows] }]));
  // CSV mit Windows-1252 (Umlaute als Einzelbytes), Semikolon, Dezimalkomma
  const csv = join(dir, 'weitere.csv');
  writeFileSync(
    csv,
    Buffer.from(
      'Hersteller;Bestellnummer;Bezeichnung;Preis\r\nBeispiel AG;K-500;Kühlkörper groß;21,00\r\nBeispiel AG;K-501;Lüfter klein;4,75\r\n',
      'latin1',
    ),
  );

  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, project);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('foerderband.ecad');
    await waitForRender(page);

    // --- Import XLSX ---------------------------------------------------------------------------
    await sendMenuCommand(app, 'manageArticleLibrary');
    await expect(page.getByTestId('article-library-window')).toBeVisible();
    await expect(page.getByTestId('article-count')).toHaveText('0 von 0 Artikeln');
    await page.getByTestId('article-import').click();
    await stubOpenPath(app, xlsx);
    await page.getByTestId('dialog-ok').click(); // „Datei wählen …“
    await expect(page.getByTestId('article-import-file')).toContainText('artikel.xlsx');
    await expect(page.getByTestId('article-import-col-orderNumber')).toHaveValue('1');
    await expect(page.getByTestId('article-import-summary')).toHaveText(
      '9 gültige Artikel, 1 fehlerhafte Zeilen, 0 davon schon im Stamm.',
    );
    const errors = page.getByTestId('article-import-errors').locator('li');
    await expect(errors).toHaveCount(1);
    await expect(errors.first()).toContainText('Zeile 11');
    await expect(errors.first()).toContainText('Bestellnummer fehlt');
    await page.getByTestId('dialog-ok').click(); // „Importieren“
    await expect(page.getByTestId('article-import-result')).toContainText('9 neu');
    await page.getByTestId('dialog-cancel').click(); // „Schließen“
    await expect(page.getByTestId('article-count')).toHaveText('9 von 9 Artikeln');

    // --- Suche ---------------------------------------------------------------------------------
    await page.getByTestId('article-search').fill('Schütz');
    await expect(page.getByTestId('article-row')).toHaveCount(2);
    await page.getByTestId('article-search').fill('');
    await expect(page.getByTestId('article-row')).toHaveCount(9);

    // --- Import CSV (Windows-1252) ---------------------------------------------------------------
    await page.getByTestId('article-import').click();
    await stubOpenPath(app, csv);
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-import-file')).toContainText('weitere.csv');
    await expect(page.getByText('Windows-1252')).toBeVisible();
    await expect(page.getByTestId('article-import-summary')).toContainText('2 gültige Artikel');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-import-result')).toContainText('2 neu');
    await page.getByTestId('dialog-cancel').click();
    await page.getByTestId('article-search').fill('Kühlkörper');
    await expect(page.getByTestId('article-row')).toHaveCount(1);
    await page.getByTestId('article-search').fill('');
    await expect(page.getByTestId('article-count')).toHaveText('11 von 11 Artikeln');

    // --- Bearbeiten: Datenblatt-Link ---------------------------------------------------------------
    await page.getByTestId('article-search').fill('S-100');
    await expect(page.getByTestId('article-row')).toHaveCount(1);
    await page.getByTestId('article-row').first().click();
    await page.getByTestId('article-edit').click();
    await page.getByTestId('article-field-datasheetUrl').fill('javascript:alert(1)');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('dialog-error')).toBeVisible();
    await page.getByTestId('article-field-datasheetUrl').fill('https://example.invalid/s-100.pdf');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('article-message')).toHaveText('Artikel gespeichert.');
    await expect(page.getByTestId('article-row')).toHaveCount(1);
    // Öffnen nur nach Rückfrage: erst abbrechen, dann bestätigen
    await app.evaluate(({ dialog, shell }) => {
      const g = globalThis as unknown as { __opened: string[]; __ask: number };
      g.__opened = [];
      g.__ask = 1;
      dialog.showMessageBox = () => Promise.resolve({ response: g.__ask, checkboxChecked: false });
      shell.openExternal = (url: string) => {
        g.__opened.push(url);
        return Promise.resolve();
      };
    });
    // Liste lädt nach dem Speichern neu: Auswahl wiederholen, bis die aktuelle Zeile (mit Link) gewählt ist
    await expect(async () => {
      await page.getByTestId('article-row').first().click();
      await expect(page.getByTestId('article-datasheet')).toBeEnabled({ timeout: 500 });
    }).toPass();
    await page.getByTestId('article-datasheet').click();
    await expect
      .poll(() =>
        app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened.length),
      )
      .toBe(0);
    await app.evaluate(() => {
      (globalThis as unknown as { __ask: number }).__ask = 0;
    });
    await page.getByTestId('article-datasheet').click();
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened))
      .toEqual(['https://example.invalid/s-100.pdf']);
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByTestId('article-library-window')).toHaveCount(0);

    // --- -K1 zuordnen -----------------------------------------------------------------------------
    await selectK1Main(page);
    await sendMenuCommand(app, 'assignArticles');
    await expect(page.getByTestId('assign-article-dialog')).toBeVisible();
    await page.getByTestId('assign-search').fill('Schütz 24');
    await expect(page.getByTestId('assign-row')).toHaveCount(1);
    await page.getByTestId('assign-row').click();
    await expect(page.getByTestId('assign-accessories')).toContainText('1 Artikel');
    await expect(page.getByTestId('assign-copy-note')).toContainText('Kopie');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('assign-article-dialog')).toHaveCount(0);

    // Eigenschaften zeigen 2 Artikel (Hauptartikel + Zubehör)
    await expect.poll(() => assignmentIds(page)).toHaveLength(2);
    const [mainName, accessoryName] = await assignmentIds(page);
    expect(mainName).toBeDefined();
    await expect(page.getByTestId(mainName ?? '')).toHaveValue(/S-100/);
    await expect(page.getByTestId(accessoryName ?? '')).toHaveValue(/Z-100/);
    const quantityKey = (mainName ?? '').replace(/\.name$/, '.quantity');
    const quantity = page.getByTestId(quantityKey);
    await expect(quantity).toHaveValue('1');

    // Menge ändern → Undo
    await quantity.fill('3');
    await quantity.press('Enter');
    await expect(quantity).toHaveValue('3');
    await clickMenu(app, 'edit.undo');
    await expect(quantity).toHaveValue('1');

    // Menge erneut ändern, Speichern, App neu öffnen → unverändert
    await quantity.fill('2');
    await quantity.press('Enter');
    await expect(quantity).toHaveValue('2');
    await stubSavePath(app, project);
    await clickMenu(app, 'file.save');
    await expect(page.getByTestId('status-state')).toHaveText('Gespeichert');
    const saved = await stateOfFile(project);
    expect(saved.articles.size).toBe(2);
    expect([...saved.articles.values()].map((a) => a.orderNumber).sort()).toEqual([
      'S-100',
      'Z-100',
    ]);
    expect(saved.articleAssignments.size).toBe(1);
    expect([...saved.articleAssignments.values()][0]?.quantity).toBe(2000);

    await clickMenu(app, 'file.close');
    await stubOpenPath(app, project);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('foerderband.ecad');
    await waitForRender(page);
    await selectK1Main(page);
    await expect.poll(() => assignmentIds(page)).toHaveLength(2);
    await expect(page.getByTestId(quantityKey)).toHaveValue('2');

    // --- Projektartikel: Abgleich mit dem Stamm ---------------------------------------------------
    // Stamm nachträglich ändern (Beschreibung von S-100) → im Projekt „abweichend“
    await page.evaluate(async () => {
      const found = await window.ecad.articles.search({ text: 'S-100', offset: 0, limit: 5 });
      if (!found.ok) throw new Error('search');
      const rec = found.value.items[0];
      if (rec === undefined) throw new Error('S-100 fehlt');
      const { libraryId: _id, modifiedAt: _at, ...data } = rec;
      const done = await window.ecad.articles.upsert(
        [{ ...data, description: 'Schütz 24 V DC, neu' }],
        'addAndUpdate',
      );
      if (!done.ok) throw new Error('upsert');
    });
    await sendMenuCommand(app, 'manageProjectArticles');
    await expect(page.getByTestId('project-articles-window')).toBeVisible();
    await expect(page.getByTestId('project-article-row')).toHaveCount(2);
    // S-100 wurde im Stamm um den Datenblatt-Link ergänzt → weicht ab; Z-100 gleich
    await expect(
      page.locator('[data-testid=project-article-row][data-order-number="S-100"]'),
    ).toHaveAttribute('data-status', 'changed');
    await expect(
      page.locator('[data-testid=project-article-row][data-order-number="Z-100"]'),
    ).toHaveAttribute('data-status', 'equal');
    await page.getByTestId('project-articles-update-all').click();
    await expect(page.getByTestId('project-articles-message')).toContainText('1 Projektartikel');
    await expect(
      page.locator('[data-testid=project-article-row][data-order-number="S-100"]'),
    ).toHaveAttribute('data-status', 'equal');
    await page.getByTestId('dialog-cancel').click();
  } finally {
    await closeApp(app);
  }
});

test('M6: CSV-Dialekt bleibt über settings:get/-set erhalten, report-preferences entfernt', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'ecad-m6-set-'));
  const first = await launchApp(userData);
  try {
    const before = await first.page.evaluate(() => window.ecad.settings.get());
    expect(before).toMatchObject({
      ok: true,
      value: { csvDialect: 'excelDe', articleLibraryPath: null },
    });
    const set = await first.page.evaluate(() => window.ecad.setCsvDialect('rfc4180'));
    expect(set).toMatchObject({ ok: true, value: { csvDialect: 'rfc4180' } });
    const rejected = await first.page.evaluate(() =>
      window.ecad.setCsvDialect('tsv' as unknown as 'rfc4180'),
    );
    expect(rejected).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    const gone = await first.app.evaluate(({ ipcMain }) => {
      // Kanal ist nicht mehr registriert
      return (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers.has(
        'report-preferences:get',
      );
    });
    expect(gone).toBe(false);
  } finally {
    await closeApp(first.app);
  }
  const second = await launchApp(userData);
  try {
    const after = await second.page.evaluate(() => window.ecad.settings.get());
    expect(after).toMatchObject({ ok: true, value: { csvDialect: 'rfc4180' } });
  } finally {
    await closeApp(second.app);
  }
});

test('M6 G3: Berichtsvorlage exportieren (*.ecadreport.json) und in ein anderes Projekt importieren', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m6g3t-'));
  const a = await createFoerderbandFile(dir);
  const dirB = mkdtempSync(join(tmpdir(), 'ecad-m6g3t-b-'));
  const b = await createFoerderbandFile(dirB);
  const exported = join(dir, 'meine.ecadreport.json');
  const { app, page } = await launchApp();
  const openProject = async (file: string): Promise<void> => {
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('foerderband.ecad');
    await waitForRender(page);
  };
  const headers = async (): Promise<string[]> =>
    page.locator('[data-testid=template-preview] th').allTextContents();
  try {
    await setContentSize(app, 1600, 1000);
    await openProject(a);
    await clickMenu(app, 'reports.manageTemplates');
    await expect(page.getByTestId('report-template-editor')).toBeVisible();
    await page.getByTestId('template-column-visible').first().uncheck();
    await page.getByTestId('template-name').fill('Exportvorlage');
    await page.getByTestId('template-save').click();
    await expect(page.getByTestId('template-notice')).toBeVisible();
    const expected = await headers();
    await stubSavePath(app, exported);
    await page.getByTestId('template-export').click();
    await expect.poll(() => existsSync(exported)).toBe(true);
    const file = JSON.parse(readFileSync(exported, 'utf8')) as { format: string; name: string };
    expect(file.name).toBe('Exportvorlage');
    expect(file.format).toBe('ecad-studio.report-template');
    await page.getByTestId('dialog-cancel').click();

    await stubMessageBox(app, 1); // Rückfrage „Ungespeicherte Änderungen“: verwerfen
    await openProject(b);
    await clickMenu(app, 'reports.manageTemplates');
    await expect(page.getByTestId('report-template-editor')).toBeVisible();
    await stubOpenPath(app, exported);
    await page.getByTestId('template-import').click();
    await expect(page.getByTestId('template-source')).toContainText('Exportvorlage');
    expect(await headers()).toEqual(expected);
    await page.getByTestId('dialog-cancel').click();
  } finally {
    await closeApp(app);
  }
});

/** Menge der Stücklistenzeile mit dieser Bestellnummer im Berichtsfenster (CSV-Export, excelDe). */
async function bomQuantity(
  app: ElectronApplication,
  page: Page,
  path: string,
  orderNumber: string,
): Promise<number | null> {
  await sendMenuCommand(app, 'showReports');
  const win = page.getByTestId('report-window');
  await expect(win).toBeVisible();
  await page.getByTestId('report-kind').selectOption('billOfMaterials');
  await expect(page.getByTestId('report-page-title')).toHaveAttribute('data-page-count', /[1-9]/);
  await stubSavePath(app, path);
  const before = Number(await win.getAttribute('data-export-seq'));
  await page.getByTestId('report-export-csv').click();
  await expect(win).toHaveAttribute('data-export-seq', String(before + 1));
  await page.getByTestId('report-close').click();
  const line = readFileSync(path)
    .toString('latin1')
    .split(/\r?\n/)
    .find((l) => l.includes(orderNumber));
  if (line === undefined) return null;
  const quantity = line
    .split(';')
    .map((f) => f.replace(',', '.'))
    .find((f, i) => i > 0 && /^\d+(\.\d+)?$/.test(f));
  return Number(quantity);
}

/** Im offenen Dialog „Artikel zuordnen“ den Artikel des Stamms wählen und bestätigen. */
async function assignFromDialog(page: Page, orderNumber: string): Promise<void> {
  const dialog = page.getByTestId('assign-article-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByTestId('assign-search').fill(orderNumber);
  await expect(dialog.getByTestId('assign-row')).toHaveCount(1);
  await dialog.getByTestId('assign-row').click();
  await dialog.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
}

test('M6: Zuordnen aus dem Eigenschaftenfenster und am Klemmentyp ändert die Stückliste; Artikel-Befund öffnet Projektartikel', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m6assign-'));
  const project = await createFoerderbandFile(dir);
  const fixture = await stateOfFile(project);
  const TypeName = 'Durchgangsklemme 4 mm²';
  const type = [...fixture.terminalTypes.values()].find((t) => t.name === TypeName);
  const terminals = [...fixture.stripEntries.values()].filter(
    (e) => e.kind === 'terminal' && e.terminalTypeId === type?.id,
  ).length;
  expect(terminals).toBeGreaterThan(1);

  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, project);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('foerderband.ecad');
    await waitForRender(page);
    await page.evaluate(async () => {
      const article = (orderNumber: string, description: string) => ({
        manufacturer: 'Beispiel AG',
        orderNumber,
        typeDesignation: '',
        description,
        category: '',
        unit: 'piece' as const,
        price: null,
        dimensions: { width: null, height: null, depth: null },
        datasheetUrl: '',
        eclassCode: '',
        eclassVersion: '',
        accessories: [],
        properties: {},
      });
      const done = await window.ecad.articles.upsert(
        [article('S-100', 'Schütz'), article('KL-4', 'Klemme 4 mm²')],
        'addAndUpdate',
      );
      if (!done.ok) throw new Error('upsert');
    });

    // --- Eigenschaftenfenster: -K1 -----------------------------------------------------------------
    await selectK1Main(page);
    await page.getByTestId('property-panel').getByTestId('assign-article-button').click();
    await assignFromDialog(page, 'S-100');
    await expect.poll(() => assignmentIds(page)).toHaveLength(1);
    expect(await bomQuantity(app, page, join(dir, 'bom1.csv'), 'S-100')).toBe(1);
    expect(await bomQuantity(app, page, join(dir, 'bom1b.csv'), 'KL-4')).toBeNull();

    // --- Klemmentyp --------------------------------------------------------------------------------
    await clickMenu(app, 'tools.manageTerminalTypes');
    const types = page.getByTestId('terminal-types-dialog');
    await expect(types).toBeVisible();
    const group = types.locator('[data-testid=owner-articles]', { hasText: TypeName });
    await group.getByTestId('assign-article-button').click();
    // Escape schließt nur den oberen Dialog
    await expect(page.getByTestId('assign-article-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('assign-article-dialog')).toHaveCount(0);
    await expect(types).toBeVisible();
    await group.getByTestId('assign-article-button').click();
    await assignFromDialog(page, 'KL-4');
    await expect(group.getByTestId('owner-article-name')).toContainText('KL-4');
    await types.getByTestId('dialog-cancel').click();
    expect(await bomQuantity(app, page, join(dir, 'bom2.csv'), 'KL-4')).toBe(terminals);

    // --- Menge am Typ: je Klemme zwei Stück --------------------------------------------------------
    await clickMenu(app, 'tools.manageTerminalTypes');
    const quantity = group.getByTestId('owner-article-quantity');
    await quantity.fill('2');
    await quantity.press('Enter');
    await expect(quantity).toHaveValue('2');
    await types.getByTestId('dialog-cancel').click();
    expect(await bomQuantity(app, page, join(dir, 'bom3.csv'), 'KL-4')).toBe(2 * terminals);

    // --- Unbenutzter Projektartikel: Sprung aus „Projekt prüfen“ ------------------------------------
    await page.getByTestId('left-tabs').getByRole('tab', { name: 'Betriebsmittel' }).click();
    await page
      .locator('[data-testid=device-row][data-device-label$="-K1"]')
      .click({ button: 'right' });
    await page.getByTestId('context-item-delete').click();
    await page.getByTestId('dialog-ok').click();
    await clickMenu(app, 'tools.checkProject');
    await page
      .locator('[data-testid=rule-message][data-code="article.unusedProjectArticle"]')
      .dblclick();
    await expect(page.getByTestId('project-articles-window')).toBeVisible();
    await expect(
      page.locator('[data-testid=project-article-row][aria-current=true]'),
    ).toHaveAttribute('data-order-number', 'S-100');
  } finally {
    await closeApp(app);
  }
});

test('M6 T12: Zuordnen aus Leisten- und Kabelfenster; Navigator-Gruppe „Artikel“ springt und ordnet zu', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m6gaps-'));
  const project = await createFoerderbandFile(dir);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, project);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('foerderband.ecad');
    await waitForRender(page);
    await page.evaluate(async () => {
      const article = (orderNumber: string) => ({
        manufacturer: 'Müller & Söhne',
        orderNumber,
        typeDesignation: '',
        description: 'Prüfartikel',
        category: '',
        unit: 'piece' as const,
        price: null,
        dimensions: { width: null, height: null, depth: null },
        datasheetUrl: '',
        eclassCode: '',
        eclassVersion: '',
        accessories: [],
        properties: {},
      });
      const done = await window.ecad.articles.upsert(
        [article('KLEMME-Ä1'), article('KABEL-Ö2'), article('NAV-Ü3')],
        'addAndUpdate',
      );
      if (!done.ok) throw new Error('upsert');
    });

    // --- Klemmenleistenfenster: eine Klemme, dann zwei Klemmen ------------------------------------
    await clickMenu(app, 'tools.manageTerminalStrips');
    const strips = page.getByTestId('strip-window');
    await expect(strips).toBeVisible();
    await strips.locator('[data-testid=strip-item][data-label$="X2"]').first().click();
    const terminals = strips.locator('[data-testid=strip-entry-row][data-kind=terminal]');
    await terminals.nth(0).getByTestId('entry-position').click();
    const entryGroup = strips.locator('[data-testid=owner-articles][data-owner-kind=stripEntry]');
    await entryGroup.getByTestId('assign-article-button').click();
    await assignFromDialog(page, 'KLEMME-Ä1');
    await expect(entryGroup.getByTestId('owner-article-name')).toContainText('KLEMME-Ä1');

    await terminals.nth(1).getByTestId('entry-position').click();
    await terminals
      .nth(2)
      .getByTestId('entry-position')
      .click({ modifiers: ['Control'] });
    await strips.getByTestId('assign-article-entries').click();
    await assignFromDialog(page, 'KLEMME-Ä1');
    await strips.getByTestId('dialog-cancel').click();
    expect(await bomQuantity(app, page, join(dir, 'strip.csv'), 'KLEMME-')).toBe(3);

    // --- Kabelfenster ------------------------------------------------------------------------------
    await clickMenu(app, 'tools.manageCables');
    const cables = page.getByTestId('cable-window');
    await expect(cables).toBeVisible();
    await cables.getByTestId('cable-item').first().click();
    const cableGroup = cables.locator('[data-testid=owner-articles][data-owner-kind=device]');
    await cableGroup.getByTestId('assign-article-button').click();
    await assignFromDialog(page, 'KABEL-Ö2');
    await expect(cableGroup.getByTestId('owner-article-name')).toContainText('KABEL-Ö2');
    await cables.getByTestId('dialog-cancel').click();
    expect(await bomQuantity(app, page, join(dir, 'cable.csv'), 'KABEL-')).toBe(1);

    // --- Navigator-Gruppe „Artikel“ ----------------------------------------------------------------
    await selectK1Main(page);
    await page.getByTestId('property-panel').getByTestId('assign-article-button').click();
    await assignFromDialog(page, 'NAV-Ü3');
    await page.getByTestId('left-tabs').getByRole('tab', { name: 'Betriebsmittel' }).click();
    await page.getByTestId('article-group-toggle').click();
    const article = page.locator('[data-testid=navigator-article][data-order-number="NAV-Ü3"]');
    await expect(article).toBeVisible();

    // Doppelklick auf den Artikel: Fenster „Projektartikel“ mit markierter Zeile
    await article.dblclick();
    await expect(page.getByTestId('project-articles-window')).toBeVisible();
    await expect(
      page.locator('[data-testid=project-article-row][aria-current=true]'),
    ).toHaveAttribute('data-order-number', 'NAV-Ü3');
    await page.getByTestId('dialog-cancel').click();

    // Doppelklick auf die Verwendung: Sprung zur Darstellung (Auswahl im Eigenschaftenfenster)
    await page.keyboard.press('Escape');
    await clickPage(page, 5, 5);
    await expect.poll(() => assignmentIds(page)).toHaveLength(0);
    // Zeile → Zeile samt Pfeil → Gruppe des Artikels
    const usage = article.locator('xpath=../..').getByTestId('navigator-article-usage');
    await expect(usage).toHaveAttribute('data-label', /-K1$/);
    await usage.dblclick();
    await expect.poll(() => assignmentIds(page)).toHaveLength(1);

    // Kontextmenü an der Verwendung: „Artikel zuordnen“
    await usage.click({ button: 'right' });
    await page.getByTestId('context-item-assignArticle').click();
    await assignFromDialog(page, 'KABEL-Ö2');
    await expect.poll(() => assignmentIds(page)).toHaveLength(2);
  } finally {
    await closeApp(app);
  }
});
