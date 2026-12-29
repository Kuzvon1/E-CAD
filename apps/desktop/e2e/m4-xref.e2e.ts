import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type {
  CrossReferenceHitRegion,
  CrossReferenceModel,
  DocumentState,
  EntityId,
  PageObject,
} from '@ecad/core/contracts';
import {
  canvasPixels,
  clickMenu,
  closeApp,
  displayListOfFile,
  dragPage,
  launchApp,
  pagePoint,
  placeAt,
  setContentSize,
  startPlacing,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';

/**
 * M4 E2E G1–G3 (docs/plans/M4.md, T7): Querverweise Spule ↔ Kontakte live, Navigation per Doppelklick,
 * Verlauf, Unterbrechungsstellen, Einstellungen, Layer, Migration und Pfadraster.
 *
 * Klickbereiche der Querverweise berechnet der Test aus der gespeicherten Datei mit core (dieselbe
 * Funktion `layoutCrossReferences` wie die App, gleiche Textmaße); ob die App sie live zeigt, prüfen der
 * Statushinweis beim Überfahren (`status-cross-reference`) und Pixelvergleiche.
 * Standardvorlage A3 quer: 8 Pfade à 48 mm ab x = 20 mm (Pfad 2 = 68–116 mm, Pfad 3 = 116–164 mm …).
 */

interface Analysis {
  readonly state: DocumentState;
  readonly model: CrossReferenceModel;
  pageId(number: number): EntityId;
  regions(objectId: EntityId): readonly CrossReferenceHitRegion[];
  symbols(pageNumber: number): readonly Extract<PageObject, { kind: 'symbol' }>[];
}

async function analyze(file: string): Promise<Analysis> {
  const { approximateTextMetrics, computeCrossReferences, layoutCrossReferences } =
    await import('@ecad/core');
  const state = await stateOfFile(file);
  const model = computeCrossReferences(state);
  const pageId = (number: number): EntityId => {
    const page = [...state.pages.values()].find((p) => p.number === number);
    if (page === undefined) throw new Error(`Seite ${String(number)} fehlt`);
    return page.id;
  };
  return {
    state,
    model,
    pageId,
    regions: (objectId) =>
      layoutCrossReferences(state, model, objectId, approximateTextMetrics)?.hitRegions ?? [],
    symbols: (pageNumber) => {
      const id = pageId(pageNumber);
      return [...state.pageObjects.values()].filter(
        (o): o is Extract<PageObject, { kind: 'symbol' }> => o.kind === 'symbol' && o.pageId === id,
      );
    },
  };
}

/** Punkt (mm), an dem `objectId` zuoberst getroffen wird (Raster 1 mm über seinen Hüllkörper). */
async function grabPoint(state: DocumentState, objectId: EntityId): Promise<[number, number]> {
  const { approximateTextMetrics, bindPageQueries, createDocumentEditor } =
    await import('@ecad/core');
  const editor = createDocumentEditor(state, { generateId: () => crypto.randomUUID() });
  const queries = bindPageQueries(editor, approximateTextMetrics);
  const object = state.pageObjects.get(objectId);
  if (object === undefined) throw new Error('Objekt fehlt');
  const box = queries.getBounds(object);
  for (let y = Math.ceil(box.minY / 100); y <= box.maxY / 100; y++) {
    for (let x = Math.ceil(box.minX / 100); x <= box.maxX / 100; x++) {
      const hit = queries.hitTest(object.pageId, { x: x * 100, y: y * 100 }, 50)[0];
      if (hit?.objectId === objectId) return [x, y];
    }
  }
  throw new Error('kein Griffpunkt');
}

/** Mitte eines Klickbereichs in mm. */
const centerMm = (region: CrossReferenceHitRegion): [number, number] => [
  (region.box.minX + region.box.maxX) / 200,
  (region.box.minY + region.box.maxY) / 200,
];

async function hoverMm(page: Page, [x, y]: readonly [number, number]): Promise<void> {
  const p = await pagePoint(page, x, y);
  await page.mouse.move(p.x, p.y);
}

/** Überfährt den Klickbereich und erwartet den Zieltext im Statushinweis. */
async function expectHint(page: Page, region: CrossReferenceHitRegion, text: string) {
  await page.mouse.move(5, 5);
  await hoverMm(page, centerMm(region));
  await expect(page.getByTestId('status-cross-reference')).toContainText(text);
}

/**
 * Wartet, bis eine laufende Sprungmarkierung (`JumpMarkerMs`, 1 s) abgelaufen und das Bild neu gezeichnet ist. Die
 * Wartezeit läuft als Timer in der Seite: Er feuert nach dem früher gestellten Timer der Markierung.
 */
async function jumpMarkerGone(page: Page): Promise<void> {
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1_000)));
  await waitForRender(page);
}

