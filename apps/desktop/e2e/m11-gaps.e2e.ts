/**
 * M11 T12: Oberflächenpunkte, die noch nicht über die App geprüft waren: Ziele im Einfügedialog, Papierkorb,
 * „Technische Daten“, Stückliste und PDF, Symbole aktualisieren, Typdatei, Englisch, Vorschau am Cursor.
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type {
  DocumentState,
  Macro,
  SymbolDefinition,
  SymbolInstanceObject,
} from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  displayListOfFile,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubMessageBox,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createSourceProject, createTargetProject, writeProject } from './m11-macros.fixture';

/** Nur auf Wunsch: PDF und Bildschirmfotos zum Ansehen ablegen. */
const shots = process.env['ECAD_T12_SHOTS'];
const shot = async (page: Page, name: string): Promise<void> => {
  if (shots !== undefined) await page.screenshot({ path: join(shots, `${name}.png`) });
};

async function open(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await waitForRender(page);
}

async function save(app: ElectronApplication, page: Page, file: string): Promise<DocumentState> {
  await clickMenu(app, 'file.save');
  await expect(page.locator('footer')).toContainText(/Gespeichert|Saved/);
  return stateOfFile(file);
}

async function clickAt(page: Page, x: number, y: number): Promise<void> {
  const p = await pagePoint(page, x, y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
}

async function pick(page: Page, key: string): Promise<void> {
  await page.getByTestId('tab-library').click();
  await page.getByTestId('library-search').fill('');
  await page.locator(`[data-testid=library-symbol][data-symbol-key="${key}"]`).dblclick();
}

const fixtureMacro = (): Macro =>
  (
    JSON.parse(
      readFileSync(
        '../../packages/core/test/fixtures/m11/macros/motorabgang.ecadmacro.json',
        'utf8',
      ),
    ) as { macro: Macro }
  ).macro;

test('Steuerteil an vorhandenes Schütz und SPS-Baugruppe; Stückliste; Papierkorb', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m11gap-'));
  const source = await createSourceProject(mkdtempSync(join(dir, 'q-')));
  const target = await createTargetProject(mkdtempSync(join(dir, 'z-')));
  // Steuerteil: Spule, Hilfsschließer und SPS-Ausgang der Ausgangsschaltung
  const { createMacro } = await import('@ecad/core');
  const sourceState = await stateOfFile(source);
  const keys = ['coil.contactor', 'contact.no', 'plc.do'];
  const ids = [...sourceState.pageObjects.values()]
    .filter(
      (o) =>
        o.kind === 'symbol' &&
        keys.includes(sourceState.projectSymbols.get(o.symbolId)?.definition.key ?? ''),
    )
    .map((o) => o.id);
  const created = createMacro(sourceState, ids, {
    id: '0000cccc-0000-4000-8000-000000000001',
    name: 'Steuerteil',
    description: '',
    category: '',
    keywords: [],
    placeholders: [],
    valueSets: [],
  });
  if (!created.ok) throw new Error(JSON.stringify(created.error));

  const { app, page, userDataDir } = await launchApp();
  try {
    await setContentSize(app, 1400, 950);
    await open(app, page, target);
    await pick(page, 'contactor.main.3p');
    await clickAt(page, 60, 60);
    await page.keyboard.press('Escape');
    const saved = await page.evaluate(
      (macro) => window.ecad.extensions.saveMacro({ macro }),
      created.value.macro,
    );
    expect(saved.ok).toBe(true);

    await clickMenu(app, 'insert.macro');
    const dialog = page.getByTestId('macro-library');
    await dialog.locator('[data-testid=macro-item][data-name="Steuerteil"]').click();
    await dialog.getByTestId('dialog-ok').click();
    const coil = dialog.locator('[data-testid=macro-target][data-source="K1"]');
    await coil.selectOption({ label: '-K1' });
    const module = dialog.locator('[data-testid=macro-target][data-source="A1"]');
    await module.selectOption({ index: 1 });
    await expect(dialog.getByTestId('macro-plan')).toContainText('-K1');
    await shot(page, 'ziele');
    await dialog.getByTestId('dialog-ok').click();
    await clickAt(page, 200, 120);
    await page.keyboard.press('Escape');

    const state = await save(app, page, target);
    const codes = [...state.devices.values()].map((d) => d.productCode).sort();
    expect(codes).toEqual(['A1', 'K1']);
    const symbols = [...state.pageObjects.values()].filter(
      (o): o is SymbolInstanceObject => o.kind === 'symbol',
    );
    const of = (code: string) =>
      symbols.filter((s) => state.devices.get(s.deviceId ?? '')?.productCode === code);
    expect(of('K1')).toHaveLength(3);
    expect(of('A1')).toHaveLength(1);
    expect(of('A1')[0]?.channelAssignments).toBeDefined();

    // Stückliste als Bericht nach dem Einfügen des ganzen Makros mit Artikel
    const full = await page.evaluate(
      (macro) => window.ecad.extensions.saveMacro({ macro }),
      fixtureMacro(),
    );
    expect(full.ok).toBe(true);
    await clickMenu(app, 'insert.macro');
    await dialog.locator(`[data-testid=macro-item][data-name="${fixtureMacro().name}"]`).click();
    await dialog.getByTestId('dialog-ok').click();
    await dialog.getByTestId('dialog-ok').click();
    await clickAt(page, 40, 30);
    await page.keyboard.press('Escape');
    await clickMenu(app, 'reports.show');
    const report = page.getByTestId('report-window');
    await page.getByTestId('report-kind').selectOption('billOfMaterials');
    const csv = join(dir, 'stueckliste.csv');
    await stubSavePath(app, csv);
    await page.getByTestId('report-export-csv').click();
    await expect.poll(() => statSync(csv, { throwIfNoEntry: false })?.size ?? 0).toBeGreaterThan(0);
    const bom = readFileSync(csv, 'utf8');
    expect(bom).toContain('Beispielwerk Nord');
    expect(bom).toContain('MS-0,75');
    await shot(page, 'stueckliste');
    await report.getByTestId('report-close').click();

    // Papierkorb: die eigene Testdatei im Testprofil; der echte Aufruf läuft mit
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __trashed: string[] };
      g.__trashed = [];
      const original = shell.trashItem.bind(shell);
      shell.trashItem = async (path) => {
        await original(path);
        g.__trashed.push(path);
      };
    });
    const file = join(userDataDir, 'macros', `${created.value.macro.id}.ecadmacro.json`);
    expect(existsSync(file)).toBe(true);
    await clickMenu(app, 'insert.macro');
    await dialog.locator('[data-testid=macro-item][data-name="Steuerteil"]').click();
    await dialog.getByTestId('macro-delete').click();
    expect(existsSync(file)).toBe(true);
    await dialog.getByTestId('macro-delete').click();
    await expect(dialog.locator('[data-testid=macro-item][data-name="Steuerteil"]')).toHaveCount(0);
    expect(existsSync(file)).toBe(false);
    const trashed = await app.evaluate(
      () => (globalThis as unknown as { __trashed: string[] }).__trashed,
    );
    expect(trashed).toEqual([file]);
  } finally {
    await closeApp(app);
  }
});

