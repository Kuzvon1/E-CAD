/**
 * M13 T6b (ADR 0075, Nachtrag M13): Beim Verschieben zeichnet die Szene nur die betroffenen Kacheln neu. Nach
 * dem Loslassen, nach `Esc` und nach Rückgängig muss das Bild pixelgleich mit einem frisch gezeichneten sein.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  pagePoint,
  setContentSize,
  stateOfFile,
  stubOpenPath,
  waitForRender,
} from './helpers';
import { createProject, librarySource } from './m13-accept.fixture';

interface Px {
  readonly x: number;
  readonly y: number;
}

async function withPage(
  run: (page: Page, app: ElectronApplication, symbol: Px) => Promise<void>,
): Promise<void> {
  const file = process.env['ECAD_PERF_WIRES_FILE'];
  if (file === undefined) throw new Error('ECAD_PERF_WIRES_FILE fehlt (globalSetup)');
  const target = await wiredSymbol(file);
  const { app, page } = await launchApp();
  try {
    await setContentSize(app, 1600, 1000);
    await stubOpenPath(app, file);
    await clickMenu(app, 'file.open');
    await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 5000', {
      timeout: 30_000,
    });
    await waitForRender(page);
    await run(page, app, await pagePoint(page, target[0], target[1]));
  } finally {
    await closeApp(app);
  }
}

/** Mitte (mm) eines Symbols mit mindestens zwei Leitungen nahe der Blattmitte, das dort getroffen wird. */
async function wiredSymbol(file: string): Promise<[number, number]> {
  const { approximateTextMetrics, createPageQueries } = await import('@ecad/core');
  const state = await stateOfFile(file);
  const queries = createPageQueries(state, approximateTextMetrics);
  const symbols = [...state.pageObjects.values()]
    .flatMap((o) => (o.kind === 'symbol' ? [o] : []))
    .filter((o) => state.getAttachedWireIds(o.id).length >= 2)
    .sort(
      (a, b) =>
        Math.hypot(a.position.x - 21_000, a.position.y - 14_850) -
        Math.hypot(b.position.x - 21_000, b.position.y - 14_850),
    );
  for (const symbol of symbols) {
    // knapp unter dem oberen Anschluss: Körper oder Anschlussstrich, kein Text
    const point = { x: symbol.position.x, y: symbol.position.y + 200 };
    if (queries.hitTest(symbol.pageId, point, 60)[0]?.objectId === symbol.id) {
      return [point.x / 100, point.y / 100];
    }
  }
  throw new Error('kein Symbol');
}

/** Zeigerereignis auf der Zeichenfläche und danach zwei Bilder. */
async function pointer(page: Page, type: string, at: Px): Promise<void> {
  await page.evaluate(
    async ({ kind, p }) => {
      const overlay = document.querySelector('[data-testid=overlay-canvas]');
      overlay?.dispatchEvent(
        new PointerEvent(kind, {
          clientX: p.x,
          clientY: p.y,
          button: kind === 'pointermove' ? -1 : 0,
          buttons: kind === 'pointerup' ? 0 : 1,
          pointerId: 1,
          bubbles: true,
        }),
      );
      for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
    },
    { kind: type, p: at },
  );
}

/** Drückt an `from` und zieht in Schritten; die Taste bleibt gedrückt. */
async function drag(page: Page, from: Px, dx: number, dy: number, steps = 6): Promise<Px> {
  await pointer(page, 'pointerdown', from);
  let at = from;
  for (let i = 1; i <= steps; i++) {
    at = { x: from.x + (dx * i) / steps, y: from.y + (dy * i) / steps };
    await pointer(page, 'pointermove', at);
  }
  return at;
}

/**
 * Legt das Szenenbild unter einem Namen in der Seite ab. Als PNG, nicht mit `getImageData`: Nach mehreren solchen
 * Abfragen rastert Chromium die Zeichenfläche anders, dann weicht das ganze Bild minimal ab.
 */
async function keep(page: Page, name: string): Promise<void> {
  await page.evaluate((key) => {
    const scene = document.querySelector<HTMLCanvasElement>('[data-testid=scene-canvas]');
    if (!scene) throw new Error('scene-canvas fehlt');
    const store = globalThis as { __IMAGES__?: Record<string, string> };
    (store.__IMAGES__ ??= {})[key] = scene.toDataURL();
  }, name);
}