async function openPage(page: Page, pageId: EntityId): Promise<void> {
  await page.getByTestId('tab-pages').click();
  await page.locator(`[data-testid=nav-page][data-page-id="${pageId}"]`).dblclick();
  await expect(page.locator(`[data-testid=nav-page][data-page-id="${pageId}"]`)).toHaveAttribute(
    'aria-current',
    'page',
  );
  await waitForRender(page);
}

/** Seitennummer der aktuellen Seite setzen (Seitendialog). */
async function renumberCurrentPage(page: Page, number: number): Promise<void> {
  await page.getByTestId('tab-pages').click();
  await page.locator('[data-testid=nav-page][aria-current=page]').click();
  await page.getByTestId('nav-edit').click();
  await page.getByTestId('page-number').fill(String(number));
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('page-dialog')).toHaveCount(0);
}

/** Symbol an (x, y) mm platzieren und dem Betriebsmittel `designation` zuordnen. */
async function placeAssigned(
  page: Page,
  query: string,
  at: readonly [number, number],
  designation: string,
  assign: boolean,
): Promise<void> {
  await startPlacing(page, query);
  await placeAt(page, [at]);
  await page.getByTestId('tool-select').click();
  const p = await pagePoint(page, at[0], at[1]);
  await page.mouse.click(p.x, p.y);
  const field = page.getByTestId('prop-device.designation');
  await expect(field).toBeVisible();
  if (!assign) return;
  await field.fill(designation);
  await field.press('Enter');
  await page.getByTestId('assign-dialog').getByTestId('dialog-ok').click();
  await expect(page.getByTestId('assign-dialog')).toHaveCount(0);
}

async function newPage(page: Page, number: number): Promise<void> {
  await page.getByTestId('tab-pages').click();
  const before = await page.getByTestId('nav-page').count();
  await page.getByTestId('nav-new-page').click();
  await expect(page.getByTestId('nav-page')).toHaveCount(before + 1);
  await waitForRender(page);
  await renumberCurrentPage(page, number);
}

/**
 * Speichert eine Änderung. Sie kommt per IPC an: erst speichern, wenn das Projekt als geändert gilt. Sonst ist
 * „nicht geändert“ schon vor dem Speichern erfüllt, und die Datei wird mit dem alten Stand gelesen.
 */
async function save(app: ElectronApplication, page: Page): Promise<void> {
  await expect(page.getByTestId('status-dirty')).toBeVisible();
  await clickMenu(app, 'file.save');
  await expect(page.getByTestId('status-dirty')).toHaveCount(0);
}

/** Display-Liste mit neutralisierten IDs gegen die Referenz (ECAD_UPDATE_GOLDEN=1 erzeugt neu). */
function compareGolden(json: string, name: string): void {
  const normalized = json.replace(
    /\b(?!00000000-0000-4000-8000-)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g,
    '<id>',
  );
  const reference = join(import.meta.dirname, 'golden', name);
  if (process.env['ECAD_UPDATE_GOLDEN'] === '1') {
    writeFileSync(reference, normalized);
  } else if (!existsSync(reference)) {
    throw new Error(`Referenz fehlt: ${reference} (mit ECAD_UPDATE_GOLDEN=1 bewusst neu erzeugen)`);
  }
  expect(normalized).toBe(readFileSync(reference, 'utf8'));
}

