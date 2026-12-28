import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  clickMenu,
  closeApp,
  launchApp,
  setContentSize,
  stubMessageBox,
  stubOpenPath,
  waitForRender,
} from './helpers';

/**
 * M12 T2 (ADR 0075), Abnahme 3, 4, 5 und 7: Zoomen und Verschieben aus dem Zwischenbild auf der Seite
 * mit 2000 Symbolen und 3000 Leitungen.
 */

async function open(): Promise<{ app: ElectronApplication; page: Page }> {
  const file = process.env['ECAD_PERF_WIRES_FILE'];
  if (file === undefined) throw new Error('ECAD_PERF_WIRES_FILE fehlt (globalSetup)');
  const { app, page } = await launchApp();
  await setContentSize(app, 1600, 1000);
  await stubOpenPath(app, file);
  await clickMenu(app, 'file.open');
  await expect(page.getByTestId('status-objects')).toHaveText('Objekte: 5000', { timeout: 30_000 });
  await waitForRender(page);
  return { app, page };
}

const frames = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );

/** Radschritte in der Mitte der Zeichenfläche (positiv = hinein). */
function wheel(page: Page, steps: number): Promise<void> {
  return page.evaluate((n) => {
    const overlay = document.querySelector<HTMLCanvasElement>('[data-testid=overlay-canvas]');
    if (!overlay) throw new Error('overlay-canvas fehlt');
    const r = overlay.getBoundingClientRect();
    overlay.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
        deltaY: -100 * n,
      }),
    );
  }, steps);
}

const image = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const scene = document.querySelector<HTMLCanvasElement>('[data-testid=scene-canvas]');
    if (!scene) throw new Error('scene-canvas fehlt');
    return scene.toDataURL();
  });

/** Nach der Geste: 150 ms Nachlauf plus Zeichnen abwarten. */
async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(600);
  await frames(page);
}

for (const dpr of [1, 1.25, 1.5]) {
  test(`Bild nach der Geste pixelgleich zum Neuaufbau, Pixeldichte ${String(dpr)}`, async () => {
    test.setTimeout(120_000);
    const { app, page } = await open();
    try {
      await app.evaluate(({ BrowserWindow }, factor) => {
        BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(factor);
      }, dpr);
      await expect.poll(() => page.evaluate(() => window.devicePixelRatio)).toBeCloseTo(dpr, 5);
      await page.getByTestId('zoom-fit').click();
      await settle(page);

      // Geste: hineinzoomen und verschieben; währenddessen ein Bild aus dem Zwischenspeicher.
      for (let i = 0; i < 6; i++) await wheel(page, 1);
      await frames(page);
      const during = await image(page);
      await settle(page);
      const after = await image(page);
      expect(during).not.toBe(after);

      // Neuaufbau: Fenstergröße ändern und zurück setzt beide Zeichenflächen vollständig neu auf.
      await setContentSize(app, 1500, 940);
      await settle(page);
      await setContentSize(app, 1600, 1000);
      await settle(page);
      const rebuilt = await image(page);
      expect(rebuilt === after).toBe(true);
    } finally {
      await closeApp(app);
    }
  });
}

test('Verschieben über drei Bildschirmbreiten: kein leerer Rand', async () => {
  test.setTimeout(120_000);
  const { app, page } = await open();
  try {
    await page.getByTestId('zoom-fit').click();
    await settle(page);
    // so weit hinein, dass vier Ausschnittsbreiten auf dem Blatt liegen (Faktor 1,2 je Schritt o. ä.)
    for (let i = 0; i < 12; i++) await wheel(page, 1);
    await settle(page);
    const result = await page.evaluate(async () => {
      const scene = document.querySelector<HTMLCanvasElement>('[data-testid=scene-canvas]');
      if (!scene) throw new Error('scene-canvas fehlt');
      const overlay = document.querySelector<HTMLCanvasElement>('[data-testid=overlay-canvas]');
      if (!overlay) throw new Error('overlay-canvas fehlt');
      const ctx = scene.getContext('2d');
      if (!ctx) throw new Error('2d-Kontext fehlt');
      const r = overlay.getBoundingClientRect();
      const frame = (): Promise<void> =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              resolve();
            }),
          ),
        );
      let x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const pointer = (type: string, button: number, buttons: number) =>
        overlay.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 7,
            clientX: x,
            clientY: y,
            button,
            buttons,
          }),
        );
      /** Anteil bemalter Pixel; das Blatt ist deckend weiß, eine Lücke wäre durchsichtig. */
      const painted = (sx: number, sy: number, w: number, h: number): number => {
        const data = ctx.getImageData(sx, sy, w, h).data;
        let n = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) n++;
        return n / (w * h);
      };
      const strip = 48;
      const edges = (): number[] => [
        painted(0, 0, strip, scene.height),
        painted(scene.width - strip, 0, strip, scene.height),
        painted(0, 0, scene.width, strip),
        painted(0, scene.height - strip, scene.width, strip),
      ];
      const passes: { distance: number; minimum: number }[] = [];
      // erst nach rechts (Inhalt folgt der Maus: von der Blattmitte zum linken Rand), dann zurück
      for (const [direction, count] of [
        [1, 15],
        [-1, 30],
      ] as const) {
        pointer('pointerdown', 1, 4);
        let minimum = 1;
        for (let i = 0; i < count; i++) {
          x += (direction * r.width) / 10;
          pointer('pointermove', -1, 4);
          await frame();
          minimum = Math.min(minimum, ...edges());
        }
        pointer('pointerup', 1, 0);
        passes.push({ distance: (count * r.width) / 10 / r.width, minimum });
      }
      return passes;
    });
    // eslint-disable-next-line no-console -- Messwert im Testprotokoll
    console.log(`ZWISCHENBILD Rand ${JSON.stringify(result)}`);
    expect(result[1]?.distance).toBeCloseTo(3, 5);
    for (const pass of result) expect(pass.minimum).toBe(1);
  } finally {
    await closeApp(app);
  }
});