test('Technische Daten an der Messstelle, PDF der neuen Seiten, Vorschau am Cursor', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m11pdf-'));
  const file = await createSourceProject(dir);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1400, 950);
    await open(app, page, file);
    for (const [kind, title, key] of [
      ['singleLine', 'Übersichtsplan Halle', 'sl.motor'],
      ['fluid', 'Pneumatik Übergabe', 'cylinder.double'],
      ['process', 'Fließbild Behälter', 'instrument.field'],
    ] as const) {
      const count = await page.getByTestId('nav-page').count();
      await page.getByTestId('tab-pages').click();
      await page.getByTestId('nav-new-page').click();
      await expect(page.getByTestId('nav-page')).toHaveCount(count + 1);
      await page.getByTestId('nav-page').last().click();
      await page.getByTestId('nav-edit').click();
      await page.getByTestId('page-kind').selectOption(kind);
      await page.getByTestId('page-title').fill(title);
      await page.getByTestId('page-dialog').getByTestId('dialog-ok').click();
      await page.getByTestId('nav-page').last().dblclick();
      await waitForRender(page);
      await pick(page, key);
      await clickAt(page, 100, 100);
      await page.keyboard.press('Escape');
    }
    await clickAt(page, 100, 100);
    const data = page.getByTestId('prop-device.property.technicalData');
    await data.fill('TIC');
    await data.press('Enter');
    await expect(data).toHaveValue('TIC');
    await shot(page, 'messstelle');
    const state = await save(app, page, file);
    expect([...state.devices.values()].some((d) => d.properties['technicalData'] === 'TIC')).toBe(
      true,
    );
    expect(await displayListOfFile(file, 3)).toContain('"TIC"');

    const pdf = join(dir, 'projekt.pdf');
    await stubSavePath(app, pdf);
    await clickMenu(app, 'file.export.projectPdf');
    await expect
      .poll(() => statSync(pdf, { throwIfNoEntry: false })?.size ?? 0, { timeout: 30_000 })
      .toBeGreaterThan(1000);
    if (shots !== undefined) copyFileSync(pdf, join(shots, 'projekt.pdf'));

    // Vorschau am Cursor: Rechenzeit je Mausbewegung (Ereignis und Zeichnen)
    const saved = await page.evaluate(
      (macro) => window.ecad.extensions.saveMacro({ macro }),
      fixtureMacro(),
    );
    expect(saved.ok).toBe(true);
    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-page').first().dblclick();
    await waitForRender(page);
    await clickMenu(app, 'insert.macro');
    const dialog = page.getByTestId('macro-library');
    await dialog.getByTestId('macro-item').click();
    await dialog.getByTestId('dialog-ok').click();
    await dialog.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('status-macro')).toBeVisible();
    const start = await pagePoint(page, 100, 100);
    const times = await page.evaluate(async ({ x, y }) => {
      const overlay = document.querySelector('[data-testid=overlay-canvas]');
      let drawing = 0;
      const frame = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback) =>
        frame((now) => {
          const s = performance.now();
          callback(now);
          drawing += performance.now() - s;
        });
      const next = () => new Promise((resolve) => frame(() => frame(resolve)));
      const out: number[] = [];
      for (let i = 0; i < 100; i++) {
        drawing = 0;
        const s = performance.now();
        overlay?.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            clientX: x + (i % 20) * 9,
            clientY: y + Math.floor(i / 20) * 9,
          }),
        );
        const handled = performance.now() - s;
        await next();
        out.push(handled + drawing);
      }
      return out.sort((a, b) => a - b);
    }, start);
    const median = times[50] ?? 0;
    const p95 = times[95] ?? 0;
    process.stdout.write(
      `[perf] Vorschau am Cursor je Mausbewegung: Median ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms\n`,
    );
    await shot(page, 'am-cursor');
    expect(median).toBeLessThanOrEqual(8);
    await page.keyboard.press('Escape');
  } finally {
    await closeApp(app);
  }
});

