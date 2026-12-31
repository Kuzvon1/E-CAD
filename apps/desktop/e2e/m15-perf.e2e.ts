/**
 * M15 T12, Leistung im echten Fenster: Ziehen mit großem Bild und 20 Reitern, Bildspeicher bei 50 großen Bildern,
 * 100 Blätter A3 als Druckdatei, 20 Bibliotheken zu 1 MB nach dem ersten Bild, Startzeit (mit
 * `ECAD_OLD_APP=<Ordner>` abwechselnd mit einem älteren Stand). Allein ausführen:
 *
 *   ECAD_E2E_WINDOW=background npx playwright test e2e/m15-perf
 */
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  prepareSettings,
  pagePoint,
  setContentSize,
  stubOpenPath,
  stubSavePath,
  waitForRender,
} from './helpers';
import { writeFullPagesProject } from './m15-tabs.fixture';
import { addImages, noisyImages, writeEmptyPagesProject } from './m15-perf.fixture';
import { measureGesture } from './perfGesture';

let root = '';
test.beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'ecad-m15perf-'));
});
test.afterAll(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true });
});

function record(name: string, value: unknown): void {
  process.stdout.write(`[perf] M15 ${name}: ${JSON.stringify(value)}\n`);
}

const round = (n: number): number => Math.round(n * 10) / 10;
function distribution(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return { median: round(at(0.5)), p95: round(at(0.95)), max: round(sorted.at(-1) ?? 0) };
}

async function open(app: ElectronApplication, page: Page, file: string): Promise<void> {
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await expect(page.getByTestId('nav-page').first()).toBeVisible({ timeout: 60_000 });
  await waitForRender(page);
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
        send('pointermove', (i % 50) * 3, 1);
        const now = await frame();
        intervals.push(now - last);
        last = now;
      }
      send('pointerup', 60, 0);
      return intervals;
    },
    { x, y },
  );
}

const imageBytes = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      (globalThis as unknown as { __ECAD_IMAGE_BYTES__?: () => number }).__ECAD_IMAGE_BYTES__?.() ??
      0,
  );

/** Arbeitsspeicher je Prozessart in MB. */
const memory = (app: ElectronApplication): Promise<Record<string, number>> =>
  app.evaluate(({ app: electronApp }) => {
    const sum: Record<string, number> = {};
    for (const m of electronApp.getAppMetrics())
      sum[m.type] = (sum[m.type] ?? 0) + Math.round(m.memory.workingSetSize / 1024);
    return sum;
  });

/** Rechenlast des Fensters in zwei Sekunden Ruhe in Prozent (dauerndes Nachladen oder Zeichnen fiele auf). */
async function idleCpu(app: ElectronApplication, page: Page): Promise<number> {
  const read = () =>
    app.evaluate(({ app: electronApp }) =>
      electronApp
        .getAppMetrics()
        .filter((m) => m.type === 'Tab')
        .reduce((sum, m) => sum + m.cpu.percentCPUUsage, 0),
    );
  await read();
  await page.waitForTimeout(2000);
  return round(await read());
}

test('Ziehen auf voller Seite mit 12-Megapixel-Bild und 20 Reitern', async () => {
  test.setTimeout(300_000);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    const plain = await writeFullPagesProject(root, 21);
    const [large] = await noisyImages(page, 1, 4000, 3000);
    if (large === undefined) throw new Error('kein Bild');
    record('großes Bild: Bytes', large.bytes.length);
    const file = join(root, 'mit-bild.ecad');
    // Bild über das ganze Blatt auf allen Seiten.
    await addImages(plain, file, [large], (index) => [
      { asset: 0, pageIndex: index, x: 1_000, y: 1_000, width: 40_000, height: 27_700 },
    ]);
    await open(app, page, file);
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 501');
    await expect.poll(() => imageBytes(page)).toBeGreaterThan(0);
    for (let i = 1; i < 20; i += 1) {
      await page.getByTestId('nav-page').nth(i).click({ button: 'middle' });
    }
    await expect(page.getByTestId('page-tab')).toHaveCount(20);
    await page.getByTestId('page-tab').first().click();
    await clickMenu(app, 'view.zoomFit');
    await waitForRender(page);
    await page.waitForTimeout(1000);
    record('Bildspeicher Bytes', await imageBytes(page));

    const gesture = await measureGesture(page, false);
    record('Zoom/Verschieben mit Bild: Bildabstand', gesture.interval);
    expect.soft(gesture.interval.median).toBeLessThanOrEqual(33.3);

    await clickMenu(app, 'view.zoomFit');
    await waitForRender(page);
    // Alles auswählen samt Bild und ziehen.
    await clickMenu(app, 'edit.selectAll');
    await page.waitForTimeout(500);
    const grab = await pagePoint(page, 200, 150);
    const all = distribution(await dragFrames(page, grab.x, grab.y));
    record('Ziehen, alles mit Bild (501 Objekte)', all);
    expect.soft(all.median).toBeLessThanOrEqual(33.3);
    await clickMenu(app, 'edit.undo');
    // Nur das Bild.
    await page.keyboard.press('Escape');
    const corner = await pagePoint(page, 405, 280);
    await page.mouse.click(corner.x, corner.y);
    const picked = await page.getByTestId('replace-image-button').count();
    record('einzelnes Bild getroffen', picked);
    const one = distribution(await dragFrames(page, corner.x, corner.y));
    record('Ziehen, nur das Bild', one);
    expect.soft(one.median).toBeLessThanOrEqual(33.3);
  } finally {
    await closeApp(app);
  }
});