test('Änderung während der Geste ist sofort sichtbar', async () => {
  test.setTimeout(120_000);
  const { app, page } = await open();
  try {
    await page.getByTestId('zoom-fit').click();
    await settle(page);
    // Geste offen halten: abwechselnd winzige Radschritte, Abstand kleiner als der Nachlauf von 150 ms
    await page.evaluate(() => {
      const overlay = document.querySelector<HTMLCanvasElement>('[data-testid=overlay-canvas]');
      if (!overlay) throw new Error('overlay-canvas fehlt');
      let sign = 1;
      const timer = setInterval(() => {
        sign = -sign;
        overlay.dispatchEvent(
          new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: sign * 0.01 }),
        );
      }, 30);
      (globalThis as { stopGesture?: () => void }).stopGesture = () => {
        clearInterval(timer);
      };
    });
    await frames(page);
    const painted = (): Promise<number> =>
      page.evaluate(() => {
        const scene = document.querySelector<HTMLCanvasElement>('[data-testid=scene-canvas]');
        if (!scene) throw new Error('scene-canvas fehlt');
        const data = scene.getContext('2d')?.getImageData(0, 0, scene.width, scene.height).data;
        if (!data) throw new Error('2d-Kontext fehlt');
        let n = 0;
        // nur gezeichnete (nicht weiße) Pixel zählen, das Blatt selbst ist deckend weiß
        for (let i = 0; i < data.length; i += 4) {
          const sum = (data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0);
          if (data[i + 3] !== 0 && sum < 600) n++;
        }
        return n;
      });
    const before = await painted();
    await page.getByTestId('layer-visible-symbols').uncheck();
    // die Änderung läuft über Main; sichtbar werden muss sie, während die Geste noch läuft
    await expect.poll(painted, { timeout: 5000 }).toBeLessThan(before * 0.9);
    const after = await painted();
    await page.evaluate(() => {
      (globalThis as { stopGesture?: () => void }).stopGesture?.();
    });
    // eslint-disable-next-line no-console -- Messwert im Testprotokoll
    console.log(`ZWISCHENBILD Pixel mit/ohne Symbole ${String(before)}/${String(after)}`);
  } finally {
    await closeApp(app);
  }
});

test('Speicher nach 50 Seitenwechseln nicht gewachsen', async () => {
  test.setTimeout(240_000);
  const { app, page } = await open();
  try {
    await page.getByTestId('nav-new-page').click();
    await expect(page.getByTestId('nav-page')).toHaveCount(2);
    const cdp = await page.context().newCDPSession(page);
    const privateMb = async (): Promise<number> => {
      await cdp.send('HeapProfiler.collectGarbage');
      await page.waitForTimeout(1000);
      const kb = await app.evaluate(({ app: electron, BrowserWindow }) => {
        const pid = BrowserWindow.getAllWindows()[0]?.webContents.getOSProcessId();
        return electron.getAppMetrics().find((m) => m.pid === pid)?.memory.privateBytes ?? 0;
      });
      return kb / 1024;
    };
    const switchPages = async (times: number): Promise<void> => {
      for (let i = 0; i < times; i++) {
        await page
          .getByTestId('nav-page')
          .nth(i % 2)
          .click();
        await frames(page);
        if (i % 2 === 0) {
          await wheel(page, 1);
          await frames(page);
          await page.waitForTimeout(200);
        }
      }
    };
    await switchPages(10);
    const start = await privateMb();
    await switchPages(50);
    const middle = await privateMb();
    await switchPages(50);
    const end = await privateMb();
    // eslint-disable-next-line no-console -- Messwert im Testprotokoll
    console.log(
      `ZWISCHENBILD Speicher Renderer MB nach 10/60/110 Wechseln: ${start.toFixed(0)}/${middle.toFixed(0)}/${end.toFixed(0)}`,
    );
    expect(start).toBeGreaterThan(0);
    // ein liegen gebliebenes Zwischenbild je Seite wären hier rund 10 MB je Wechsel
    expect(end - start).toBeLessThan(50);
    await stubMessageBox(app, 1);
  } finally {
    await closeApp(app);
  }
});