/** Seiten 3 (Spule -K1), 5 (Schließer) und 7 (Öffner), alle -K1; gespeichert unter `file`. */
async function buildCoilWithContacts(
  app: ElectronApplication,
  page: Page,
  file: string,
): Promise<void> {
  await clickMenu(app, 'file.new');
  await waitForRender(page);
  await renumberCurrentPage(page, 3);
  // Spule auf Seite 3, Pfad 2 (Auto-BMK -K1)
  await placeAssigned(page, 'Schützspule', [100, 100], '-K1', false);
  await expect(page.getByTestId('prop-device.designation')).toHaveValue('-K1');
  await newPage(page, 5);
  await placeAssigned(page, 'Schließer', [140, 100], '-K1', true); // Pfad 3
  await newPage(page, 7);
  await placeAssigned(page, 'Öffner', [40, 100], '-K1', true); // Pfad 1
  await page.keyboard.press('Escape');
  await stubSavePath(app, file);
  await clickMenu(app, 'file.saveAs');
  await expect(page.getByTestId('status-file')).toContainText('.ecad');
}

test('G1: Spule Seite 3, Kontakte Seite 5/7 – live aktualisiert, Doppelklick, Zurück, Speichern/Öffnen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m4g1-'));
  const file = join(dir, 'm4-xref.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await buildCoilWithContacts(app, page, file);

    let a = await analyze(file);
    const coil = a.symbols(3)[0];
    const no = a.symbols(5)[0];
    const nc = a.symbols(7)[0];
    if (coil === undefined || no === undefined || nc === undefined)
      throw new Error('Symbole fehlen');
    // Kontaktspiegel der Spule nennt /5.3 und /7.1, die Kontakte zeigen /3.2
    const coilRefs = a.model.getObjectReferences(coil.id);
    expect(coilRefs?.contactMirror?.auxiliary.no.map((e) => e.target.text)).toEqual(['/5.3']);
    expect(coilRefs?.contactMirror?.auxiliary.nc.map((e) => e.target.text)).toEqual(['/7.1']);
    expect(a.model.getObjectReferences(no.id)?.targets.map((t) => t.text)).toEqual(['/3.2']);
    expect(a.model.getObjectReferences(nc.id)?.targets.map((t) => t.text)).toEqual(['/3.2']);

    // In der App: Seite 3 zeigt beide Einträge (Statushinweis beim Überfahren)
    await openPage(page, a.pageId(3));
    const toNo = a.regions(coil.id).find((r) => r.target.objectId === no.id);
    const toNc = a.regions(coil.id).find((r) => r.target.objectId === nc.id);
    if (toNo === undefined || toNc === undefined) throw new Error('Klickbereiche fehlen');
    await expectHint(page, toNo, '/5.3');
    await expectHint(page, toNc, '/7.1');
    // Kontakt auf Seite 5 zeigt /3.2
    await openPage(page, a.pageId(5));
    const noText = a.regions(no.id)[0];
    if (noText === undefined) throw new Error('Querverweis am Kontakt fehlt');
    await expectHint(page, noText, '/3.2');

    // Kontakt auf Seite 5 in Pfad 5 verschieben → Seite 3 zeigt /5.5 ohne Neuladen
    await page.mouse.move(5, 5);
    await dragPage(page, [140, 100], [240, 100]);
    await save(app, page);
    a = await analyze(file);
    await openPage(page, a.pageId(3));
    const moved = a.regions(coil.id).find((r) => r.target.objectId === no.id);
    if (moved === undefined) throw new Error('Klickbereich fehlt');
    expect(moved.target.text).toBe('/5.5');
    await expectHint(page, moved, '/5.5');

    // Kontakt auf Seite 7 löschen → Eintrag weg (Bild ändert sich), Undo → wieder da (Bild gleich)
    await page.mouse.move(5, 5);
    await waitForRender(page);
    const withNc = await canvasPixels(page);
    await openPage(page, a.pageId(7));
    const ncAt = await pagePoint(page, 40, 100);
    await page.mouse.click(ncAt.x, ncAt.y);
    await clickMenu(app, 'edit.delete');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await openPage(page, a.pageId(3));
    await page.mouse.move(5, 5);
    await waitForRender(page);
    expect(await canvasPixels(page)).not.toBe(withNc);
    await hoverMm(page, centerMm(toNc));
    await expect(page.getByTestId('status-cross-reference')).toHaveCount(0);
    await clickMenu(app, 'edit.undo');
    await page.mouse.move(5, 5);
    // Undo kommt per IPC an: Bild abfragen, bis es wieder dem Stand vor dem Löschen entspricht
    await expect
      .poll(async () => {
        await waitForRender(page);
        return canvasPixels(page);
      })
      .toBe(withNc);

    // Doppelklick auf den Spiegeleintrag → Seite 5 offen, Schließer ausgewählt
    const target = await pagePoint(page, ...centerMm(moved));
    await page.mouse.dblclick(target.x, target.y);
    await expect(
      page.locator(`[data-testid=nav-page][data-page-id="${a.pageId(5)}"]`),
    ).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('status-selection')).toContainText('1');
    await expect(page.getByTestId('prop-symbol.functionKind').locator('option:checked')).toHaveText(
      'Schließer',
    );
    // Zurück (Alt+←) → Seite 3; Vor → wieder Seite 5
    await clickMenu(app, 'edit.navigateBack');
    await expect(
      page.locator(`[data-testid=nav-page][data-page-id="${a.pageId(3)}"]`),
    ).toHaveAttribute('aria-current', 'page');
    await clickMenu(app, 'edit.navigateForward');
    await expect(
      page.locator(`[data-testid=nav-page][data-page-id="${a.pageId(5)}"]`),
    ).toHaveAttribute('aria-current', 'page');
    await clickMenu(app, 'edit.navigateBack');

    // Querverweis folgen über das Menü (Auswahl = Kontakt) springt zur Spule
    await openPage(page, a.pageId(7));
    await page.mouse.click(ncAt.x, ncAt.y);
    await clickMenu(app, 'edit.followCrossReference');
    await expect(
      page.locator(`[data-testid=nav-page][data-page-id="${a.pageId(3)}"]`),
    ).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('prop-symbol.functionKind').locator('option:checked')).toHaveText(
      'Schützspule',
    );

    // Speichern, schließen, öffnen → gleiche Querverweise; Display-Liste Seite 3 gegen die Referenz
    await save(app, page);
    await clickMenu(app, 'file.close');
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await waitForRender(page);
    a = await analyze(file);
    await openPage(page, a.pageId(3));
    await expectHint(page, moved, '/5.5');
    compareGolden(await displayListOfFile(file, 0), 'm4-xref.displaylist.json');
  } finally {
    await closeApp(app);
  }
});

