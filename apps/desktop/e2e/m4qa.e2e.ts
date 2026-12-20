import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type {
  CrossReferenceHitRegion,
  CrossReferenceModel,
  DocumentState,
  EntityId,
  PageObject,
} from '@ecad/core/contracts';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  pagePoint,
  placeAt,
  setContentSize,
  startPlacing,
  stateOfFile,
  stubSavePath,
  waitForRender,
} from './helpers';

/**
 * M4 T8 (QA): Gesamtabnahme in der App über G1–G3 hinaus. Spule Seite 3, Kontakte Seite 5/7:
 * Kontakt per Ausschneiden/Einfügen auf eine andere Seite → Spiegel live; Undo; Seite umnummerieren →
 * Querverweise live. Zustand der Querverweise aus der gespeicherten Datei (core), Live-Anzeige über den
 * Statushinweis beim Überfahren (wie m4-xref.e2e.ts).
 * Standardvorlage A3 quer: 8 Pfade à 48 mm (Pfad 1 bis 73 mm, Pfad 5 = 217–265 mm).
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

async function openPage(page: Page, pageId: EntityId): Promise<void> {
  await page.getByTestId('tab-pages').click();
  await page.locator(`[data-testid=nav-page][data-page-id="${pageId}"]`).dblclick();
  await expect(page.locator(`[data-testid=nav-page][data-page-id="${pageId}"]`)).toHaveAttribute(
    'aria-current',
    'page',
  );
  await waitForRender(page);
}

async function renumberCurrentPage(page: Page, number: number): Promise<void> {
  await page.getByTestId('tab-pages').click();
  await page.locator('[data-testid=nav-page][aria-current=page]').click();
  await page.getByTestId('nav-edit').click();
  await page.getByTestId('page-number').fill(String(number));
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('page-dialog')).toHaveCount(0);
}

async function newPage(page: Page, number: number): Promise<void> {
  await page.getByTestId('tab-pages').click();
  const before = await page.getByTestId('nav-page').count();
  await page.getByTestId('nav-new-page').click();
  await expect(page.getByTestId('nav-page')).toHaveCount(before + 1);
  await waitForRender(page);
  await renumberCurrentPage(page, number);
}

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

async function save(app: ElectronApplication, page: Page): Promise<void> {
  await clickMenu(app, 'file.save');
  await expect(page.getByTestId('status-dirty')).toHaveCount(0);
}

/** Überfährt den Klickbereich und erwartet den Zieltext im Statushinweis. */
async function expectHint(page: Page, region: CrossReferenceHitRegion, text: string) {
  await page.mouse.move(5, 5);
  const p = await pagePoint(
    page,
    (region.box.minX + region.box.maxX) / 200,
    (region.box.minY + region.box.maxY) / 200,
  );
  await page.mouse.move(p.x, p.y);
  await expect(page.getByTestId('status-cross-reference')).toContainText(text);
}

const auxTexts = (a: Analysis, coil: EntityId, column: 'no' | 'nc'): string[] =>
  a.model.getObjectReferences(coil)?.contactMirror?.auxiliary[column].map((e) => e.target.text) ??
  [];

test('T8: Kontakt ausschneiden/einfügen auf andere Seite, Undo, Seite umnummerieren – Spiegel live', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m4qa-'));
  const file = join(dir, 'm4qa.ecad');
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await renumberCurrentPage(page, 3);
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

    let a = await analyze(file);
    const coil = a.symbols(3)[0]?.id;
    if (coil === undefined) throw new Error('Spule fehlt');
    expect(auxTexts(a, coil, 'no')).toEqual(['/5.3']);
    expect(auxTexts(a, coil, 'nc')).toEqual(['/7.1']);

    // Seite 5: Schließer ausschneiden → Seite 7 bei 240 mm (Pfad 5) einfügen, Kennzeichen beibehalten
    await openPage(page, a.pageId(5));
    const noAt = await pagePoint(page, 140, 100);
    await page.mouse.click(noAt.x, noAt.y);
    await expect(page.getByTestId('status-selection')).toContainText('1');
    await clickMenu(app, 'edit.cut');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await openPage(page, a.pageId(7));
    await expect.poll(async () => (await menuItem(app, 'edit.paste'))?.enabled).toBe(true);
    await clickMenu(app, 'edit.paste');
    const target = await pagePoint(page, 240, 100);
    await page.mouse.move(target.x, target.y);
    await page.mouse.click(target.x, target.y);
    await page.getByTestId('paste-mode-keep').check();
    await page.getByTestId('paste-dialog').getByTestId('dialog-ok').click();
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 2');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-dirty')).toBeVisible();
    await save(app, page);
    a = await analyze(file);
    expect(a.symbols(5)).toHaveLength(0);
    const pasted = a.symbols(7).find((o) => o.position.x > 20_000);
    if (pasted === undefined) throw new Error('eingefügter Schließer fehlt');
    const [noPath] = auxTexts(a, coil, 'no');
    expect(noPath).toMatch(/^\/7\.\d$/);
    expect(a.model.getObjectReferences(pasted.id)?.targets.map((t) => t.text)).toEqual(['/3.2']);
    // live in der App: Seite 3 zeigt den neuen Ort im Spiegel
    await openPage(page, a.pageId(3));
    const toPasted = a.regions(coil).find((r) => r.target.objectId === pasted.id);
    if (toPasted === undefined) throw new Error('Klickbereich fehlt');
    await expectHint(page, toPasted, noPath ?? '');

    // Undo (Einfügen, dann Ausschneiden) → Schließer wieder auf Seite 5, Spiegel /5.3
    await page.mouse.move(5, 5);
    await clickMenu(app, 'edit.undo');
    await clickMenu(app, 'edit.undo');
    await expect
      .poll(async () => {
        await save(app, page);
        const b = await analyze(file);
        return auxTexts(b, coil, 'no');
      })
      .toEqual(['/5.3']);

    // Seite 7 in Seite 8 umnummerieren → Spiegel nennt /8.1, live auf Seite 3
    a = await analyze(file);
    await openPage(page, a.pageId(7));
    await renumberCurrentPage(page, 8);
    await expect(page.getByTestId('status-dirty')).toBeVisible();
    await save(app, page);
    a = await analyze(file);
    expect(auxTexts(a, coil, 'nc')).toEqual(['/8.1']);
    const nc = a.symbols(8)[0]?.id;
    expect(a.model.getObjectReferences(nc ?? '')?.targets.map((t) => t.text)).toEqual(['/3.2']);
    await openPage(page, a.pageId(3));
    const toNc = a.regions(coil).find((r) => r.target.objectId === nc);
    if (toNc === undefined) throw new Error('Klickbereich fehlt');
    await expectHint(page, toNc, '/8.1');
  } finally {
    await closeApp(app);
  }
});
