import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { DocumentState, EntityId } from '@ecad/core/contracts';
import {
  canvasPixels,
  clickMenu,
  clickPage,
  closeApp,
  launchApp,
  menuItem,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  waitForRender,
} from './helpers';
import { writeCrossReferenceProject, writeFullPagesProject } from './m15-tabs.fixture';

/**
 * M15 T7, ADR 0099: Reiter über der Zeichenfläche. `Strg+Tab`, `Strg+Umschalt+Tab` und `Strg+F4` sind Menükürzel; in
 * unsichtbaren Testfenstern kommen Tasten nicht am Menü an, deshalb löst der Test die Menüpunkte selbst aus (die
 * Kürzel prüft `menu.test.ts`).
 */

const root = mkdtempSync(join(tmpdir(), 'ecad-tabs-'));
/** Bildschirmfotos zum Ansehen. */
const shots = process.env['ECAD_SHOTS'];

async function open(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await expect(page.getByTestId('nav-page').first()).toBeVisible();
  await waitForRender(page);
}

const tabs = (page: Page) => page.getByTestId('page-tab');
const activeTab = (page: Page) => page.locator('[data-testid=page-tab][aria-selected=true]');
const navPage = (page: Page, index: number) => page.getByTestId('nav-page').nth(index);

async function pageId(page: Page, index: number): Promise<string> {
  return (await navPage(page, index).getAttribute('data-page-id')) ?? '';
}

async function expectTabs(page: Page, ids: readonly string[], active: string): Promise<void> {
  await expect
    .poll(() => tabs(page).evaluateAll((all) => all.map((t) => t.getAttribute('data-page-id'))))
    .toEqual(ids);
  await expect(activeTab(page)).toHaveAttribute('data-page-id', active);
  await expect(page.locator(`[data-testid=nav-page][data-page-id="${active}"]`)).toHaveAttribute(
    'aria-current',
    'page',
  );
}

