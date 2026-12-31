/**
 * Bildskript des Handbuchs (M12 T7), gestartet von `scripts/manualImages.mjs`; ohne `ECAD_MANUAL_IMAGES` übersprungen.
 * Jedes Bild entsteht für sich aus einem eigenen Programmstart. Bildschirmfotos zeigen nur den Fensterinhalt bzw.
 * einen Teil davon, also keine Titelleiste; die Beispieldaten sind frei erfunden.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { getArticleFunctionTemplate, parseFunctionNotation } from '@ecad/core';
import type {
  ArticleData,
  ArticleFunction,
  ChangeSet,
  DocumentSnapshot,
  EntityChange,
} from '@ecad/core/contracts';
import { buildXlsxFile } from '../test/xlsxFile';
import {
  clickMenu,
  clickPage,
  closeApp,
  dragPage,
  launchApp,
  pagePoint,
  setContentSize,
  startPlacing,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createArticleFixture } from './m6-reports.fixture';
import { createCabinetFixture } from './m8-cabinet.fixture';
import { createDrawingFixture } from './m9-exchange.fixture';
import { createSourceProject } from './m11-macros.fixture';

test.skip(process.env['ECAD_MANUAL_IMAGES'] !== '1', 'nur über scripts/manualImages.mjs');
test.describe.configure({ timeout: 180_000 });

const root = join(process.cwd(), '..', '..');
const outDir = join(root, 'docs', 'handbuch', 'bilder');
mkdirSync(outDir, { recursive: true });

interface Scene {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly dir: string;
}

function scene(name: string, run: (s: Scene) => Promise<void>): void {
  test(name, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-bild-'));
    const { app, page } = await launchApp();
    try {
      await setContentSize(app, 1280, 800);
      await run({ app, page, dir });
    } finally {
      await closeApp(app);
    }
  });
}

/** Ganzes Fenster, ein Element oder ein Ausschnitt. */
async function save(
  page: Page,
  name: string,
  part?: Locator | { x: number; y: number; width: number; height: number },
): Promise<void> {
  const options = {
    path: join(outDir, `${name}.png`),
    scale: 'css',
    animations: 'disabled',
    caret: 'hide',
  } as const;
  await page.mouse.move(0, 0);
  if (part === undefined) await page.screenshot(options);
  else if ('screenshot' in part) await part.screenshot(options);
  else await page.screenshot({ ...options, clip: part });
}

/** Ausschnitt in Blattkoordinaten (mm). */
async function sheet(
  page: Page,
  from: readonly [number, number],
  to: readonly [number, number],
): Promise<{ x: number; y: number; width: number; height: number }> {
  const a = await pagePoint(page, from[0], from[1]);
  const b = await pagePoint(page, to[0], to[1]);
  return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
}

/**
 * Ausschnitt der Zeichenfläche in großer Auflösung: Das Fenster wird rechnerisch vergrößert, „Ganze Seite“ zeichnet
 * die Fläche neu, der Ausschnitt ist groß und scharf.
 */
async function saveSheet(
  page: Page,
  name: string,
  from: readonly [number, number],
  to: readonly [number, number],
  factor = 2.5,
): Promise<void> {
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const large = {
    width: Math.round(size.width * factor),
    height: Math.round(size.height * factor),
  };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    ...large,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(large.width);
  await page.getByTestId('zoom-fit').click();
  await page.mouse.move(0, 0);
  await waitForRender(page);
  await page.screenshot({
    path: join(outDir, `${name}.png`),
    clip: await sheet(page, from, to),
    scale: 'css',
    animations: 'disabled',
    caret: 'hide',
  });
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await cdp.detach();
}

/** Meldungsfenster so hoch, dass keine Zeile angeschnitten ist. */
async function tallPanel(page: Page): Promise<void> {
  await page.addStyleTag({ content: '.rule-panel { height: 380px !important; }' });
}

async function open(s: Scene, file: string): Promise<void> {
  await stubOpenPath(s.app, file);
  await clickMenu(s.app, 'file.open');
  await waitForRender(s.page);
}

/** Zusätzlicher Streifen unten im Schriftfeld und die Lage des Logos darin (mm), wie in Kapitel 02 beschrieben. */
const LogoFrame = { x: '0', y: '56', width: '180', height: '20', line: '0,5' };
const LogoBox = { x: '2', y: '58', width: '48' };

