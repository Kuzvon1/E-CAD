import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { EntityChange, Logger } from '@ecad/core/contracts';
import { generatePerfSymbols, generatePerfWires } from '@ecad/core/test-support';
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

/**
 * M12 T6, Abnahme 1 und 2: 500 Seiten, 20 000 Symbole, 30 000 Leitungen. Ein Schritt beim Ziehen darf das
 * Fenster höchstens 33 ms anhalten, das Loslassen höchstens 100 ms; je Baum höchstens 200 Zeilen.
 */

const PageCount = 500;
const Symbols = 40;
const Wires = 60;
const Steps = 12;

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

let root = '';
let file = '';
/** Lage eines Symbols auf Seite 1 (mm), Ziel des Ziehens. */
let grab = { x: 0, y: 0 };

test.beforeAll(async () => {
  test.setTimeout(600_000);
  root = mkdtempSync(join(tmpdir(), 'ecad-m12t6-'));
  const workDir = join(root, 'working');
  mkdirSync(workDir);
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: 'Perf 500' });
  if (!created.ok) throw new Error(created.error.code);
  const session = created.value;
  const snapshot = await session.loadDocument();
  if (!snapshot.ok) throw new Error(snapshot.error.code);
  const first = snapshot.value.pages[0];
  if (first === undefined) throw new Error('no page');
  const functions = Array.from({ length: 10 }, (_, i) => ({
    id: `00000000-0000-4000-8000-0000000f${String(i).padStart(4, '0')}`,
    aspect: 'function' as const,
    parentId: null,
    code: `A${String(i + 1)}`,
    description: `Anlage ${String(i + 1)}`,
    sortOrder: i,
  }));
  const changes: EntityChange[] = functions.map((after) => ({
    kind: 'structureNode',
    id: after.id,
    before: null,
    after,
  }));
  let symbolsOfProject: ReturnType<typeof generatePerfSymbols>['projectSymbols'] = [];
  for (let p = 0; p < PageCount; p += 1) {
    const page =
      p === 0
        ? first
        : {
            ...first,
            id: `00000000-0000-4000-8000-000001${String(p).padStart(6, '0')}`,
            number: p + 1,
            title: `Blatt ${String(p + 1)}`,
            functionNodeId: functions[p % functions.length]?.id ?? null,
          };
    if (p > 0) changes.push({ kind: 'page', id: page.id, before: null, after: page });
    const perf = generatePerfSymbols(page.id, Symbols, 1000 + p);
    if (p === 0) {
      symbolsOfProject = perf.projectSymbols;
      for (const after of symbolsOfProject) {
        changes.push({ kind: 'projectSymbol', id: after.id, before: null, after });
      }
      const target = perf.objects[0];
      if (target === undefined) throw new Error('no symbol');
      grab = { x: target.position.x / 100, y: target.position.y / 100 };
    }
    const wires = generatePerfWires(page.id, perf.objects, Wires, 5000 + p, {
      orthogonal: { projectSymbols: perf.projectSymbols },
    });
    perf.devices.forEach((device, i) => {
      changes.push({
        kind: 'device',
        id: device.id,
        before: null,
        after: {
          ...device,
          productCode: `K${String(p * (Symbols / 2) + i + 1)}`,
          functionNodeId: page.functionNodeId,
        },
      });
    });
    const symbolId = new Map(
      perf.projectSymbols.map((s, i) => [s.id, symbolsOfProject[i]?.id ?? s.id]),
    );
    for (const object of perf.objects) {
      const after = { ...object, symbolId: symbolId.get(object.symbolId) ?? object.symbolId };
      changes.push({ kind: 'pageObject', id: after.id, before: null, after });
    }
    for (const after of wires) {
      changes.push({ kind: 'pageObject', id: after.id, before: null, after });
    }
  }
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: snapshot.value.revision,
    changeSet: { changes },
  });
  if (!applied.ok) await session.close();
  if (!applied.ok) throw new Error(`${applied.error.code} ${JSON.stringify(applied.error.params)}`);
  file = join(root, 'perf-500.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error(saved.error.code);
  await session.close();
});

test.afterAll(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true });
});

interface Gesture {
  readonly steps: readonly number[];
  readonly release: number;
  readonly stepLong: number;
  readonly releaseLong: number;
}