test('zwei Reiter mit eigener Lage, Tasten, Mittelklick, Kontextmenü, Löschen und Rückgängig', async () => {
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1500, 950);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await page.getByTestId('tool-line').click();
    await clickPage(page, 60, 60);
    await clickPage(page, 200, 60);
    await page.getByTestId('tool-select').click();
    await page.getByTestId('nav-new-page').click();
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
    const [one, two] = [await pageId(page, 0), await pageId(page, 1)];
    // Ein Reiter: keine Leiste.
    await expect(page.getByTestId('page-tabs')).toHaveCount(0);

    // Mittelklick im Seitenbaum: neuer Reiter.
    await navPage(page, 0).click({ button: 'middle' });
    await expectTabs(page, [two, one], one);
    await expect(page.getByRole('tablist', { name: 'Offene Seiten' })).toBeVisible();

    // Seite 1 vergrößern und verschieben; ihr Reiter behält die Sicht.
    await waitForRender(page);
    const box = await page.getByTestId('overlay-canvas').boundingBox();
    if (box === null) throw new Error('canvas');
    await page.mouse.move(box.x + 200, box.y + 150);
    await page.mouse.wheel(0, -600);
    await page.mouse.move(5, 5);
    await waitForRender(page);
    const zoomed = await canvasPixels(page);
    const zoom = await page.getByTestId('status-zoom').textContent();

    await clickMenu(app, 'view.nextTab');
    await expectTabs(page, [two, one], two);
    await expect(page.getByTestId('status-zoom')).not.toHaveText(zoom ?? '');
    await clickMenu(app, 'view.previousTab');
    await expectTabs(page, [two, one], one);
    await expect(page.getByTestId('status-zoom')).toHaveText(zoom ?? '');
    await expect.poll(async () => (await canvasPixels(page)) === zoomed).toBe(true);
    await clickMenu(app, 'view.nextTab');
    await expectTabs(page, [two, one], two);

    // Tastatur auf der Leiste: Pfeile wechseln, Entf schließt.
    await activeTab(page).focus();
    await page.keyboard.press('ArrowRight');
    await expectTabs(page, [two, one], one);
    await expect(activeTab(page)).toBeFocused();
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('page-tabs')).toHaveCount(0);
    // Entf hat nur den Reiter geschlossen, nichts gelöscht.
    await expect(page.getByTestId('nav-page')).toHaveCount(2);

    // Strg+Klick und „Reiter schließen“.
    await navPage(page, 0).click({ modifiers: ['Control'] });
    await expectTabs(page, [two, one], one);
    await clickMenu(app, 'view.closeTab');
    await expect(page.getByTestId('page-tabs')).toHaveCount(0);
    await expect(navPage(page, 1)).toHaveAttribute('aria-current', 'page');

    // Kontextmenü im Seitenbaum, dann Mittelklick auf den Reiter.
    await navPage(page, 0).click({ button: 'right' });
    await page.getByTestId('context-item-openInNewTab').click();
    await expectTabs(page, [two, one], one);
    await tabs(page).first().click({ button: 'right' });
    await expect(page.getByTestId('context-item-closeOtherTabs')).toBeVisible();
    await page.keyboard.press('Escape');
    // Klick im Seitenbaum auf eine offene Seite aktiviert deren Reiter.
    await navPage(page, 1).dblclick();
    await expectTabs(page, [two, one], two);
    await tabs(page).nth(1).click({ button: 'middle' });
    await expect(page.getByTestId('page-tabs')).toHaveCount(0);

    // Seite mit Reiter löschen und zurückholen.
    await navPage(page, 0).click({ button: 'middle' });
    await expectTabs(page, [two, one], one);
    await navPage(page, 0).click();
    await page.getByTestId('nav-delete').click();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('nav-page')).toHaveCount(1);
    await expect(page.getByTestId('page-tabs')).toHaveCount(0);
    await clickMenu(app, 'edit.undo');
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
    await expect(page.getByTestId('page-tabs')).toHaveCount(0);
    await expect(navPage(page, 1)).toHaveAttribute('aria-current', 'page');

    // Ohne Seite gibt es nichts zu drucken und nichts, worauf ein Bild käme.
    const enabled = async (id: string): Promise<boolean | undefined> =>
      (await menuItem(app, id))?.enabled;
    await expect.poll(() => enabled('file.print')).toBe(true);
    for (const rest of [1, 0]) {
      await navPage(page, 0).click();
      await page.getByTestId('nav-delete').click();
      await page.getByTestId('dialog-ok').click();
      await expect(page.getByTestId('nav-page')).toHaveCount(rest);
    }
    await expect.poll(() => enabled('file.print')).toBe(false);
    await expect.poll(() => enabled('insert.image')).toBe(false);
    await clickMenu(app, 'edit.undo');
    await expect.poll(() => enabled('file.print')).toBe(true);
    await expect.poll(() => enabled('insert.image')).toBe(true);
  } finally {
    await closeApp(app);
  }
});

test('Seitenwechsel während des Ziehens und einer Einfügefolge lässt nichts offen', async () => {
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1500, 950);
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    await page.getByTestId('nav-new-page').click();
    await navPage(page, 0).click({ button: 'middle' });
    await expect(tabs(page)).toHaveCount(2);
    await waitForRender(page);
    await page.getByTestId('tool-rectangle').click();
    await clickPage(page, 100, 100);
    await clickPage(page, 160, 140);
    await page.getByTestId('tool-select').click();
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 1');
    const before = await canvasPixels(page);

    const from = await pagePoint(page, 100, 120);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 120, from.y + 60, { steps: 5 });
    await clickMenu(app, 'view.nextTab');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    await page.mouse.up();
    await clickMenu(app, 'view.nextTab');
    await waitForRender(page);
    await page.mouse.move(5, 5);
    // Das Rechteck liegt wie vorher, und der nächste Rückgängig-Schritt ist das Zeichnen.
    await expect.poll(async () => (await menuItem(app, 'edit.undo'))?.label).toContain('Rechteck');
    await clickPage(page, 300, 250);
    await page.mouse.move(5, 5);
    await expect.poll(async () => (await canvasPixels(page)) === before).toBe(true);

    await page.getByTestId('tab-library').click();
    await page.getByTestId('library-search').fill('Schütz');
    await page.getByTestId('library-symbol').first().dblclick();
    await clickMenu(app, 'view.nextTab');
    await clickPage(page, 200, 150);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 0');
    // Eine neue Transaktion geht: Ziehen nach den Wechseln wirkt.
    await clickMenu(app, 'view.nextTab');
    await waitForRender(page);
    const start = await pagePoint(page, 100, 120);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 100, start.y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await menuItem(app, 'edit.undo'))?.label).toContain('erschieb');
  } finally {
    await closeApp(app);
  }
});