test('50 große Bilder: Zwischenspeicher höchstens 128 MB, kein Nachladen im Kreis', async () => {
  test.setTimeout(300_000);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    const base = await writeFullPagesProject(root, 51);
    const images = await noisyImages(page, 50, 3000, 2000);
    record(
      '50 Bilder: Bytes gesamt',
      images.reduce((sum, a) => sum + a.bytes.length, 0),
    );
    const file = join(root, 'fuenfzig.ecad');
    // Seite 1: alle 50 nebeneinander; Seiten 2 bis 51: je eines, blattfüllend.
    await addImages(base, file, images, (index) =>
      index === 0
        ? images.map((_, i) => ({
            asset: i,
            pageIndex: 0,
            x: 1_000 + (i % 10) * 4_000,
            y: 1_000 + Math.floor(i / 10) * 5_400,
            width: 3_900,
            height: 2_600,
          }))
        : [
            {
              asset: index - 1,
              pageIndex: index,
              x: 1_000,
              y: 1_000,
              width: 39_000,
              height: 26_000,
            },
          ],
    );
    const before = await memory(app);
    await open(app, page, file);
    let peakBytes = 0;
    let peakTab = 0;
    const sample = async (): Promise<void> => {
      peakBytes = Math.max(peakBytes, await imageBytes(page));
      peakTab = Math.max(peakTab, (await memory(app))['Tab'] ?? 0);
    };
    await page.waitForTimeout(3000);
    await sample();
    record('50 auf einer Seite: Bildspeicher Bytes, Last in Ruhe %', [
      await imageBytes(page),
      await idleCpu(app, page),
    ]);
    const gesture = await measureGesture(page, false);
    record('50 auf einer Seite: Zoom/Verschieben', gesture.interval);
    await sample();
    await clickMenu(app, 'view.zoomFit');

    // Alle Seiten nacheinander zeigen.
    const turns: number[] = [];
    for (let i = 1; i < 51; i += 1) {
      const start = Date.now();
      await page.getByTestId('nav-page').nth(i).dblclick();
      await waitForRender(page);
      turns.push(Date.now() - start);
      await page.waitForTimeout(150);
      await sample();
    }
    record('50 Seiten blättern (ms)', distribution(turns));
    record('Bildspeicher Spitze Bytes', peakBytes);
    record('Fenster MB vorher, Spitze, nach Aufräumen', [
      before['Tab'],
      peakTab,
      (await memory(app))['Tab'],
    ]);
    record('Last in Ruhe nach dem Blättern %', await idleCpu(app, page));
    expect.soft(peakBytes).toBeLessThanOrEqual(128 * 1024 * 1024);
  } finally {
    await closeApp(app);
  }
});

for (const [label, build] of [
  ['je 500 Objekte', () => writeFullPagesProject(root, 100)],
  ['nur Rahmen und Schriftfeld', () => writeEmptyPagesProject(root, 100)],
] as const)
  test(`100 Blätter A3 als Druckdatei (${label})`, async () => {
    test.setTimeout(300_000);
    const { app, page } = await launchApp();
    try {
      await setContentSize(app, 1600, 1000);
      await open(app, page, await build());
      await clickMenu(app, 'file.print');
      await page.getByTestId('print-selection-all').check();
      await page.getByTestId('print-target-file').check();
      await expect(page.getByTestId('print-preview-label')).toContainText('Blatt 1 von 100');
      const pdf = join(root, 'druck100.pdf');
      await stubSavePath(app, pdf);
      const began = Date.now();
      await page.getByTestId('print-dialog').getByTestId('dialog-ok').click();
      await expect(page.getByText('PDF-Datei geschrieben: 100 Blätter')).toBeVisible({
        timeout: 240_000,
      });
      record(`Druckdatei 100 Blätter A3 (${label}): s, MB`, [
        (Date.now() - began) / 1000,
        round(statSync(pdf).size / 1024 / 1024),
      ]);
    } finally {
      await closeApp(app);
    }
  });