test('Symbole aus Bibliothek aktualisieren über den Menüpunkt; Typdatei über den Knopf', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m11sym-'));
  const core = await import('@ecad/core');
  const support = await import('@ecad/core/test-support');
  const manifest = JSON.parse(
    readFileSync('../../packages/symbols/library/manifest.json', 'utf8'),
  ) as { libraryId: string; connectionGrid: number };
  const old = JSON.parse(
    readFileSync('../../packages/core/test/fixtures/m11/m10-symbols.json', 'utf8'),
  ) as { libraryVersion: string; symbols: SymbolDefinition[] };
  const empty = core.createDocumentState(support.buildEmptySnapshot());
  if (!empty.ok) throw new Error('state');
  const editor = core.createDocumentEditor(empty.value, {
    generateId: support.createSequentialIdGenerator('old'),
    now: () => 0,
  });
  const run = (command: Parameters<typeof editor.execute>[0]): void => {
    const result = editor.execute(command);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
  };
  run(core.createPage({ title: 'Alt', kind: 'schematic' }));
  const pageId = [...editor.getState().pages.keys()].at(-1) ?? '';
  for (const [i, key] of ['contact.no', 'contact.nc', 'contactor.main.3p', 'push.no'].entries()) {
    const definition = old.symbols.find((s) => s.key === key);
    if (definition === undefined) throw new Error(key);
    run(
      core.placeSymbol({
        pageId,
        source: {
          type: 'library',
          libraryId: manifest.libraryId,
          libraryVersion: old.libraryVersion,
          connectionGrid: manifest.connectionGrid,
          definition,
        },
        placement: { position: { x: 4000 + i * 5200, y: 6000 }, rotation: 0, mirrored: false },
        device: { type: 'new' },
      }),
    );
  }
  const file = join(dir, 'alt.ecad');
  await writeProject(file, dir, core.toDocumentSnapshot(editor.getState(), 'fixture', 0));
  const revisions = (state: DocumentState) =>
    [...state.projectSymbols.values()]
      .map((s) => `${s.definition.key} ${String(s.definition.revision)}`)
      .sort();

  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1400, 950);
    await open(app, page, file);
    const before = revisions(await stateOfFile(file));
    await shot(page, 'symbole-alt');
    await clickMenu(app, 'tools.updateSymbolsFromLibrary');
    await expect(page.locator('body')).toContainText('4 ');
    await expect.poll(async () => (await menuItem(app, 'edit.undo'))?.enabled).toBe(true);
    await shot(page, 'symbole-neu');
    const after = revisions(await save(app, page, file));
    expect(after).not.toEqual(before);
    for (const s of (await stateOfFile(file)).projectSymbols.values()) {
      const previous = old.symbols.find((d) => d.key === s.definition.key);
      expect(s.definition.revision).toBeGreaterThan(previous?.revision ?? Infinity);
    }
    await clickMenu(app, 'edit.undo');
    await expect.poll(async () => revisions(await save(app, page, file))).toEqual(before);

    const types = join(dir, 'ecad-plugin.d.ts');
    await clickMenu(app, 'tools.managePlugins');
    await stubSavePath(app, types);
    await page.getByTestId('plugin-save-types').click();
    await expect.poll(() => existsSync(types)).toBe(true);
    expect(readFileSync(types, 'utf8')).toContain('declare const ecad');
  } finally {
    await closeApp(app);
  }
});