test('Querverweis: Doppelklick im aktiven Reiter, mit Strg in einem neuen; Alt+← gemeinsam', async () => {
  const file = await writeCrossReferenceProject(root);
  const { approximateTextMetrics, computeCrossReferences, layoutCrossReferences } =
    await import('@ecad/core');
  const state = await stateOfFile(file);
  const model = computeCrossReferences(state);
  const jump = [...state.pageObjects.values()]
    .flatMap(
      (object) =>
        layoutCrossReferences(state, model, object.id, approximateTextMetrics)?.hitRegions.map(
          (region) => ({ from: object.pageId, region }),
        ) ?? [],
    )
    .find(({ from, region }) => region.target.pageId !== from);
  if (jump === undefined) throw new Error('kein Sprung');
  const source: EntityId = jump.from;
  const target = jump.region.target.pageId;
  const at = [
    (jump.region.box.minX + jump.region.box.maxX) / 200,
    (jump.region.box.minY + jump.region.box.maxY) / 200,
  ] as const;

  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1500, 950);
    await open(app, page, file);
    const openSource = async (): Promise<void> => {
      await page.locator(`[data-testid=nav-page][data-page-id="${source}"]`).dblclick();
      await waitForRender(page);
      await clickMenu(app, 'view.zoomFit');
      await waitForRender(page);
    };
    await openSource();
    const point = await pagePoint(page, ...at);
    await page.mouse.dblclick(point.x, point.y);
    await expect(page.locator(`[data-testid=nav-page][data-page-id="${target}"]`)).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByTestId('page-tabs')).toHaveCount(0);

    await openSource();
    const again = await pagePoint(page, ...at);
    await page.keyboard.down('Control');
    await page.mouse.dblclick(again.x, again.y);
    await page.keyboard.up('Control');
    await expectTabs(page, [source, target], target);

    await clickMenu(app, 'edit.navigateBack');
    await expectTabs(page, [source, target], source);
  } finally {
    await closeApp(app);
  }
});

/** Punkt (mm) auf dem Körper eines Symbols der Seite: dort zuoberst getroffen und auf keiner Leitung. */
async function symbolBody(state: DocumentState, pageId: EntityId): Promise<[number, number]> {
  const { approximateTextMetrics, bindPageQueries, createDocumentEditor } =
    await import('@ecad/core');
  const editor = createDocumentEditor(state, { generateId: () => crypto.randomUUID() });
  const queries = bindPageQueries(editor, approximateTextMetrics);
  for (const object of state.pageObjects.values()) {
    if (object.kind !== 'symbol' || object.pageId !== pageId) continue;
    const box = queries.getBounds(object);
    for (let y = Math.ceil(box.minY / 100); y <= box.maxY / 100; y += 1) {
      for (let x = Math.ceil(box.minX / 100); x <= box.maxX / 100; x += 1) {
        const hits = queries.hitTest(pageId, { x: x * 100, y: y * 100 }, 200);
        if (hits.length === 1 && hits[0]?.objectId === object.id) return [x, y];
      }
    }
  }
  throw new Error('kein Griffpunkt');
}

/** Heap des Fensters nach dem Aufräumen, in MB. */
async function heapMb(page: Page): Promise<number> {
  const session = await page.context().newCDPSession(page);
  await session.send('HeapProfiler.collectGarbage');
  await session.send('HeapProfiler.collectGarbage');
  const usage = await session.send('Runtime.getHeapUsage');
  await session.detach();
  return usage.usedSize / (1024 * 1024);
}

/** Zeit vom Klick auf den Reiter bis zum zweiten Bild danach. */
function switchTo(page: Page, index: number): Promise<number> {
  return page.evaluate(async (at) => {
    const tab = document.querySelectorAll<HTMLElement>('[data-testid=page-tab]')[at];
    if (tab === undefined) throw new Error('Reiter fehlt');
    const start = performance.now();
    tab.click();
    await new Promise<void>((done) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          done();
        });
      });
    });
    return performance.now() - start;
  }, index);
}