/** Zahl der Pixel, die sich um mehr als `tolerance` je Kanal unterscheiden. */
function differing(page: Page, a: string, b: string, tolerance = 0): Promise<number> {
  return page.evaluate(
    async ({ first, second, tol }) => {
      const pixels = async (key: string): Promise<Uint8ClampedArray> => {
        const url = (globalThis as { __IMAGES__?: Record<string, string> }).__IMAGES__?.[key];
        if (url === undefined) throw new Error('Bild fehlt');
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('2d-Kontext fehlt');
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      const x = await pixels(first);
      const y = await pixels(second);
      if (x.length !== y.length) return Infinity;
      let n = 0;
      for (let i = 0; i < x.length; i += 4) {
        for (let k = 0; k < 4; k++) {
          if (Math.abs((x[i + k] ?? 0) - (y[i + k] ?? 0)) > tol) {
            n++;
            break;
          }
        }
      }
      return n;
    },
    { first: a, second: b, tol: tolerance },
  );
}

/** Fenstergröße ändern und zurück: Die Szene wird vollständig neu gezeichnet. */
async function rebuild(page: Page, app: ElectronApplication): Promise<void> {
  const width = () =>
    page.evaluate(
      () => document.querySelector<HTMLCanvasElement>('[data-testid=scene-canvas]')?.width ?? 0,
    );
  const before = await width();
  await setContentSize(app, 1500, 940);
  await expect.poll(width).not.toBe(before);
  await setContentSize(app, 1600, 1000);
  await expect.poll(width).toBe(before);
  await settle(page);
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(400);
  await page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
  });
}

test('Verschieben mit Leitungen: während des Ziehens richtig, danach und nach Rückgängig pixelgleich', async () => {
  test.setTimeout(120_000);
  await withPage(async (page, app, symbol) => {
    await keep(page, 'anfang');
    const end = await drag(page, symbol, 180, 120);
    await keep(page, 'ziehen');
    expect(await differing(page, 'anfang', 'ziehen')).toBeGreaterThan(50);
    // Größenänderung mitten im Ziehen: volles Bild desselben Standes. Kantenglättung darf abweichen
    // (Striche liegen in anderen Stapeln), fehlende oder stehengebliebene Teile nicht.
    await rebuild(page, app);
    await keep(page, 'ziehen-voll');
    expect(await differing(page, 'ziehen', 'ziehen-voll', 32)).toBe(0);
    await pointer(page, 'pointermove', { x: end.x + 20, y: end.y });
    await pointer(page, 'pointerup', { x: end.x + 20, y: end.y });
    await settle(page);
    await keep(page, 'danach');
    await rebuild(page, app);
    await keep(page, 'danach-neu');
    expect(await differing(page, 'danach', 'danach-neu')).toBe(0);
    await clickMenu(app, 'edit.undo');
    await settle(page);
    await keep(page, 'undo');
    expect(await differing(page, 'anfang', 'undo')).toBe(0);
  });
});

test('Abbruch mit Esc: pixelgleich wie vorher', async () => {
  test.setTimeout(120_000);
  await withPage(async (page, _app, symbol) => {
    await keep(page, 'anfang');
    await drag(page, symbol, -160, 90);
    await page.keyboard.press('Escape');
    await settle(page);
    await keep(page, 'esc');
    expect(await differing(page, 'anfang', 'esc')).toBe(0);
  });
});

test('Zoomen während des Ziehens: danach pixelgleich', async () => {
  test.setTimeout(120_000);
  await withPage(async (page, app, symbol) => {
    const at = await drag(page, symbol, 100, 60);
    for (let i = 0; i < 3; i++) {
      await page.evaluate((p) => {
        document.querySelector('[data-testid=overlay-canvas]')?.dispatchEvent(
          new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            clientX: p.x,
            clientY: p.y,
            deltaY: -100,
          }),
        );
      }, at);
      await pointer(page, 'pointermove', { x: at.x + 15 * (i + 1), y: at.y });
    }
    await settle(page);
    await pointer(page, 'pointermove', { x: at.x + 90, y: at.y + 30 });
    await pointer(page, 'pointerup', { x: at.x + 90, y: at.y + 30 });
    await settle(page);
    await keep(page, 'danach');
    await rebuild(page, app);
    await keep(page, 'neu');
    expect(await differing(page, 'danach', 'neu')).toBe(0);
  });
});