test('G2: Unterbrechungsstellen, Einstellungen Liste/aus, Layer crossReferences ausblenden', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m4g2-'));
  const file = join(dir, 'm4-g2.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await buildCoilWithContacts(app, page, file);
    let a = await analyze(file);

    // Unterbrechungsstelle X1 auf Seite 3 und Seite 5
    for (const number of [3, 5]) {
      await openPage(page, a.pageId(number));
      await clickMenu(app, 'insert.continuation');
      await page.getByTestId('continuation-name').fill('X1');
      await page.getByTestId('dialog-ok').click();
      await hoverMm(page, [300, 60]);
      const p = await pagePoint(page, 300, 60);
      await page.mouse.click(p.x, p.y);
      await page.keyboard.press('Escape');
      await page.getByTestId('tool-select').click();
    }
    await save(app, page);
    a = await analyze(file);
    const x1 = (number: number) =>
      [...a.state.pageObjects.values()].find(
        (o) => o.kind === 'continuation' && o.pageId === a.pageId(number),
      );
    const x1on3 = x1(3);
    const x1on5 = x1(5);
    if (x1on3 === undefined || x1on5 === undefined) throw new Error('Unterbrechungsstellen fehlen');
    const r3 = a.regions(x1on3.id)[0];
    const r5 = a.regions(x1on5.id)[0];
    if (r3 === undefined || r5 === undefined) throw new Error('Querverweise fehlen');
    expect(r3.target.text).toMatch(/^\/5\./);
    expect(r5.target.text).toMatch(/^\/3\./);
    // Seite 5 ist offen: Gegenort steht dran, Doppelklick springt nach Seite 3
    await expectHint(page, r5, r5.target.text);
    const p5 = await pagePoint(page, ...centerMm(r5));
    await page.mouse.dblclick(p5.x, p5.y);
    await expect(
      page.locator(`[data-testid=nav-page][data-page-id="${a.pageId(3)}"]`),
    ).toHaveAttribute('aria-current', 'page');
    // Sprung zoomt heran: für die Koordinaten der Hilfsfunktionen wieder ganze Seite
    await page.getByTestId('zoom-fit').click();
    await expectHint(page, r3, r3.target.text);

    // Einstellung Kontaktspiegel „Liste“ → Spule zeigt die Zielliste als Text
    const coil = a.symbols(3)[0];
    if (coil === undefined) throw new Error('Spule fehlt');
    await clickMenu(app, 'file.projectProperties');
    await page.getByTestId('project-xref-contactMirror').selectOption('list');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('project-dialog')).toHaveCount(0);
    await save(app, page);
    a = await analyze(file);
    expect(a.state.settings.crossReferences.contactMirror).toBe('list');
    const list = a.regions(coil.id);
    expect(list.map((r) => r.target.text)).toEqual(['/5.3', '/7.1']);
    const first = list[0];
    if (first === undefined) throw new Error('Liste fehlt');
    await expectHint(page, first, '/5.3');
    // Undo nimmt die Einstellung in einem Schritt zurück (Fokus nicht in einem Eingabefeld, sonst
    // wirkt Strg+Z dort)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await clickMenu(app, 'edit.undo');
    await save(app, page);
    expect((await analyze(file)).state.settings.crossReferences.contactMirror).toBe('table');
    await clickMenu(app, 'edit.redo');

    // „aus“ → nichts an der Spule
    await clickMenu(app, 'file.projectProperties');
    await page.getByTestId('project-xref-contactMirror').selectOption('off');
    await page.getByTestId('dialog-ok').click();
    await save(app, page);
    a = await analyze(file);
    expect(a.regions(coil.id)).toEqual([]);
    await page.mouse.move(5, 5);
    await hoverMm(page, centerMm(first));
    await expect(page.getByTestId('status-cross-reference')).toHaveCount(0);

    // Layer crossReferences ausblenden → keine Querverweise mehr (auch an X1), Objekte bleiben
    await page.mouse.move(5, 5);
    // Die Sprungmarkierung des Doppelklicks oben liegt bis zu 1 s auf dem Overlay und darf nicht ins
    // Vergleichsbild.
    await jumpMarkerGone(page);
    const shown = await canvasPixels(page);
    const objects = await page.getByTestId('status-objects').textContent();
    await page.getByTestId('layer-visible-crossReferences').uncheck();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    expect(await canvasPixels(page)).not.toBe(shown);
    await expect(page.getByTestId('status-objects')).toHaveText(objects ?? '');
    await hoverMm(page, centerMm(r3));
    await expect(page.getByTestId('status-cross-reference')).toHaveCount(0);
    await page.getByTestId('layer-visible-crossReferences').check();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    await expect.poll(async () => (await canvasPixels(page)) === shown).toBe(true);
  } finally {
    await closeApp(app);
  }
});

