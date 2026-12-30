/**
 * M13 T6: Texte auf der Zeichenfläche ziehen, mit Pfeiltasten schieben und zurücksetzen (ADR 0084;
 * docs/plans/M13.md, „T6 im Detail“, Abnahme 1 bis 5).
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type {
  DocumentState,
  EntityId,
  MovableText,
  MovableTextKind,
  PageObject,
  Point,
} from '@ecad/core/contracts';
import { latin1, streamOf } from '../../../packages/io/test/helpers';
import {
  clickMenu,
  closeApp,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { createTextProject, type TextProject } from './m13-texts.fixture';
import { parsePdf } from './m15-links.parse';

interface Session {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly project: TextProject;
  readonly dir: string;
  /** Speichert und liest den Stand aus der Datei. */
  readonly state: () => Promise<DocumentState>;
}

async function open(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await expect(page.getByTestId('status-file')).toContainText('.ecad');
  await waitForRender(page);
}

async function start(run: (session: Session) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-m13t-'));
  const project = await createTextProject(dir, {
    coil: ['coils', 'coil.contactor'],
    contact: ['contacts', 'contact.no'],
  });
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await open(app, page, project.file);
    let saves = 0;
    const state = async (): Promise<DocumentState> => {
      const name = `stand${String((saves += 1))}.ecad`;
      await stubSavePath(app, join(dir, name));
      await clickMenu(app, 'file.saveAs');
      await expect(page.getByTestId('status-file')).toContainText(name);
      await expect(page.getByTestId('status-dirty')).toHaveCount(0);
      return stateOfFile(join(dir, name));
    };
    await run({ app, page, project, dir, state });
  } finally {
    await closeApp(app);
  }
}

async function textOf(
  state: DocumentState,
  objectId: EntityId,
  kind: MovableTextKind,
  key?: string,
): Promise<MovableText> {
  const core = await import('@ecad/core');
  const text = core
    .getMovableTexts(
      state,
      core.computeCrossReferences(state),
      objectId,
      core.approximateTextMetrics,
    )
    .find((t) => t.kind === kind && (key === undefined || t.key === key));
  if (text === undefined) throw new Error(`Text fehlt: ${kind} ${key ?? ''}`);
  return text;
}

/** Mitte der ersten Textzeile (mm). */
function grab(text: MovableText): [number, number] {
  const [area] = text.areas;
  if (area === undefined) throw new Error('keine Fläche');
  return [(area.minX + area.maxX) / 200, (area.minY + area.maxY) / 200];
}

async function clickMm(page: Page, [x, y]: readonly [number, number]): Promise<void> {
  const p = await pagePoint(page, x, y);
  await page.mouse.click(p.x, p.y);
}