function library(id: string, symbols: number): string {
  const stroke = { width: null, lineType: null };
  return JSON.stringify({
    format: 'ecad-studio.symbol-library',
    formatVersion: 1,
    libraryId: id,
    version: '1.0.0',
    name: { de: id, en: id },
    license: 'LicenseRef-User-Defined',
    connectionGrid: 400,
    categories: [
      { id: 'custom', parentId: null, name: { de: 'Eigene', en: 'Own' }, sortOrder: 10 },
    ],
    symbols: Array.from({ length: symbols }, (_, i) => ({
      key: `probe.s${String(i)}`,
      revision: 1,
      name: { de: `Kasten ${String(i)}`, en: `Box ${String(i)}` },
      description: { de: 'Testsymbol', en: 'Test symbol' },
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
          stroke,
        },
        { kind: 'line', start: { x: -200, y: 400 }, end: { x: 200, y: -400 }, stroke },
      ],
      connections: [
        {
          id: '1',
          defaultName: '1',
          position: { x: 0, y: -400 },
          direction: 'up',
          nameLabel: null,
        },
        {
          id: '2',
          defaultName: '2',
          position: { x: 0, y: 400 },
          direction: 'down',
          nameLabel: null,
        },
      ],
      textSlots: [],
    })),
  });
}

test('20 Bibliotheken zu 1 MB nach dem ersten Bild', async () => {
  test.setTimeout(180_000);
  const userData = mkdtempSync(join(root, 'benutzer-'));
  const folder = join(userData, 'symbol-libraries');
  mkdirSync(folder, { recursive: true });
  for (let i = 0; i < 20; i += 1) {
    const id = `user.probe${String(i).padStart(2, '0')}`;
    writeFileSync(join(folder, `${id}.ecadlib.json`), library(id, 1600));
  }
  record('Bibliothek Bytes', statSync(join(folder, 'user.probe00.ecadlib.json')).size);
  const { app, page } = await launchApp(userData);
  try {
    await clickMenuWhenReady(app, page);
    const began = Date.now();
    await clickMenu(app, 'tools.symbolLibraries');
    await expect(page.getByTestId('library-entry')).toHaveCount(20, { timeout: 60_000 });
    record('Liste nach erstem Bild und Menü (ms)', Date.now() - began);
    const times = await page.evaluate(() => ({
      bisJetzt: performance.now(),
      marken: performance.getEntriesByType('mark').map((m) => [m.name, Math.round(m.startTime)]),
    }));
    record('Fenster seit Laden (ms)', times);
  } finally {
    await closeApp(app);
  }
});

async function clickMenuWhenReady(app: ElectronApplication, page: Page): Promise<void> {
  await expect(page.getByTestId('workspace')).toBeVisible();
  await clickMenu(app, 'file.new');
  await waitForRender(page);
}

/** Zeit vom Start bis zum ersten gezeichneten Blatt eines neuen Projekts und bis zur Oberfläche. */
async function startup(appDir: string): Promise<{ window: number; page: number }> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  delete env['ELECTRON_RUN_AS_NODE'];
  const userDataDir = mkdtempSync(join(root, 'start-'));
  prepareSettings(userDataDir);
  env['ECAD_USER_DATA_DIR'] = userDataDir;
  env['ECAD_E2E_WINDOW'] = 'background';
  const began = Date.now();
  const app = await electron.launch({ args: [appDir], env });
  try {
    const page = await app.firstWindow();
    await expect(page.getByTestId('workspace')).toBeVisible();
    const window = Date.now() - began;
    await clickMenu(app, 'file.new');
    await waitForRender(page);
    return { window, page: Date.now() - began };
  } finally {
    await closeApp(app);
  }
}

test('Startzeit', async () => {
  test.setTimeout(300_000);
  const old = process.env['ECAD_OLD_APP'];
  const dirs: [string, string][] = [['jetzt', process.cwd()]];
  if (old !== undefined && old !== '') dirs.push(['vorher', old]);
  const values = new Map(dirs.map(([name]) => [name, [] as { window: number; page: number }[]]));
  await startup(process.cwd());
  for (let i = 0; i < 15; i += 1) {
    for (const [name, dir] of i % 2 === 0 ? dirs : [...dirs].reverse()) {
      values.get(name)?.push(await startup(dir));
    }
  }
  for (const [name, runs] of values) {
    record(`Start ${name}: Oberfläche (ms)`, distribution(runs.map((r) => r.window)));
    record(`Start ${name}: erstes Blatt (ms)`, distribution(runs.map((r) => r.page)));
  }
});