test('Alles ausgewählt verschieben: danach und nach Rückgängig pixelgleich', async () => {
  test.setTimeout(120_000);
  await withPage(async (page, app, symbol) => {
    await keep(page, 'anfang');
    await clickMenu(app, 'edit.selectAll');
    await expect(page.getByTestId('status-selection')).toHaveText('Auswahl: 5000');
    const at = await drag(page, symbol, 40, 30, 3);
    await pointer(page, 'pointerup', at);
    await settle(page);
    await keep(page, 'danach');
    expect(await differing(page, 'anfang', 'danach')).toBeGreaterThan(1000);
    await rebuild(page, app);
    await keep(page, 'neu');
    expect(await differing(page, 'danach', 'neu')).toBe(0);
    await clickMenu(app, 'edit.undo');
    await settle(page);
    await keep(page, 'undo');
    expect(await differing(page, 'anfang', 'undo')).toBe(0);
  });
});

/** Spule mit Kontaktspiegel, Schließer in der Nachbarspalte, an dessen Leitung ein Abzweig mit Knoten. */
function mirrorScene(dir: string) {
  return createProject(dir, ({ core, pageId, state, run }) => {
    const place = (category: string, key: string, x: number, deviceId?: string): string =>
      run(
        core.placeSymbol({
          pageId,
          source: librarySource(category, key),
          placement: { position: { x, y: 10_000 }, rotation: 0, mirrored: false },
          device: deviceId === undefined ? { type: 'new' } : { type: 'existing', deviceId },
        }),
      );
    const coil = place('coils', 'coil.contactor', 12_000);
    const object = state().pageObjects.get(coil);
    const deviceId = object?.kind === 'symbol' ? (object.deviceId ?? '') : '';
    const contact = place('contacts', 'contact.no', 24_000, deviceId);
    const up = run(
      core.drawWire({
        pageId,
        from: { type: 'connection', objectId: contact, connectionId: 'c1' },
        to: { type: 'free', point: { x: 24_000, y: 5_000 } },
      }),
    );
    run(
      core.drawWire({
        pageId,
        from: { type: 'onWire', wireId: up, point: { x: 24_000, y: 7_000 } },
        to: { type: 'free', point: { x: 30_000, y: 7_000 } },
      }),
    );
  });
}

for (const [name, grab] of [
  ['Spule (Kontaktspiegel zieht mit)', [120, 101]],
  ['Schließer am Knoten (Querverweis und Spiegel ändern sich)', [240, 101]],
] as const) {
  test(`${name}: danach und nach Rückgängig pixelgleich`, async () => {
    test.setTimeout(120_000);
    const dir = mkdtempSync(join(tmpdir(), 'ecad-m13r-'));
    const { file } = await mirrorScene(dir);
    const { app, page } = await launchApp();
    try {
      await setContentSize(app, 1600, 1000);
      await stubOpenPath(app, file);
      await clickMenu(app, 'file.open');
      await waitForRender(page);
      await settle(page);
      await keep(page, 'anfang');
      const from = await pagePoint(page, grab[0], grab[1]);
      const at = await drag(page, from, 170, 60);
      await keep(page, 'ziehen');
      expect(await differing(page, 'anfang', 'ziehen')).toBeGreaterThan(50);
      // Volles Bild desselben Standes: Kantenglättung darf abweichen, fehlende oder stehende Teile nicht.
      await rebuild(page, app);
      await keep(page, 'ziehen-voll');
      expect(await differing(page, 'ziehen', 'ziehen-voll', 32)).toBe(0);
      await pointer(page, 'pointerup', at);
      await settle(page);
      await keep(page, 'danach');
      await rebuild(page, app);
      await keep(page, 'danach-neu');
      expect(await differing(page, 'danach', 'danach-neu')).toBe(0);
      await clickMenu(app, 'edit.undo');
      await settle(page);
      await keep(page, 'undo');
      expect(await differing(page, 'anfang', 'undo')).toBe(0);
    } finally {
      await closeApp(app);
    }
  });
}