/** 120 Zeigerschritte mit gedrückter Taste, je Bild einer; liefert die Bildabstände. */
function dragFrames(page: Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    async (from) => {
      const canvas = document.querySelector('[data-testid=overlay-canvas]');
      if (canvas === null) throw new Error('canvas');
      const send = (type: string, dx: number, buttons: number): void => {
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            clientX: from.x + dx,
            clientY: from.y,
            button: 0,
            buttons,
            pointerId: 1,
          }),
        );
      };
      const frame = (): Promise<number> => new Promise((done) => requestAnimationFrame(done));
      send('pointerdown', 0, 1);
      const intervals: number[] = [];
      let last = await frame();
      for (let i = 1; i <= 120; i += 1) {
        // Endet versetzt: Ohne Versatz nähme die App das Ziehen zurück.
        send('pointermove', (i % 50) * 3, 1);
        const now = await frame();
        intervals.push(now - last);
        last = now;
      }
      send('pointerup', 60, 0);
      return intervals.sort((a, b) => a - b);
    },
    { x, y },
  );
}

test('20 Reiter: Speicher, Wechselzeit, Ziehen und Aussehen', async () => {
  test.setTimeout(240_000);
  const file = await writeFullPagesProject(root, 21);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1500, 950);
    await open(app, page, file);
    const count = await page.getByTestId('nav-page').count();
    expect(count).toBeGreaterThanOrEqual(20);
    // Alle Seiten einmal im selben Reiter zeigen: gleicher Stand der Zwischenspeicher für den Vergleich.
    for (let i = 0; i < 20; i += 1) {
      await navPage(page, i).dblclick();
    }
    await navPage(page, 0).dblclick();
    await waitForRender(page);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 500');
    const one = await heapMb(page);
    const shot = async (name: string): Promise<void> => {
      if (shots === undefined) return;
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: join(shots, `${name}-${colorScheme}.png`) });
      }
      await page.emulateMedia({ colorScheme: null });
    };
    await shot('tabs-01');

    for (let i = 1; i < 20; i += 1) {
      await navPage(page, i).click({ button: 'middle' });
      if (i === 4) {
        await waitForRender(page);
        await shot('tabs-05');
      }
    }
    await expect(tabs(page)).toHaveCount(20);
    await waitForRender(page);
    await shot('tabs-20');
    const twenty = await heapMb(page);
    // Alle 20 Reiter haben eine gemerkte Sicht.
    for (let i = 0; i < 20; i += 1) await switchTo(page, i);
    const times: number[] = [];
    for (let i = 0; i < 10; i += 1) times.push(await switchTo(page, i));
    times.sort((a, b) => a - b);
    const switchTabMs = times[5] ?? 0;

    // 21. Seite: Der am längsten unbenutzte Reiter entfällt, mit Meldung.
    if (count > 20) {
      await navPage(page, 20).click({ button: 'middle' });
      await expect(tabs(page)).toHaveCount(20);
      await expect(page.getByTestId('message')).toContainText('20 Reiter');
    }

    await clickMenu(app, 'view.zoomFit');
    await waitForRender(page);
    const state = await stateOfFile(file);
    const active = await activeTab(page).getAttribute('data-page-id');
    const [x, y] = await symbolBody(state, active ?? '');
    const grab = await pagePoint(page, x, y);
    const intervals = await dragFrames(page, grab.x, grab.y);
    // Gemessen wurde wirklich Ziehen.
    await expect.poll(async () => (await menuItem(app, 'edit.undo'))?.label).toContain('erschieb');
    const median = intervals[Math.floor(intervals.length / 2)] ?? 0;
    const p95 = intervals[Math.floor(intervals.length * 0.95)] ?? 0;

    const values = `switchTabMs=${switchTabMs.toFixed(1)} (max ${(times.at(-1) ?? 0).toFixed(1)}), Heap ${one.toFixed(1)} -> ${twenty.toFixed(1)} MB, Ziehen median ${median.toFixed(1)} p95 ${p95.toFixed(1)} ms`;
    test.info().annotations.push({ type: 'perf', description: values });
    process.stdout.write(`[perf] M15 Reiter: ${values}\n`);
    expect(Math.abs(twenty - one)).toBeLessThanOrEqual(10);
    expect(median).toBeLessThanOrEqual(33.3);
    expect(switchTabMs).toBeLessThanOrEqual(100);
  } finally {
    await closeApp(app);
  }
});