/** Drückt auf `from` (mm) und zieht um `by` (mm); ohne Loslassen. */
async function dragStart(
  page: Page,
  from: readonly [number, number],
  by: readonly [number, number],
): Promise<void> {
  const a = await pagePoint(page, from[0], from[1]);
  const b = await pagePoint(page, from[0] + by[0], from[1] + by[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
}

async function drag(
  page: Page,
  from: readonly [number, number],
  by: readonly [number, number],
): Promise<void> {
  await dragStart(page, from, by);
  await page.mouse.up();
}

const offsetOf = async (
  state: DocumentState,
  objectId: EntityId,
  kind: MovableTextKind,
  key?: string,
): Promise<Point> => (await textOf(state, objectId, kind, key)).offset;

/** Versatz auf dem 0,5-mm-Raster und höchstens einen Rasterschritt neben dem Sollwert. */
function expectOnGrid(offset: Point, x: number, y: number): void {
  expect(Math.abs(offset.x % 50)).toBe(0);
  expect(Math.abs(offset.y % 50)).toBe(0);
  expect(Math.abs(offset.x - x)).toBeLessThanOrEqual(50);
  expect(Math.abs(offset.y - y)).toBeLessThanOrEqual(50);
}

const symbolAt = (state: DocumentState, id: EntityId): Point => {
  const o = state.pageObjects.get(id);
  if (o?.kind !== 'symbol') throw new Error('kein Symbol');
  return o.position;
};

async function openPage(page: Page, pageId: EntityId): Promise<void> {
  await page.getByTestId('tab-pages').click();
  const entry = page.locator(`[data-testid=nav-page][data-page-id="${pageId}"]`);
  await entry.dblclick();
  await expect(entry).toHaveAttribute('aria-current', 'page');
  await waitForRender(page);
}

/** Alle Texte der PDF-Ausgabe mit ihrer Lage (Seiteneinheiten 1/100 mm), je „Seite|Text“. */
async function exportTexts(
  app: ElectronApplication,
  page: Page,
  file: string,
): Promise<Map<string, Point>> {
  await stubSavePath(app, file);
  await clickMenu(app, 'file.export.projectPdf');
  await expect(page.getByTestId('message')).toContainText('Export fertig', { timeout: 30_000 });
  await page.getByTestId('message').click();
  const pdf = parsePdf(new Uint8Array(readFileSync(file)));
  const streams = [...pdf.objects.keys()]
    .filter((id) => pdf.objects.get(id)?.stream !== null)
    .map((id) => latin1(streamOf(pdf, id)));
  const unicode = new Map<string, string>();
  for (const stream of streams) {
    for (const block of stream.matchAll(/beginbfchar\n([\s\S]*?)\nendbfchar/g)) {
      for (const m of (block[1] ?? '').matchAll(/<([0-9A-F]{4})> <([0-9A-F]+)>/g)) {
        unicode.set(m[1] ?? '', String.fromCharCode(parseInt(m[2] ?? '0', 16)));
      }
    }
  }
  const out = new Map<string, Point>();
  let sheet = 0;
  for (const stream of streams.filter((s) => s.includes(' Tm\n'))) {
    sheet += 1;
    for (const m of stream.matchAll(/^\S+ \S+ \S+ \S+ (\S+) (\S+) Tm\n<([0-9A-F]+)> Tj$/gm)) {
      const text = (m[3] ?? '')
        .match(/.{4}/g)
        ?.map((g) => unicode.get(g) ?? '?')
        .join('');
      out.set(`${String(sheet)}|${text ?? ''}`, { x: Number(m[1]), y: Number(m[2]) });
    }
  }
  return out;
}

test('A2: alle sechs Textarten ziehen; Speichern, Öffnen und PDF zeigen dieselbe Lage', async () => {
  test.setTimeout(240_000);
  await start(async ({ app, page, project, dir, state }) => {
    const { coilId, contactId, wireId, potentialId, continuationId, pageIds } = project;
    const before = await state();
    const tagKey = (await textOf(before, coilId, 'slot')).key;
    const pdfBefore = await exportTexts(app, page, join(dir, 'vorher.pdf'));

    const core = await import('@ecad/core');
    const slots = core
      .getMovableTexts(
        before,
        core.computeCrossReferences(before),
        coilId,
        core.approximateTextMetrics,
      )
      .filter((t) => t.kind === 'slot');
    // Kennzeichen und Funktionstext
    expect(slots.length).toBeGreaterThanOrEqual(2);

    const moves: [EntityId, MovableTextKind, string | undefined, [number, number]][] = [
      [coilId, 'slot', tagKey, [-12, -8]],
      [coilId, 'slot', slots.find((t) => t.key !== tagKey)?.key, [14, 6]],
      [coilId, 'contactMirror', undefined, [-20, -10]],
      [wireId, 'wireLabel', undefined, [6, -7]],
      [potentialId, 'connectorLabel', undefined, [10, 8]],
      [continuationId, 'connectorLabel', undefined, [-10, 12]],
    ];
    for (const [id, kind, key, by] of moves) {
      const from = grab(await textOf(before, id, kind, key));
      await dragStart(page, from, by);
      if (kind === 'contactMirror') {
        await page.screenshot({ path: 'test-results/m13-texts-drag-mirror.png' });
      }
      await page.mouse.up();
      await expect(page.getByTestId('status-text-move')).toContainText('Text gewählt');
      await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
    }
    await page.screenshot({ path: 'test-results/m13-texts-moved.png' });
    await openPage(page, pageIds[1]);
    await drag(page, grab(await textOf(before, contactId, 'crossReference')), [16, -6]);
    await openPage(page, pageIds[0]);

    const after = await state();
    for (const [id, kind, key, by] of moves) {
      expectOnGrid(await offsetOf(after, id, kind, key), by[0] * 100, by[1] * 100);
    }
    expectOnGrid(await offsetOf(after, contactId, 'crossReference'), 1600, -600);
    // Die Objekte selbst sind liegen geblieben.
    expect(symbolAt(after, coilId)).toEqual(symbolAt(before, coilId));
    expect(symbolAt(after, contactId)).toEqual(symbolAt(before, contactId));
    for (const id of [wireId, potentialId, continuationId]) {
      const strip = (o: PageObject | undefined) => ({ ...o, label: null });
      expect(strip(after.pageObjects.get(id))).toEqual(strip(before.pageObjects.get(id)));
    }

    // Neu öffnen: Die Texte lassen sich an der neuen Lage anfassen.
    const saved = join(dir, 'fertig.ecad');
    await stubSavePath(app, saved);
    await clickMenu(app, 'file.saveAs');
    await expect(page.getByTestId('status-file')).toContainText('fertig.ecad');
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await open(app, page, saved);
    await openPage(page, pageIds[0]);
    await clickMm(page, grab(await textOf(after, coilId, 'contactMirror')));
    await expect(page.getByTestId('status-text-move')).toContainText('Text gewählt');
    await page.screenshot({ path: 'test-results/m13-texts-reopened.png' });
    const reopened = await state();
    expect(reopened.pageObjects.get(coilId)).toEqual(after.pageObjects.get(coilId));

    // PDF: dieselbe Verschiebung wie in der Datei (Kennzeichen und Kontaktspiegel).
    const pdfAfter = await exportTexts(app, page, join(dir, 'nachher.pdf'));
    const delta = (match: (key: string) => boolean): Point[] =>
      [...pdfBefore]
        .filter(([key]) => match(key))
        .map(([key, a]) => {
          const b = pdfAfter.get(key);
          if (b === undefined) throw new Error(`fehlt im PDF: ${key}`);
          return { x: Math.round(b.x - a.x), y: Math.round(b.y - a.y) };
        });
    const tag = await offsetOf(after, coilId, 'slot', tagKey);
    const mirror = await offsetOf(after, coilId, 'contactMirror');
    const near = (list: Point[], want: Point) =>
      list.some((d) => Math.abs(d.x - want.x) <= 1 && Math.abs(d.y - want.y) <= 1);
    expect(
      near(
        delta((k) => k === '1|-K1'),
        tag,
      ),
    ).toBe(true);
    const mirrorDeltas = delta((k) => k.startsWith('1|') && k.includes('13 14'));
    expect(mirrorDeltas).toHaveLength(1);
    expect(near(mirrorDeltas, mirror)).toBe(true);
  });
});

test('Objekt bleibt, Mehrfachauswahl bewegt alles, Leitung unter dem Spiegel, Raster, Alt, Tasten', async () => {
  test.setTimeout(240_000);
  await start(async ({ app, page, project, state }) => {
    const { coilId, underMirrorId, underMirrorPoint } = project;
    const hint = page.getByTestId('status-text-move');
    const before = await state();
    const tagKey = (await textOf(before, coilId, 'slot')).key;
    const tag = grab(await textOf(before, coilId, 'slot', tagKey));
    const tagOffset = async () => offsetOf(await state(), coilId, 'slot', tagKey);

    // Klick auf die Leitung unter dem Kontaktspiegel wählt die Leitung.
    await clickMm(page, underMirrorPoint);
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
    await expect(hint).toHaveCount(0);
    await clickMenu(app, 'edit.delete');
    expect((await state()).pageObjects.has(underMirrorId)).toBe(false);
    await clickMenu(app, 'edit.undo');

    // Entf bei gewähltem Text löscht nichts.
    await clickMm(page, tag);
    await expect(hint).toContainText('Text gewählt');
    await clickMenu(app, 'edit.delete');
    await expect(hint).toContainText('wird nicht gelöscht');
    expect((await state()).pageObjects.has(coilId)).toBe(true);
    expect((await menuItem(app, 'edit.resetText'))?.enabled).toBe(false);

    // Pfeiltasten: 0,5 mm, mit Umschalt 2,5 mm; zusammen ein Undo-Schritt.
    await clickMm(page, tag);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowUp');
    expect(await tagOffset()).toEqual({ x: 100, y: -250 });
    expect((await menuItem(app, 'edit.resetText'))?.enabled).toBe(true);
    expect((await menuItem(app, 'edit.resetAllTexts'))?.enabled).toBe(true);
    await clickMenu(app, 'edit.undo');
    expect(await tagOffset()).toEqual({ x: 0, y: 0 });

    // Esc beim Ziehen verwirft; dann erst die Textwahl, dann das Objekt.
    await dragStart(page, tag, [10, 10]);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await tagOffset()).toEqual({ x: 0, y: 0 });
    await expect(hint).toContainText('Text gewählt');
    await page.keyboard.press('Escape');
    await expect(hint).toHaveCount(0);
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 1');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 0');

    // Alt: frei; das Loslassen erreicht die Menüleiste nicht.
    await page.evaluate(() => {
      const seen: boolean[] = [];
      (globalThis as unknown as { __altUp: boolean[] }).__altUp = seen;
      window.addEventListener('keyup', (event) => {
        if (event.key === 'Alt') seen.push(event.defaultPrevented);
      });
    });
    await page.keyboard.down('Alt');
    await drag(page, tag, [7.3, 4.2]);
    await page.keyboard.up('Alt');
    const free = await tagOffset();
    expect(Math.abs(free.x - 730)).toBeLessThanOrEqual(40);
    expect(Math.abs(free.y - 420)).toBeLessThanOrEqual(40);
    expect(free.x % 50 !== 0 || free.y % 50 !== 0).toBe(true);
    expect(
      await page.evaluate(() => (globalThis as unknown as { __altUp: boolean[] }).__altUp),
    ).toEqual([true]);
    await clickMenu(app, 'edit.undo');

    // Ausgeschalteter Fang: ebenfalls frei.
    await clickMenu(app, 'view.snap');
    await drag(page, tag, [7.3, 4.2]);
    const unsnapped = await tagOffset();
    expect(unsnapped.x % 50 !== 0 || unsnapped.y % 50 !== 0).toBe(true);
    await clickMenu(app, 'edit.undo');
    await clickMenu(app, 'view.snap');

    // Mehrfachauswahl: Ziehen am Text bewegt alles, der Versatz bleibt.
    await clickMenu(app, 'edit.selectAll');
    await drag(page, tag, [8, 8]);
    const moved = await state();
    expect(symbolAt(moved, coilId)).not.toEqual(symbolAt(before, coilId));
    expect(await offsetOf(moved, coilId, 'slot', tagKey)).toEqual({ x: 0, y: 0 });
    await clickMenu(app, 'edit.undo');

    // Rechtsklick auf einen Text der Mehrfachauswahl: Die Tasten gelten weiter der ganzen Auswahl.
    await clickMenu(app, 'edit.selectAll');
    const on = await pagePoint(page, tag[0], tag[1]);
    await page.mouse.click(on.x, on.y, { button: 'right' });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('context-menu')).toHaveCount(0);
    await expect(hint).toHaveCount(0);
    await page.getByTestId('surface').focus();
    await page.keyboard.press('ArrowRight');
    const nudged = await state();
    expect(symbolAt(nudged, coilId)).not.toEqual(symbolAt(before, coilId));
    expect(await offsetOf(nudged, coilId, 'slot', tagKey)).toEqual({ x: 0, y: 0 });
    await clickMenu(app, 'edit.undo');
  });
});