/** Projektdatei aus einem Stand der Testdaten. */
async function projectFile(dir: string, name: string, target: DocumentSnapshot): Promise<string> {
  const { createProjectStore } = await import('@ecad/db');
  const silent = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => silent,
  };
  const store = createProjectStore({
    workDir: join(dir, 'working'),
    appVersion: '0.0.0',
    logger: silent,
  });
  const created = await store.createNew({ name });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const base = await session.loadDocument();
  if (!base.ok) throw new Error('loadDocument failed');
  const changeSet = insertAll(base.value, target);
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet,
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${applied.error.code}`);
  const file = join(dir, `${name}.ecad`);
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error('saveAs failed');
  await session.close();
  return file;
}

const Kinds = [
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

/** Fügt den Teststand ein; die Seite des neuen Projekts entfällt. */
function insertAll(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  for (const [kind, key] of Kinds) {
    const existing = new Set((base[key] as readonly { id: string }[]).map((e) => e.id));
    for (const entity of target[key] as readonly { id: string }[]) {
      if (!existing.has(entity.id)) {
        changes.push({ kind, id: entity.id, before: null, after: entity } as EntityChange);
      }
    }
  }
  const targetPages = new Set(target.pages.map((p) => p.id));
  for (const p of base.pages) {
    if (!targetPages.has(p.id)) changes.push({ kind: 'page', id: p.id, before: p, after: null });
  }
  return { changes };
}

/** Beispiel „Selbsthaltung“ genau nach `docs/handbuch/de/01-einstieg.md`. */
async function buildExample(s: Scene, stopAfter?: 'potential' | 'symbols'): Promise<void> {
  const { app, page } = s;
  await clickMenu(app, 'file.new');
  await waitForRender(page);
  await stubSavePath(app, join(s.dir, 'Beispiel.ecad'));
  await clickMenu(app, 'file.saveAs');
  await expect(page.getByTestId('status-file')).toContainText('Beispiel.ecad');
  for (const [preset, x, y, turns] of [
    ['24V (Gleichspannung +)', 100, 40, 0],
    ['0V (Gleichspannung −)', 100, 200, 2],
  ] as const) {
    await clickMenu(app, 'insert.potentialConnector');
    const choice = page.getByTestId('potential-choice');
    const value = await choice.locator('option', { hasText: preset }).getAttribute('value');
    await choice.selectOption(value ?? '');
    if (stopAfter === 'potential') return;
    await page.getByTestId('dialog-ok').click();
    const point = await pagePoint(page, x, y);
    await page.mouse.move(point.x, point.y);
    for (let i = 0; i < turns; i++) await page.keyboard.press('Space');
    await page.mouse.click(point.x, point.y);
    await page.keyboard.press('Escape');
  }
  await page.getByTestId('toggle-auto-connect').click();
  await expect(page.getByTestId('toggle-auto-connect')).toHaveAttribute('aria-pressed', 'true');
  for (const [name, x, y] of [
    ['Sicherung, 1-polig', 100, 60],
    ['Drucktaster, Öffner', 100, 92],
    ['Drucktaster, Schließer', 100, 120],
    ['Schützspule', 100, 160],
    ['Schließer', 124, 120],
  ] as const) {
    await startPlacing(page, name);
    const point = await pagePoint(page, x, y);
    await page.mouse.move(point.x, point.y);
    await page.mouse.click(point.x, point.y);
    await page.keyboard.press('Escape');
  }
  if (stopAfter === 'symbols') {
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 12');
    await page.getByTestId('tool-select').click();
    await clickPage(page, 300, 250);
    return;
  }
  await page.getByTestId('tool-select').click();
  await clickPage(page, 124, 126);
  const designation = page.getByTestId('prop-device.designation');
  await designation.fill('-K1');
  await designation.press('Enter');
  await page.getByTestId('assign-dialog').getByTestId('dialog-ok').click();
  // Kontaktspiegel neben die Leitung ziehen.
  await clickPage(page, 300, 250);
  await dragPage(page, [92, 178], [112, 178]);
  await expect(page.getByTestId('status-text-move')).toContainText('Text gewählt');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  for (const [from, to] of [
    [
      [100, 112],
      [124, 120],
    ],
    [
      [124, 132],
      [100, 148],
    ],
  ] as const) {
    await clickMenu(app, 'insert.wire');
    for (const [x, y] of [from, to]) {
      const point = await pagePoint(page, x, y);
      await page.mouse.move(point.x, point.y);
      await page.mouse.click(point.x, point.y);
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  await page.getByTestId('tab-pages').click();
  await page.getByTestId('tool-select').click();
  await clickPage(page, 300, 250);
}

scene('einstieg-potenzial', async (s) => {
  await buildExample(s, 'potential');
  await save(s.page, 'einstieg-potenzial', s.page.getByTestId('potential-choice-dialog'));
  await s.page.keyboard.press('Escape');
});

scene('einstieg-verbunden', async (s) => {
  await buildExample(s, 'symbols');
  await saveSheet(s.page, 'einstieg-verbunden', [80, 30], [144, 208]);
});

scene('einstieg', async (s) => {
  await buildExample(s);
  await save(s.page, 'einstieg-oberflaeche');
  await saveSheet(s.page, 'einstieg-selbsthaltung', [80, 30], [144, 208]);
  await clickPage(s.page, 100, 46);
  await clickMenu(s.app, 'view.highlightNet');
  await clickPage(s.page, 100, 50);
  await saveSheet(s.page, 'leitungen-netz', [80, 30], [144, 208]);
  await s.page.keyboard.press('Escape');
  await clickMenu(s.app, 'tools.checkProject');
  const panel = s.page.getByTestId('rule-check-panel');
  await expect(panel).toBeVisible();
  await tallPanel(s.page);
  await save(s.page, 'einstieg-pruefung', panel);
});

scene('querverweise-kontaktspiegel', async (s) => {
  await clickMenu(s.app, 'file.new');
  await waitForRender(s.page);
  for (const [name, x] of [
    ['Schützspule', 60],
    ['Schließer', 100],
    ['Öffner', 124],
  ] as const) {
    await startPlacing(s.page, name);
    await clickPage(s.page, x, 60);
    await s.page.keyboard.press('Escape');
  }
  for (const x of [100, 124]) {
    await s.page.getByTestId('tool-select').click();
    await clickPage(s.page, x, 66);
    const designation = s.page.getByTestId('prop-device.designation');
    await designation.fill('-K1');
    await designation.press('Enter');
    await s.page.getByTestId('assign-dialog').getByTestId('dialog-ok').click();
  }
  await clickPage(s.page, 300, 250);
  await saveSheet(s.page, 'querverweise-kontaktspiegel', [44, 50], [140, 100]);
});

scene('pruefung-meldungen', async (s) => {
  await buildExample(s);
  // Kurzschluss 24V gegen 0V und ein offenes Ende: Fehler, Warnung und Hinweise.
  await clickMenu(s.app, 'insert.wire');
  await clickPage(s.page, 100, 50);
  await clickPage(s.page, 100, 190);
  await s.page.keyboard.press('Escape');
  await s.page.keyboard.press('Escape');
  await clickMenu(s.app, 'insert.wire');
  await clickPage(s.page, 200, 60);
  const end = await pagePoint(s.page, 240, 60);
  await s.page.mouse.move(end.x, end.y, { steps: 4 });
  await s.page.mouse.dblclick(end.x, end.y);
  await s.page.keyboard.press('Escape');
  await clickMenu(s.app, 'tools.checkProject');
  const panel = s.page.getByTestId('rule-check-panel');
  await expect(panel).toBeVisible();
  await tallPanel(s.page);
  await save(s.page, 'pruefung-meldungen', panel);
});

scene('projekt-seitenbaum', async (s) => {
  const { buildGoldenTerminalCableDocument } = await import('@ecad/core/test-support');
  await open(s, await projectFile(s.dir, 'Foerderband', buildGoldenTerminalCableDocument()));
  await s.page.getByTestId('tab-pages').click();
  await save(s.page, 'projekt-seitenbaum', s.page.getByTestId('left-tabs').locator('..'));
});

scene('zeichnen-grafik', async (s) => {
  await open(s, await createDrawingFixture(s.dir));
  // Bemaßung der oberen Linie (20…120 mm bei y = 20 mm).
  await s.page.getByTestId('tool-dimension').click();
  await clickPage(s.page, 20, 20);
  await clickPage(s.page, 120, 20);
  await clickPage(s.page, 70, 10);
  await s.page.keyboard.press('Escape');
  await saveSheet(s.page, 'zeichnen-grafik', [0, 0], [240, 130], 1.8);
});

scene('symbole-bibliothek', async (s) => {
  await clickMenu(s.app, 'file.new');
  await waitForRender(s.page);
  await s.page.getByTestId('tab-library').click();
  await s.page.getByTestId('library-search').fill('Schütz');
  await s.page.getByTestId('library-symbol').first().click();
  await save(s.page, 'symbole-bibliothek');
});

scene('klemmen-leiste', async (s) => {
  const { buildGoldenTerminalCableDocument } = await import('@ecad/core/test-support');
  await open(s, await projectFile(s.dir, 'Foerderband', buildGoldenTerminalCableDocument()));
  await clickMenu(s.app, 'tools.manageTerminalStrips');
  const window = s.page.getByTestId('strip-window');
  await expect(window).toBeVisible();
  await save(s.page, 'klemmen-leiste', window);
});

scene('artikel-import', async (s) => {
  const file = join(s.dir, 'artikel.xlsx');
  const contactor = 'Schützspule A1/A2; Haupt 1/2 3/4 5/6; S 13/14';
  const header = ['Hersteller', 'Bestellnummer', 'Bezeichnung', 'Preis', 'Funktionen'];
  const rows = [
    ['Beispiel AG', 'S-100', 'Schütz 24 V DC', '12,50', contactor],
    ['Beispiel AG', 'S-101', 'Schütz 230 V AC', '14,00', contactor],
    ['Beispiel AG', 'T-200', 'Taster grün', '5,40', 'TS 13/14'],
    ['Beispiel AG', 'L-300', 'Meldeleuchte', '7,90', 'Leuchte X1/X2'],
    ['Beispiel AG', 'R-400', 'Relais 1 Wechsler', '8,10', 'Relaisspule A1/A2; W 11/12/14'],
  ];
  writeFileSync(file, buildXlsxFile([{ name: 'Artikel', rows: [header, ...rows] }]));
  await clickMenu(s.app, 'file.new');
  await waitForRender(s.page);
  await clickMenu(s.app, 'tools.manageArticleLibrary');
  await s.page.getByTestId('article-import').click();
  await stubOpenPath(s.app, file);
  await s.page.getByTestId('dialog-ok').click();
  await expect(s.page.getByTestId('article-import-file')).toContainText('artikel.xlsx');
  await expect(s.page.getByTestId('article-import-summary')).toBeVisible();
  await save(s.page, 'artikel-import', s.page.getByTestId('article-import-wizard'));
});

scene('berichte-fenster', async (s) => {
  const fixture = await createArticleFixture(s.dir);
  await open(s, fixture.file);
  await clickMenu(s.app, 'reports.createDefaults');
  await clickMenu(s.app, 'reports.show');
  const window = s.page.getByTestId('report-window');
  await expect(window).toBeVisible();
  await window.getByTestId('report-kind').selectOption('deviceList');
  await expect(window.getByTestId('report-page-title')).toHaveAttribute('data-page-count', /[1-9]/);
  await save(s.page, 'berichte-fenster', window);
});

scene('sps-fenster', async (s) => {
  await clickMenu(s.app, 'file.new');
  await waitForRender(s.page);
  await clickMenu(s.app, 'tools.managePlc');
  await s.page.getByTestId('plc-module-new').click();
  await s.page.getByTestId('plc-new-module').getByTestId('dialog-ok').click();
  const tags = s.page.getByTestId('plc-channel-tag');
  for (const [i, tag] of ['S1_Ein', 'S2_Aus', 'B1_Teil_da', 'F1_Motorschutz'].entries()) {
    await tags.nth(i).fill(tag);
    await tags.nth(i).press('Enter');
  }
  await save(s.page, 'sps-fenster', s.page.getByTestId('plc-window'));
});

scene('schrank-aufbau', async (s) => {
  const file = await createCabinetFixture(s.dir, false);
  await open(s, file);
  await clickMenu(s.app, 'tools.manageCabinets');
  const window = s.page.getByTestId('cabinet-window');
  await expect(window).toBeVisible();
  await window.getByTestId('cabinet-fit').click();
  await window.getByTestId('cabinet-material').scrollIntoViewIfNeeded();
  await save(s.page, 'schrank-aufbau', window);
});

scene('import-dxf', async (s) => {
  const file = await createDrawingFixture(s.dir);
  const dxf = join(s.dir, 'seite.dxf');
  await open(s, file);
  await clickMenu(s.app, 'file.export.pages');
  await s.page.getByTestId('export-format-dxf').check();
  await stubSavePath(s.app, dxf);
  await s.page.getByTestId('export-pages').getByTestId('dialog-ok').click();
  await expect(s.page.getByTestId('export-pages')).toHaveCount(0);
  await expect.poll(async () => (await import('node:fs')).existsSync(dxf)).toBe(true);
  await stubOpenPath(s.app, dxf);
  await clickMenu(s.app, 'file.import.dxf');
  await s.page.getByTestId('dxf-choose').click();
  await expect(s.page.getByTestId('dxf-preview')).toBeVisible();
  await save(s.page, 'import-dxf', s.page.getByTestId('dxf-import'));
});

scene('revisionen-fenster', async (s) => {
  await buildExample(s);
  await clickMenu(s.app, 'tools.manageRevisions');
  const window = s.page.getByTestId('revision-window');
  await window.getByTestId('revision-new').click();
  const start = s.page.getByTestId('revision-start');
  await start.getByTestId('revision-author').fill('Muster');
  await start.getByTestId('revision-description').fill('Erstausgabe');
  await start.getByTestId('revision-description').press('Enter');
  await window.getByTestId('revision-release').click();
  const release = s.page.getByTestId('release-dialog');
  await expect(release.getByTestId('revision-page').first()).toBeVisible();
  await release.getByTestId('sign-name').press('Enter');
  await expect(release).toBeHidden();
  await save(s.page, 'revisionen-fenster', window);
});

scene('uebersetzungen', async (s) => {
  await open(s, await createSourceProject(s.dir));
  await clickMenu(s.app, 'tools.manageTranslations');
  const window = s.page.getByTestId('translation-window');
  await window.getByTestId('translation-add-language').selectOption('en');
  await window.getByTestId('translation-add').click();
  await expect(window.getByTestId('translation-target')).toContainText('(en)');
  const cells = window.getByTestId('translation-cell');
  for (const [i, text] of ['Item MS-2.2', 'Item MS-4', 'Macro test', 'Motor starter'].entries()) {
    await cells.nth(i).fill(text);
    await cells.nth(i).press('Tab');
  }
  await save(s.page, 'uebersetzungen', window);
});

scene('makros-bibliothek', async (s) => {
  await open(s, await createSourceProject(s.dir));
  await clickMenu(s.app, 'edit.selectAll');
  await clickMenu(s.app, 'edit.createMacro');
  const create = s.page.getByTestId('macro-create');
  await create.getByTestId('macro-name').fill('Motorabgang Direktstart');
  await create.getByTestId('macro-category').fill('Antriebe');
  await create.getByTestId('dialog-ok').click();
  await expect(create).toBeHidden();
  await clickMenu(s.app, 'insert.macro');
  const library = s.page.getByTestId('macro-library');
  await library.locator('[data-testid=macro-item]').first().click();
  await expect(library.getByTestId('macro-preview')).toBeVisible();
  await save(s.page, 'makros-bibliothek', library);
});

scene('seitenart-fluid', async (s) => {
  await clickMenu(s.app, 'file.new');
  await waitForRender(s.page);
  await s.page.getByTestId('tab-pages').click();
  await s.page.getByTestId('nav-new-page').click();
  await s.page.getByTestId('nav-page').last().click();
  await s.page.getByTestId('nav-edit').click();
  await s.page.getByTestId('page-kind').selectOption('fluid');
  await s.page.getByTestId('page-title').fill('Pneumatik');
  await s.page.getByTestId('page-dialog').getByTestId('dialog-ok').click();
  await s.page.getByTestId('nav-page').last().dblclick();
  await waitForRender(s.page);
  for (const [key, y] of [
    ['cylinder.double', 60],
    ['valve.52.solenoid', 140],
  ] as const) {
    await s.page.getByTestId('tab-library').click();
    await s.page.locator(`[data-testid=library-symbol][data-symbol-key="${key}"]`).dblclick();
    await clickPage(s.page, 100, y);
    await s.page.keyboard.press('Escape');
  }
  await saveSheet(s.page, 'seitenart-fluid', [40, 40], [200, 180]);
});

scene('erweiterungen', async (s) => {
  await clickMenu(s.app, 'file.new');
  await waitForRender(s.page);
  await clickMenu(s.app, 'tools.managePlugins');
  const window = s.page.getByTestId('plugins-window');
  await stubMessageBox(s.app, 1);
  await stubOpenPath(s.app, join(root, 'examples', 'plugins', 'funktionstexte', 'plugin.json'));
  await window.getByTestId('plugin-install').click();
  await expect(window.getByTestId('plugin-item')).toHaveCount(1);
  await save(s.page, 'erweiterungen', window);
});

// --- M14: Artikel mit Funktionen ---------------------------------------------------------------

const article = (
  orderNumber: string,
  description: string,
  functions: readonly ArticleFunction[],
): ArticleData => ({
  manufacturer: 'Muster',
  orderNumber,
  typeDesignation: '',
  description,
  category: '',
  unit: 'piece',
  price: null,
  dimensions: { width: null, height: null, depth: null },
  datasheetUrl: '',
  eclassCode: '',
  eclassVersion: '',
  accessories: [],
  properties: {},
  functions,
});

function notation(text: string): readonly ArticleFunction[] {
  const parsed = parseFunctionNotation(text);
  if (!parsed.ok || parsed.functions === null) throw new Error(text);
  return parsed.functions;
}

/** Leeres Projekt und die beiden Artikel aus Kapitel 04, dazu weitere für Vorschlag und Tausch. */
async function withArticles(s: Scene, more: readonly ArticleData[] = []): Promise<void> {
  await clickMenu(s.app, 'file.new');
  await waitForRender(s.page);
  const stored = await s.page.evaluate(
    async (list) => (await window.ecad.articles.upsert(list, 'addAndUpdate')).ok,
    [
      article('K-100', 'Schütz mit 1 S und 1 Ö', getArticleFunctionTemplate('contactor3pNoNc')),
      article('H-200', 'Hilfskontaktblock 2 S', getArticleFunctionTemplate('auxBlock2No')),
      ...more,
    ],
  );
  expect(stored).toBe(true);
}

/** `Einfügen › Gerät …`: Fenster offen, Artikel gewählt. */
async function chooseDevice(s: Scene, orderNumber: string): Promise<void> {
  await clickMenu(s.app, 'insert.device');
  const dialog = s.page.getByTestId('device-insert-dialog');
  await dialog.locator(`[data-order-number="${orderNumber}"]`).click();
  await expect(dialog.getByTestId('device-insert-functions')).toBeVisible();
}

const ContactorSpots = [
  [100, 200],
  [160, 100],
  [220, 100],
  [260, 100],
] as const;

/** Beispiel aus Kapitel 04 bis zum zugeordneten Hilfskontaktblock. */
async function contactorWithBlock(
  s: Scene,
  spots: readonly (readonly [number, number])[] = ContactorSpots,
): Promise<void> {
  const { app, page } = s;
  await chooseDevice(s, 'K-100');
  await page.getByTestId('dialog-ok').click();
  for (const [x, y] of spots) await clickPage(page, x, y);
  await expect(page.getByTestId('status-function')).toHaveCount(0);
  await page.getByTestId('tool-select').click();
  const coil = spots[0] ?? ContactorSpots[0];
  await clickPage(page, coil[0], coil[1] + 6);
  await clickMenu(app, 'tools.assignArticles');
  await page.locator('[data-testid=assign-row][data-order-number="H-200"]').click();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('assign-article-dialog')).toHaveCount(0);
}

scene('artikel-funktionen', async (s) => {
  await setContentSize(s.app, 1280, 1100);
  await withArticles(s);
  await clickMenu(s.app, 'tools.manageArticleLibrary');
  await s.page.locator('[data-testid=article-row][data-order-number="K-100"]').dblclick();
  const functions = s.page.getByTestId('article-functions');
  await expect(functions.getByTestId('function-row')).toHaveCount(4);
  await functions.scrollIntoViewIfNeeded();
  await save(s.page, 'artikel-funktionen', functions);
});

scene('geraet-einfuegen', async (s) => {
  await withArticles(s);
  await chooseDevice(s, 'K-100');
  await save(s.page, 'geraet-einfuegen', s.page.getByTestId('device-insert-dialog'));
});

scene('geraet-folge', async (s) => {
  await withArticles(s);
  await chooseDevice(s, 'K-100');
  await s.page.getByTestId('dialog-ok').click();
  await clickPage(s.page, 100, 200);
  const at = await pagePoint(s.page, 160, 100);
  await s.page.mouse.move(at.x, at.y);
  await expect(s.page.getByTestId('status-function')).toContainText('(noch 3)');
  await waitForRender(s.page);
  // Ohne `save`: Das bewegt die Maus, und das Schaltzeichen hinge woanders.
  await s.page.screenshot({
    path: join(outDir, 'geraet-folge.png'),
    scale: 'css',
    animations: 'disabled',
    caret: 'hide',
  });
});

scene('geraet-freie-kontakte', async (s) => {
  await withArticles(s);
  await contactorWithBlock(s);
  await s.page.getByTestId('tab-devices').click();
  await s.page.getByTestId('device-tree').getByRole('button', { name: '-K1 aufklappen' }).click();
  await expect(s.page.getByTestId('device-free-function')).toHaveCount(2);
  const tree = await s.page.getByTestId('device-navigator').boundingBox();
  if (tree === null) throw new Error('Geräteliste');
  await save(s.page, 'geraet-freie-kontakte', { ...tree, height: Math.min(tree.height, 290) });
});

scene('kontaktspiegel-frei', async (s) => {
  await withArticles(s);
  await contactorWithBlock(s, [
    [60, 60],
    [100, 60],
    [140, 60],
    [160, 60],
  ]);
  await clickMenu(s.app, 'file.projectProperties');
  const free = s.page.getByLabel('Freie Kontakte des Artikels im Kontaktspiegel');
  await free.check();
  await s.page.getByTestId('project-dialog').getByTestId('dialog-ok').click();
  await expect(s.page.getByTestId('project-dialog')).toHaveCount(0);
  await clickPage(s.page, 300, 250);
  await saveSheet(s.page, 'kontaktspiegel-frei', [44, 50], [180, 110]);
});

const Power = 'Schützspule A1/A2; Haupt 1/2 3/4 5/6';
const Candidates = [
  article('K-120', 'Schütz mit 2 S und 1 Ö', notation(`${Power}; S 13/14; Ö 21/22; S 33/34`)),
  article('K-140', 'Schütz mit 2 S und 2 Ö', notation(`${Power}; S 13/14; Ö 21/22 31/32; S 43/44`)),
];

/** Gezeichnetes Schütz ohne Artikel mit zwei Schließern und einem Öffner, vom Programm gezählt. */
async function drawnContactor(s: Scene): Promise<void> {
  const { page } = s;
  for (const [i, [key, x]] of (
    [
      ['coil.contactor', 60],
      ['contactor.main.3p', 100],
      ['contact.no', 160],
      ['contact.no', 200],
      ['contact.nc', 240],
    ] as const
  ).entries()) {
    if (i > 0) {
      await page.getByTestId('tab-devices').click();
      await page.getByTestId('device-row').first().click({ button: 'right' });
      await page.getByTestId('context-item-place').click();
    }
    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-search').fill('');
    await page.locator(`[data-testid=library-symbol][data-symbol-key="${key}"]`).dblclick();
    await clickPage(page, x, 100);
    await page.keyboard.press('Escape');
  }
  await page.getByTestId('tool-select').click();
  await clickPage(page, 60, 106);
}

scene('artikel-vorschlag', async (s) => {
  await withArticles(s, Candidates);
  await drawnContactor(s);
  await clickMenu(s.app, 'tools.suggestArticle');
  await s.page.locator('[data-testid=match-row][data-order-number="K-120"]').click();
  await expect(s.page.getByTestId('match-plan')).toBeVisible();
  await save(s.page, 'artikel-vorschlag', s.page.getByTestId('article-match-dialog'));
});

scene('artikel-tausch', async (s) => {
  await withArticles(s, Candidates);
  await drawnContactor(s);
  await clickMenu(s.app, 'tools.suggestArticle');
  await s.page.locator('[data-testid=match-row][data-order-number="K-120"]').click();
  await s.page.getByTestId('dialog-ok').click();
  await expect(s.page.getByTestId('article-match-dialog')).toHaveCount(0);
  await clickMenu(s.app, 'tools.swapArticle');
  await s.page.locator('[data-testid=match-row][data-order-number="K-140"]').click();
  await expect(s.page.getByTestId('match-plan')).toBeVisible();
  await s.page.getByTestId('match-free').scrollIntoViewIfNeeded();
  await save(s.page, 'artikel-tausch', s.page.getByTestId('article-match-dialog'));
});

// --- M15: Ausgabe, Vorlagen, Bibliotheken ------------------------------------------------------

/** Frei erfundenes Zeichen (schräge Balken, Punkt) und Schriftzug, ohne Vorbild. */
async function logoFile(s: Scene): Promise<string> {
  const url = await s.page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 300;
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('canvas');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 900, 300);
    const bar = (x: number, color: string): void => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, 240);
      ctx.lineTo(x + 70, 60);
      ctx.lineTo(x + 115, 60);
      ctx.lineTo(x + 45, 240);
      ctx.fill();
    };
    bar(30, '#0f766e');
    bar(95, '#14b8a6');
    ctx.fillStyle = '#b45309';
    ctx.beginPath();
    ctx.arc(232, 215, 26, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 118px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('MUSTER', 300, 125);
    ctx.font = '62px sans-serif';
    ctx.fillText('Elektrotechnik', 304, 232);
    return canvas.toDataURL('image/png');
  });
  const file = join(s.dir, 'logo.png');
  writeFileSync(file, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  return file;
}

async function newProject(s: Scene): Promise<void> {
  await clickMenu(s.app, 'file.new');
  await waitForRender(s.page);
}

async function commitField(page: Page, id: string, value: string): Promise<void> {
  const input = page.getByTestId(id);
  await input.fill(value);
  await input.press('Enter');
}

/** Kapitel 02: Kopie der Standardvorlage mit Logo im Editor, danach die Seite damit. */
scene('schriftfeld-editor', async (s) => {
  await newProject(s);
  const logo = await logoFile(s);
  await s.page.getByTestId('open-templates').click();
  await s.page.getByTestId('template-row').first().click();
  await save(s.page, 'vorlagen-fenster', s.page.getByTestId('templates-dialog'));
  await s.page.getByTestId('template-edit').click();
  await expect(s.page.getByTestId('template-editor')).toBeVisible();
  await commitField(s.page, 'te-name', 'Standard mit Logo');
  await commitField(s.page, 'te-tb-height', '76');
  await s.page.getByTestId('te-tool-rectangle').click();
  await s.page.getByTestId('te-canvas').focus();
  await s.page.keyboard.press('Enter');
  await commitField(s.page, 'te-x', LogoFrame.x);
  await commitField(s.page, 'te-y', LogoFrame.y);
  await commitField(s.page, 'te-width', LogoFrame.width);
  await commitField(s.page, 'te-boxheight', LogoFrame.height);
  await commitField(s.page, 'te-linewidth', LogoFrame.line);
  await stubOpenPath(s.app, logo);
  await s.page.getByTestId('te-tool-image').click();
  await expect(s.page.getByTestId('te-element')).toHaveAttribute('data-kind', 'image');
  await commitField(s.page, 'te-x', LogoBox.x);
  await commitField(s.page, 'te-y', LogoBox.y);
  await commitField(s.page, 'te-width', LogoBox.width);
  await s.page.getByTestId('te-fit').click();
  await save(s.page, 'schriftfeld-editor');
  await s.page.getByTestId('te-save').click();
  await expect(s.page.getByTestId('template-editor')).toHaveCount(0);
  await s.page.getByTestId('templates-dialog').getByTestId('dialog-cancel').click();
  await s.page.getByTestId('tab-pages').click();
  await s.page.getByTestId('nav-page').first().click();
  await s.page.getByTestId('nav-edit').click();
  await s.page.getByTestId('page-template').selectOption({ label: 'Standard mit Logo' });
  await s.page.getByTestId('page-title').fill('Motorsteuerung');
  await s.page.getByTestId('dialog-ok').click();
  await expect(s.page.getByTestId('page-dialog')).toHaveCount(0);
  await waitForRender(s.page);
  await saveSheet(s.page, 'schriftfeld-logo', [224, 210], [420, 297], 2);
});

/** Kapitel 03: Bild auf der Seite, ausgewählt mit Eckgriffen. */
scene('bild-seite', async (s) => {
  await newProject(s);
  const logo = await logoFile(s);
  await stubOpenPath(s.app, logo);
  await clickMenu(s.app, 'insert.image');
  const at = await pagePoint(s.page, 120, 80);
  // Das Bild hängt erst nach dem Lesen am Zeiger.
  await expect(async () => {
    await s.page.mouse.move(at.x + 1, at.y);
    await s.page.mouse.click(at.x, at.y);
    await expect(s.page.getByTestId('replace-image-button')).toBeVisible({ timeout: 1000 });
  }).toPass();
  await waitForRender(s.page);
  await save(s.page, 'bild-seite');
});

/** Kapitel 02: zwei Seiten in Reitern (Beispiel aus Kapitel 01 und eine zweite Seite). */
scene('reiter', async (s) => {
  await buildExample(s);
  await s.page.getByTestId('tab-pages').click();
  const pages = s.page.getByTestId('nav-page');
  await s.page.getByTestId('nav-new-page').click();
  await expect(pages).toHaveCount(2);
  for (const [i, title] of ['Steuerung', 'Hauptstrom'].entries()) {
    await pages.nth(i).click();
    await s.page.getByTestId('nav-edit').click();
    await s.page.getByTestId('page-title').fill(title);
    await s.page.getByTestId('page-dialog').getByTestId('dialog-ok').click();
    await expect(s.page.getByTestId('page-dialog')).toHaveCount(0);
  }
  await pages.first().dblclick();
  await pages.nth(1).click({ modifiers: ['Control'] });
  await expect(s.page.getByTestId('page-tab')).toHaveCount(2);
  await s.page.getByTestId('page-tab').first().click();
  await waitForRender(s.page);
  await save(s.page, 'reiter');
});

/** Kapitel 12: Druckdialog mit ersetztem Drucker. */
scene('druckdialog', async (s) => {
  await open(s, await createCabinetFixture(s.dir, false));
  await s.app.evaluate(() => {
    const g = globalThis as unknown as { ecadPrintBackend: unknown };
    g.ecadPrintBackend = {
      printers: () => Promise.resolve([{ name: 'buero', displayName: 'Bürodrucker' }]),
      print: () => Promise.resolve({ ok: true, value: null }),
      toPdf: () => Promise.resolve({ ok: false, error: { code: 'INTERNAL' } }),
    };
  });
  await s.page.getByTestId('tab-pages').click();
  await s.page.getByTestId('nav-page').last().dblclick();
  await waitForRender(s.page);
  await clickMenu(s.app, 'file.print');
  const dialog = s.page.getByTestId('print-dialog');
  await expect(dialog.getByTestId('print-preview-label')).toBeVisible();
  await save(s.page, 'druckdialog', dialog);
});

/** Kapitel 04: eine importierte eigene Bibliothek im Verwaltungsfenster. */
scene('bibliotheken', async (s) => {
  const file = join(s.dir, 'werkstatt.ecadlib.json');
  writeFileSync(
    file,
    JSON.stringify({
      format: 'ecad-studio.symbol-library',
      formatVersion: 1,
      libraryId: 'user.werkstatt',
      version: '1.0.0',
      name: { de: 'Werkstatt Muster', en: 'Sample workshop' },
      license: 'LicenseRef-User-Defined',
      connectionGrid: 400,
      categories: [
        { id: 'custom', parentId: null, name: { de: 'Eigene', en: 'Own' }, sortOrder: 10 },
      ],
      symbols: [
        {
          key: 'muster.kasten',
          revision: 1,
          name: { de: 'Prüfkasten', en: 'Test box' },
          description: { de: 'Beispiel', en: 'Example' },
          keywords: [],
          categoryId: 'custom',
          functionKind: 'resistor',
          representation: 'multiLine',
          graphics: [
            {
              kind: 'rectangle',
              origin: { x: -200, y: -400 },
              width: 400,
              height: 800,
              filled: false,
              stroke: { width: null, lineType: null },
            },
          ],
          connections: [
            {
              id: '1',
              defaultName: '1',
              position: { x: 0, y: -400 },
              direction: 'up',
              nameLabel: null,
            },
          ],
          textSlots: [],
        },
      ],
    }),
  );
  await newProject(s);
  await clickMenu(s.app, 'tools.symbolLibraries');
  const window = s.page.getByTestId('library-manager');
  await expect(s.page.getByTestId('library-loading')).toHaveCount(0);
  await stubOpenPath(s.app, file);
  await window.getByTestId('library-import').click();
  await expect(window.getByTestId('library-entry')).toHaveCount(1);
  await save(s.page, 'bibliotheken', window);
});

/** Kapitel 16: ein Makro in der Werkstatt. */
scene('makro-werkstatt', async (s) => {
  await open(s, await createSourceProject(s.dir));
  await clickMenu(s.app, 'edit.selectAll');
  await clickMenu(s.app, 'edit.createMacro');
  const create = s.page.getByTestId('macro-create');
  await create.getByTestId('macro-name').fill('Motorabgang Direktstart');
  await create.getByTestId('macro-category').fill('Antriebe');
  await create.getByTestId('dialog-ok').click();
  await expect(create).toBeHidden();
  await clickMenu(s.app, 'insert.macro');
  const library = s.page.getByTestId('macro-library');
  await library.locator('[data-testid=macro-item]').first().click();
  await expect(library.getByTestId('macro-preview')).toBeVisible();
  await library.getByTestId('macro-edit-drawing').click();
  await expect(s.page.getByTestId('macro-workshop')).toBeVisible();
  await s.page.getByTestId('ws-zoom-fit').click();
  await save(s.page, 'makro-werkstatt');
});
