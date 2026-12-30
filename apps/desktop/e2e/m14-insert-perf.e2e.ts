/**
 * M14 T5 Abnahme 5: Geräteliste bei 500 Seiten, jedes Gerät mit Artikel samt Funktionen: höchstens 200 eingehängte
 * Zeilen, Loslassen höchstens 100 ms. Allein ausführen.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { diffSnapshots, getArticleFunctionTemplate } from '@ecad/core';
import type { Article, ArticleAssignment, Logger } from '@ecad/core/contracts';
import { createProjectStore } from '@ecad/db';
import {
  clickMenu,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  stubOpenPath,
  waitForRender,
} from './helpers';
import { buildLoadSnapshot } from './m12-load.fixture';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};
let root = '';
let file = '';
let grab = { x: 0, y: 0 };

test.beforeAll(async () => {
  test.setTimeout(600_000);
  root = mkdtempSync(join(tmpdir(), 'ecad-m14perf-'));
  const workDir = join(root, 'working');
  mkdirSync(workDir, { recursive: true });
  const base = buildLoadSnapshot(500);
  const article: Article = {
    id: 'f2000000-0000-4000-8000-000000000001',
    manufacturer: 'Beispiel AG',
    orderNumber: 'LAST-1',
    typeDesignation: '',
    description: '',
    category: '',
    unit: 'piece',
    price: null,
    dimensions: { width: null, height: null, depth: null },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories: [],
    properties: {},
    functions: getArticleFunctionTemplate('contactor3pNoNc'),
  };
  const taken = new Set(base.articleAssignments.map((a) => a.owner.id));
  const added = base.devices
    .filter((d) => !taken.has(d.id))
    .map((d, i): ArticleAssignment => ({
      id: `f3000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      articleId: article.id,
      owner: { kind: 'device', id: d.id },
      sortIndex: 10,
      quantity: 1000,
      quantityMode: 'fixed',
      purpose: 'part',
      variant: '',
    }));
  const target = {
    ...base,
    articles: [...base.articles, article],
    articleAssignments: [...base.articleAssignments, ...added],
  };
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: 'Geräteliste' });
  if (!created.ok) throw new Error(created.error.code);
  const session = created.value;
  const current = await session.loadDocument();
  if (!current.ok) throw new Error(current.error.code);
  const changeSet = diffSnapshots(current.value, target);
  if (!changeSet.ok) throw new Error(JSON.stringify(changeSet.error));
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: current.value.revision,
    changeSet: changeSet.value,
  });
  if (!applied.ok) throw new Error(JSON.stringify(applied.error));
  file = join(root, 'liste.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error(saved.error.code);
  await session.close();
  const first = base.pages[0];
  const symbol = base.pageObjects.find((o) => o.pageId === first?.id && o.kind === 'symbol');
  if (symbol?.kind !== 'symbol') throw new Error('Symbol');
  grab = { x: symbol.position.x / 100, y: symbol.position.y / 100 };
  // eslint-disable-next-line no-console -- Messwerte im Testprotokoll
  console.log(`M14-T5 Geräte ${String(base.devices.length)}, zugeordnet ${String(added.length)}`);
});

test.afterAll(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true });
});

test('500 Seiten: Zeilen der Geräteliste und Loslassen', async () => {
  test.setTimeout(400_000);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText(/Objekte: [1-9]/, {
      timeout: 120_000,
    });
    await waitForRender(page);
    await page.waitForTimeout(6000);
    await page.getByTestId('tab-devices').click();
    // Mehrere Geräte aufklappen: Ihre Belegung rechnet die Liste nach jeder Änderung neu.
    for (let i = 0; i < 6; i += 1) {
      const row = page.locator('[data-testid=device-row][aria-expanded=false]').first();
      await row.click();
      await page.keyboard.press('ArrowRight');
    }
    await expect(page.getByTestId('device-free-function').first()).toBeVisible();
    const mounted = await page.locator('[data-testid=device-tree] [data-row]').count();
    await page.getByTestId('zoom-fit').click();
    const start = await pagePoint(page, grab.x, grab.y);
    await page.mouse.click(start.x, start.y);
    await page.waitForTimeout(1500);
    const releases = await page.evaluate(async (from) => {
      const canvas = document.querySelector('[data-testid=overlay-canvas]');
      if (canvas === null) throw new Error('canvas fehlt');
      const long: PerformanceEntry[] = [];
      new PerformanceObserver((list) => long.push(...list.getEntries())).observe({
        entryTypes: ['longtask'],
      });
      const task = (): Promise<void> =>
        new Promise((done) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => {
            done();
          };
          channel.port2.postMessage(null);
        });
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
      const fire = (type: string, x: number, buttons: number) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 7,
            clientX: x,
            clientY: from.y,
            button: type === 'pointermove' ? -1 : 0,
            buttons,
          }),
        );
      const out: { release: number; long: number }[] = [];
      for (let i = 0; i < 8; i += 1) {
        const x = from.x + (i % 2 === 0 ? 0 : 24);
        const delta = i % 2 === 0 ? 12 : -12;
        fire('pointerdown', x, 1);
        await wait(50);
        fire('pointermove', x + delta, 1);
        await wait(50);
        fire('pointermove', x + 2 * delta, 1);
        await wait(200);
        const t0 = performance.now();
        fire('pointerup', x + 2 * delta, 0);
        await task();
        const release = performance.now() - t0;
        await wait(1500);
        const tasks = long.filter((e) => e.startTime >= t0 - 1).map((e) => e.duration);
        out.push({ release, long: Math.max(0, ...tasks) });
      }
      return out;
    }, start);
    // eslint-disable-next-line no-console -- Messwerte im Testprotokoll
    console.log(`M14-T5 Zeilen ${String(mounted)}, Loslassen ${JSON.stringify(releases)}`);
    expect.soft(mounted).toBeLessThanOrEqual(200);
    expect.soft(Math.max(...releases.map((r) => r.release)), 'Loslassen').toBeLessThanOrEqual(100);
    expect
      .soft(Math.max(...releases.map((r) => r.long)), 'längste Aufgabe')
      .toBeLessThanOrEqual(100);
  } finally {
    await closeApp(app);
  }
});