/** Zieht die Auswahl in `Steps` Schritten und misst jede blockierende Aufgabe. */
function drag(page: Page, start: { x: number; y: number }): Promise<Gesture> {
  return page.evaluate(
    async ({ from, count }) => {
      const canvas = document.querySelector('[data-testid=overlay-canvas]');
      if (canvas === null) throw new Error('canvas fehlt');
      const long: PerformanceEntry[] = [];
      const observer = new PerformanceObserver((list) => long.push(...list.getEntries()));
      observer.observe({ entryTypes: ['longtask'] });
      const task = (): Promise<void> =>
        new Promise((done) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => {
            done();
          };
          channel.port2.postMessage(null);
        });
      const frame = async (): Promise<void> => {
        await new Promise((done) => requestAnimationFrame(done));
        await task();
      };
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
      const fire = (type: string, x: number, y: number, buttons: number): void => {
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 7,
            clientX: x,
            clientY: y,
            button: type === 'pointermove' ? -1 : 0,
            buttons,
          }),
        );
      };
      await frame();
      fire('pointerdown', from.x, from.y, 1);
      await frame();
      // Erster Schritt öffnet die Transaktion.
      fire('pointermove', from.x + 12, from.y, 1);
      await frame();
      await wait(300);
      long.length = 0;
      const steps: number[] = [];
      const begin = performance.now();
      for (let i = 2; i < count + 2; i += 1) {
        const t0 = performance.now();
        fire('pointermove', from.x + 12 * i, from.y + 6 * i, 1);
        await task();
        steps.push(performance.now() - t0);
        await frame();
        await wait(30);
      }
      await wait(200);
      const stepLong = Math.max(
        0,
        ...long.filter((e) => e.startTime >= begin).map((e) => e.duration),
      );
      const up = performance.now();
      fire('pointerup', from.x + 12 * (count + 1), from.y + 6 * (count + 1), 0);
      await task();
      const release = performance.now() - up;
      await wait(4000);
      const releaseLong = Math.max(
        0,
        ...long.filter((e) => e.startTime >= up - 1).map((e) => e.duration),
      );
      observer.disconnect();
      return { steps, release, stepLong, releaseLong };
    },
    { from: start, count: Steps },
  );
}

test('500 Seiten: Ziehen und Loslassen, Zeilenzahl der Bäume', async () => {
  test.setTimeout(400_000);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 100', {
      timeout: 120_000,
    });
    await waitForRender(page);
    await page.waitForTimeout(5000);
    const results: Record<string, Gesture> = {};
    const rows: Record<string, number> = {};
    for (const tab of ['devices', 'pages', 'library'] as const) {
      await page.getByTestId(`tab-${tab}`).click();
      await page.getByTestId('zoom-fit').click();
      await waitForRender(page);
      rows[tab] = await page
        .getByTestId(`pane-${tab}`)
        .locator('[data-testid$=-row], [data-testid=nav-page], [data-testid=device-representation]')
        .count();
      await clickMenu(app, 'edit.selectAll');
      await page.waitForTimeout(1500);
      const start = await pagePoint(page, grab.x, grab.y);
      const result = await drag(page, start);
      results[tab] = result;
      const max = Math.max(...result.steps);
      const sorted = [...result.steps].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      // eslint-disable-next-line no-console -- Messwerte im Testprotokoll
      console.log(
        `M12-T6 ${tab}: Schritt median=${median.toFixed(1)} max=${max.toFixed(1)} longtask=${result.stepLong.toFixed(0)} | ` +
          `Loslassen ${result.release.toFixed(1)} longtask=${result.releaseLong.toFixed(0)} | Zeilen ${String(rows[tab])}`,
      );
      await clickMenu(app, 'edit.undo');
      await page.waitForTimeout(3000);
    }
    for (const [tab, result] of Object.entries(results)) {
      expect.soft(Math.max(...result.steps), `Schritt ${tab}`).toBeLessThanOrEqual(33);
      expect.soft(result.stepLong, `longtask Schritt ${tab}`).toBeLessThanOrEqual(0);
      expect.soft(result.release, `Loslassen ${tab}`).toBeLessThanOrEqual(100);
      expect.soft(result.releaseLong, `longtask Loslassen ${tab}`).toBeLessThanOrEqual(100);
      expect.soft(rows[tab], `Zeilen ${tab}`).toBeLessThanOrEqual(200);
    }
  } finally {
    await closeApp(app);
  }
});