/** Abgeschnittene oder überstehende Texte und nicht übersetzte Schlüssel im Fenster. */
const layoutProblems = (page: Page, testId: string): Promise<string[]> =>
  page.evaluate((id) => {
    const root = document.querySelector(`[data-testid="${id}"]`);
    if (root === null) return [`${id} fehlt`];
    const out: string[] = [];
    const frame = root.getBoundingClientRect();
    for (const element of root.querySelectorAll<HTMLElement>(
      'button, label, span, h2, p, th, li, strong',
    )) {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      if (box.width === 0) continue;
      // Breite Tabellen in einem Rollbereich sind gewollt
      let scrolls = false;
      for (let p = element.parentElement; p !== null && p !== root; p = p.parentElement) {
        if (p.scrollWidth > p.clientWidth + 1 && getComputedStyle(p).overflowX !== 'visible') {
          scrolls = true;
        }
      }
      if (scrolls) continue;
      const clipped =
        style.overflowX !== 'visible' &&
        style.overflowX !== 'auto' &&
        element.scrollWidth > element.clientWidth + 1;
      const outside = box.right > frame.right + 1 || box.left < frame.left - 1;
      const spills = element.tagName === 'BUTTON' && element.scrollWidth > element.clientWidth + 1;
      if (clipped || outside || spills) out.push(`${element.tagName} ${element.textContent ?? ''}`);
    }
    const keys = (root as HTMLElement).innerText.match(
      /\b(macros|plugins|scripts|pageKinds|linePresets|dialogs|errorReasons|commands|functions)\.[A-Za-z]\w+/g,
    );
    return [...out, ...(keys ?? [])];
  }, testId);