test('Zurücksetzen über Menü und Kontextmenü; Doppelklick auf den Querverweis springt', async () => {
  test.setTimeout(240_000);
  await start(async ({ app, page, project, state }) => {
    const { coilId, contactId, pageIds } = project;
    const before = await state();
    const tagKey = (await textOf(before, coilId, 'slot')).key;
    const tag = grab(await textOf(before, coilId, 'slot', tagKey));
    const mirror = grab(await textOf(before, coilId, 'contactMirror'));
    await drag(page, tag, [-12, -8]);
    await drag(page, mirror, [-20, -10]);
    const moved = await state();
    const movedTag = grab(await textOf(moved, coilId, 'slot', tagKey));

    // Kontextmenü: Text unter dem Zeiger
    const at = await pagePoint(page, movedTag[0], movedTag[1]);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await page.screenshot({ path: 'test-results/m13-texts-context.png' });
    await page.getByTestId('context-item-resetText').click();
    const one = await state();
    expect(await offsetOf(one, coilId, 'slot', tagKey)).toEqual({ x: 0, y: 0 });
    expect((await offsetOf(one, coilId, 'contactMirror')).x).not.toBe(0);

    // Kontextmenü: alle Texte des Symbols; danach gleicht es dem nie verschobenen.
    await clickMm(page, tag);
    await page.keyboard.press('ArrowLeft');
    const again = await pagePoint(page, tag[0], tag[1]);
    await page.mouse.click(again.x, again.y, { button: 'right' });
    await page.getByTestId('context-item-resetAllTexts').click();
    expect((await state()).pageObjects.get(coilId)).toEqual(before.pageObjects.get(coilId));

    // Menü Bearbeiten
    await clickMm(page, tag);
    await page.keyboard.press('ArrowLeft');
    await clickMenu(app, 'edit.resetText');
    expect((await state()).pageObjects.get(coilId)).toEqual(before.pageObjects.get(coilId));
    await clickMm(page, tag);
    await page.keyboard.press('ArrowLeft');
    await clickMenu(app, 'edit.resetAllTexts');
    expect((await state()).pageObjects.get(coilId)).toEqual(before.pageObjects.get(coilId));

    // Doppelklick auf die Spiegelzeile springt zum Kontakt, der auf den Querverweis zurück.
    const current = (id: EntityId) =>
      expect(page.locator(`[data-testid=nav-page][data-page-id="${id}"]`)).toHaveAttribute(
        'aria-current',
        'page',
      );
    await page.getByTestId('tab-pages').click();
    const row = await pagePoint(page, mirror[0], mirror[1]);
    await page.mouse.dblclick(row.x, row.y);
    await current(pageIds[1]);
    await waitForRender(page);
    await clickMenu(app, 'view.zoomFit');
    const xref = grab(await textOf(before, contactId, 'crossReference'));
    const link = await pagePoint(page, xref[0], xref[1]);
    await page.mouse.dblclick(link.x, link.y);
    await current(pageIds[0]);
    expect((await state()).pageObjects.get(coilId)).toEqual(before.pageObjects.get(coilId));
  });
});