test('G3: schema-v4 öffnen (Querverweise, Layer, Backup); Vorlage mit 10 Pfaden zuweisen', async () => {
  const fixture = resolve(process.cwd(), '../../packages/db/test/fixtures/schema-v4.ecad');
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m4g3-'));
  const copy = join(dir, 'schema-v4.ecad');
  copyFileSync(fixture, copy);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, copy);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-file')).toContainText('schema-v4.ecad');
    await expect(page.getByTestId('status-migration')).toBeVisible();
    await waitForRender(page);
    await expect(page.getByTestId('layer-row-crossReferences')).toBeVisible();
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    // Bild wie M3 plus Querverweise (Hauptdarstellung + Nebendarstellung desselben Betriebsmittels)
    await expect(page.getByTestId('scene-canvas')).toHaveScreenshot('m4-schema-v4.png', {
      maxDiffPixelRatio: 0.002,
    });
    // Ohne Querverweis-Layer: Bild wie vor M4 bis auf die Querverweise (nur Messung der Differenz)
    const withXref = await canvasPixels(page);
    await page.getByTestId('layer-visible-crossReferences').uncheck();
    await page.mouse.move(5, 5);
    await waitForRender(page);
    expect(await canvasPixels(page)).not.toBe(withXref);
    await page.getByTestId('layer-visible-crossReferences').check();

    // Speichern legt ein Backup an
    await save(app, page);
    expect(readdirSync(dir).some((name) => name.includes('backup'))).toBe(true);

    // Vorlage mit 10 Pfaden importieren und der ersten Seite zuweisen
    const { defaultTitleBlockTemplate } = await import('@ecad/core');
    const { TitleBlockFormat } = await import('@ecad/core/contracts');
    const definition = defaultTitleBlockTemplate.definition;
    const templateFile = join(dir, 'zehn-pfade.ecadframe.json');
    writeFileSync(
      templateFile,
      JSON.stringify({
        format: TitleBlockFormat.id,
        formatVersion: TitleBlockFormat.version,
        name: 'Standard 10 Pfade',
        definition: {
          ...definition,
          frame: { ...definition.frame, zones: { ...definition.frame.zones, columnCount: 10 } },
        },
      }),
    );
    const before = await analyze(copy);
    const { computePagePaths, getOrderedPages } = await import('@ecad/core');
    const [page1, page2] = getOrderedPages(before.state);
    if (page1 === undefined || page2 === undefined) throw new Error('Seiten fehlen');
    expect(computePagePaths(before.state, page2.id).columns.length).toBe(8);
    // Hauptdarstellung auf Seite 1, Nebendarstellung bei x = 60 mm auf Seite 2 (Pfad 1)
    const main = [...before.state.pageObjects.values()].find(
      (o) => (before.model.getObjectReferences(o.id)?.contactMirror ?? null) !== null,
    );
    const secondary = before
      .symbols(2)
      .find((o) => main?.kind === 'symbol' && o.deviceId === main.deviceId);
    if (main === undefined || secondary === undefined) throw new Error('Darstellungen fehlen');
    expect(secondary.position).toEqual({ x: 6_000, y: 4_000 });

    await page.getByTestId('open-templates').click();
    const rows = await page.getByTestId('template-row').count();
    await stubOpenPath(app, templateFile);
    await page.getByTestId('template-import').click();
    await expect(page.getByTestId('template-row')).toHaveCount(rows + 1);
    await page.getByTestId('dialog-cancel').click();
    await openPage(page, page2.id);
    await page.locator('[data-testid=nav-page][aria-current=page]').click();
    await page.getByTestId('nav-edit').click();
    const option = page
      .getByTestId('page-template')
      .locator('option', { hasText: 'Standard 10 Pfade' });
    const value = await option.getAttribute('value');
    await page.getByTestId('page-template').selectOption(value ?? '');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('page-dialog')).toHaveCount(0);
    await waitForRender(page);
    // 8 mm nach rechts: bei 8 Pfaden noch Pfad 1 (bis 73,1 mm), bei 10 Pfaden Pfad 2 (ab 63,5 mm)
    await page.getByTestId('zoom-fit').click();
    await page.mouse.move(5, 5);
    // Griffpunkt: ein Punkt, an dem die Nebendarstellung (nicht eine Leitung) zuoberst getroffen wird
    const grab = await grabPoint(before.state, secondary.id);
    await dragPage(page, grab, [grab[0] + 8, grab[1]]);
    await save(app, page);

    const after = await analyze(copy);
    expect(after.state.pageObjects.get(secondary.id)).toMatchObject({
      position: { x: 6_800, y: 4_000 },
    });
    expect(computePagePaths(after.state, page2.id).columns.map((c) => c.label)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
    ]);
    // Pfadnummern am Rahmen 1–10
    expect(await displayListOfFile(copy, 1)).toContain('"text": "10"');
    // Querverweise passen sich an: der Spiegel der Hauptdarstellung nennt Pfad 2 – auch live in der App
    const region = after.regions(main.id).find((r) => r.target.objectId === secondary.id);
    if (region === undefined) throw new Error('Klickbereich fehlt');
    expect(region.target.text).toBe('/2.2');
    await openPage(page, page1.id);
    await page.getByTestId('zoom-fit').click();
    await expectHint(page, region, '/2.2');
  } finally {
    await closeApp(app);
  }
});