test('Neue Fenster auf Englisch: nichts abgeschnitten, nichts unübersetzt', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m11en-'));
  const file = await createSourceProject(dir);
  const { app, page } = await launchApp();
  try {
    // Kleines Fenster, damit zu lange Texte auffallen
    await setContentSize(app, 1024, 700);
    await open(app, page, file);
    await clickMenu(app, 'view.language.en');
    const check = async (testId: string, name: string): Promise<void> => {
      await expect(page.getByTestId(testId)).toBeVisible();
      await shot(page, `en-${name}`);
      expect(await layoutProblems(page, testId), name).toEqual([]);
    };
    const cancel = async (testId: string): Promise<void> => {
      await page.getByTestId(testId).getByTestId('dialog-cancel').click();
      await expect(page.getByTestId(testId)).toHaveCount(0);
    };

    await clickMenu(app, 'edit.selectAll');
    await expect.poll(async () => (await menuItem(app, 'edit.createMacro'))?.enabled).toBe(true);
    await clickMenu(app, 'edit.createMacro');
    for (const box of await page.getByTestId('macro-candidate-check').all()) await box.check();
    await page.getByTestId('macro-set-add').click();
    await check('macro-create', 'makro-erstellen');
    await cancel('macro-create');

    await page.evaluate((macro) => window.ecad.extensions.saveMacro({ macro }), fixtureMacro());
    await clickMenu(app, 'insert.macro');
    const library = page.getByTestId('macro-library');
    await library.getByTestId('macro-item').click();
    await check('macro-library', 'bibliothek');
    await library.getByTestId('dialog-ok').click();
    await check('macro-library', 'einfuegen');
    await cancel('macro-library');

    await page.getByTestId('tab-pages').click();
    await page.getByTestId('nav-new-page').click();
    await page.getByTestId('nav-page').last().click();
    await page.getByTestId('nav-edit').click();
    for (const kind of ['singleLine', 'fluid', 'process']) {
      await page.getByTestId('page-kind').selectOption(kind);
      await check('page-dialog', `seite-${kind}`);
    }
    await cancel('page-dialog');

    await clickMenu(app, 'tools.managePlugins');
    await stubOpenPath(
      app,
      join(process.cwd(), '../../examples/plugins/funktionstexte/plugin.json'),
    );
    await stubMessageBox(app, 1);
    await page.getByTestId('plugin-install').click();
    await expect(page.getByTestId('plugin-item')).toHaveCount(1);
    await check('plugins-window', 'erweiterungen');
    await page.locator('[data-command=fill]').click();
    await check('plugin-form', 'formular');
    await cancel('plugin-form');

    await clickMenu(app, 'tools.manageScripts');
    await page.getByTestId('script-example').selectOption('motorFeeders');
    await check('scripts-window', 'skripte');
    await page.getByTestId('script-run').click();
    await check('plugin-form', 'skript-formular');
    await cancel('plugin-form');
    await page.getByTestId('script-example').selectOption('motorTexts');
    await page.getByTestId('script-run').click();
    await check('plugin-message', 'meldung');
    await cancel('plugin-message');
    await expect(page.getByTestId('script-output')).not.toBeEmpty();
    await check('scripts-window', 'skripte-fehler');
    await cancel('scripts-window');
    await check('plugin-panel', 'ausgabe');
  } finally {
    await closeApp(app);
  }
});
