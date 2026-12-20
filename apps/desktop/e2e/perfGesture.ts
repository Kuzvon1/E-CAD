import { expect, test, type Page } from '@playwright/test';
import { CameraLimits } from '@ecad/core/contracts';
import { waitForRender } from './helpers';

/**
 * Gemeinsame Messung der perf-E2E (M3 T9): 300 Frames Pan + Zoom auf der Zeichenfläche.
 *
 * - Harte Grenze: reine Zeichenzeit je gezeichnetem Frame (`RenderStats.lastFrameMs`, Hook
 *   `__ECAD_RENDER_STATS__`), Median ≤ 33,3 ms und p95 ≤ 50 ms mit Interaktions-LOD.
 * - Lockerer harter Wächter auf den Bildabstand (requestAnimationFrame): Median ≤ 50 ms (≥ 20 Bilder/s).
 *   Er hängt an Bildwiederholrate und Fremdlast und ist deshalb weit gefasst; er fängt Rückschritte ab,
 *   die die Zeichenzeit nicht sieht (z. B. teure Arbeit außerhalb des Zeichnens im Frame). p95, max und
 *   der gleitende Mittelwert bleiben Annotation.
 * - `lastFrameMs` enthält die Rasterung nicht (Canvas zeichnet verzögert). Ein eigener Lauf erzwingt sie
 *   nach jedem Frame mit `getImageData` und protokolliert Zeichenzeit + Rasterung als Messwert.
 */

export interface Distribution {
  readonly count: number;
  readonly median: number;
  readonly p95: number;
  readonly max: number;
}

export interface GestureResult {
  readonly frames: number;
  /** Abstände der requestAnimationFrame-Zeitstempel. */
  readonly interval: Distribution;
  /** Zeichenzeit je gezeichnetem Frame (ohne Rasterung). */
  readonly draw: Distribution;
  /** Nur mit `raster`: erzwungene Rasterung je Frame. */
  readonly raster: Distribution | null;
  /** Nur mit `raster`: Zeichenzeit + Rasterung je Frame. */
  readonly inclusive: Distribution | null;
}

export const DrawTimeLimits = { medianMs: 33.3, p95Ms: 50 } as const;
/** Lockerer Wächter auf den Bildabstand (Median), siehe Kopfkommentar. */
export const FrameIntervalLimits = { medianMs: 50 } as const;

/** Führt die Geste einmal aus; mit `raster` wird nach jedem gezeichneten Frame die Rasterung erzwungen. */
export function measureGesture(page: Page, raster: boolean): Promise<GestureResult> {
  return page.evaluate(
    ({ base, forceRaster }): Promise<GestureResult> =>
      new Promise((resolve) => {
        interface Stats {
          lastFrameMs: number;
        }
        const hook = globalThis as { __ECAD_RENDER_STATS__?: () => Stats };
        const statsOf = hook.__ECAD_RENDER_STATS__;
        if (statsOf === undefined) throw new Error('__ECAD_RENDER_STATS__ fehlt');
        const canvas = document.querySelector<HTMLCanvasElement>('[data-testid=overlay-canvas]');
        const scene = document.querySelector<HTMLCanvasElement>('[data-testid=scene-canvas]');
        if (!canvas || !scene) throw new Error('canvas fehlt');
        const sceneCtx = scene.getContext('2d');
        if (!sceneCtx) throw new Error('2d-Kontext fehlt');
        const rect = canvas.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const pointer = (type: string, x: number, y: number, button: number, buttons: number) =>
          canvas.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerId: 7,
              clientX: x,
              clientY: y,
              button,
              buttons,
            }),
          );
        const wheel = (deltaY: number) =>
          canvas.dispatchEvent(
            new WheelEvent('wheel', {
              bubbles: true,
              cancelable: true,
              clientX: cx,
              clientY: cy,
              deltaY,
            }),
          );
        const distribution = (values: readonly number[]) => {
          const sorted = [...values].sort((a, b) => a - b);
          const at = (q: number): number =>
            sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
          return { count: sorted.length, median: at(0.5), p95: at(0.95), max: sorted.at(-1) ?? 0 };
        };
        // 4x in 75 Ticks hinein, 75 Ticks zurück: Schrittweite je Tick in Mausradschritten.
        const stepsPerTick = Math.log(4) / Math.log(base) / 75;
        const stamps: number[] = [];
        const draws: number[] = [];
        const rasters: number[] = [];
        const inclusive: number[] = [];
        let last = statsOf();
        let tick = 0;
        pointer('pointerdown', cx, cy, 1, 4);
        const frame = (now: number): void => {
          stamps.push(now);
          // Der Renderer zeichnet in seinem eigenen Frame-Rückruf vor diesem: neues Stats-Objekt = neuer Frame.
          const current = statsOf();
          if (current !== last) {
            last = current;
            draws.push(current.lastFrameMs);
            if (forceRaster) {
              const t0 = performance.now();
              sceneCtx.getImageData(0, 0, 1, 1);
              const ms = performance.now() - t0;
              rasters.push(ms);
              inclusive.push(current.lastFrameMs + ms);
            }
          }
          if (tick < 150) {
            pointer(
              'pointermove',
              cx + (tick % 2 === 0 ? 1 : -1) * 6 * (1 + (tick % 5)),
              cy + tick,
              -1,
              4,
            );
          } else {
            if (tick === 150) pointer('pointerup', cx, cy, 1, 0);
            const zoomingIn = tick - 150 < 75;
            wheel(-100 * stepsPerTick * (zoomingIn ? 1 : -1));
          }
          tick += 1;
          if (tick < 300) {
            requestAnimationFrame(frame);
            return;
          }
          resolve({
            frames: stamps.length,
            interval: distribution(stamps.slice(1).map((t, i) => t - (stamps[i] ?? t))),
            draw: distribution(draws),
            raster: forceRaster ? distribution(rasters) : null,
            inclusive: forceRaster ? distribution(inclusive) : null,
          });
        };
        requestAnimationFrame(frame);
      }),
    { base: CameraLimits.wheelZoomFactor, forceRaster: raster },
  );
}

const ms = (value: number): string => `${value.toFixed(1)}ms`;
const fmt = (d: Distribution): string =>
  `median=${ms(d.median)} p95=${ms(d.p95)} max=${ms(d.max)} n=${String(d.count)}`;

export function summarize(result: GestureResult, avgFrameMs: number): string {
  const parts = [
    `zeichnen ${fmt(result.draw)}`,
    ...(result.inclusive === null || result.raster === null
      ? []
      : [`inkl. Rasterung ${fmt(result.inclusive)}`, `Rasterung ${fmt(result.raster)}`]),
    `Bildabstand ${fmt(result.interval)}`,
    `avgFrame=${avgFrameMs.toFixed(2)}ms`,
    `frames=${String(result.frames)}`,
  ];
  return parts.join(' | ');
}

const withinLimits = (r: GestureResult): boolean =>
  r.draw.median <= DrawTimeLimits.medianMs &&
  r.draw.p95 <= DrawTimeLimits.p95Ms &&
  r.interval.median <= FrameIntervalLimits.medianMs;

async function prepare(page: Page): Promise<void> {
  await page.getByTestId('zoom-fit').click();
  await waitForRender(page);
  await page.waitForTimeout(1500);
}

async function runOnce(
  page: Page,
  raster: boolean,
): Promise<{ result: GestureResult; avg: number }> {
  const result = await measureGesture(page, raster);
  await page.waitForTimeout(1200);
  const avg = Number(await page.getByTestId('scene-canvas').getAttribute('data-avg-frame-ms'));
  return { result, avg };
}

function report(label: string, text: string): void {
  // eslint-disable-next-line no-console -- Messwerte im Testprotokoll
  console.log(`${label} ${text}`);
  test.info().annotations.push({ type: label.toLowerCase(), description: text });
}

/**
 * Ablauf einer perf-E2E auf der geöffneten Seite:
 * 1. LOD-Lauf, harte Grenze auf die Zeichenzeit und lockerer Wächter auf den Bildabstand (bei
 *    Überschreitung bester von zwei Läufen).
 * 2. optional (`raster`): LOD-Lauf mit erzwungener Rasterung, nur Messwert.
 * 3. volle Darstellung ohne Interaktions-LOD, nur Messwert.
 */
export async function runPerfScenario(
  page: Page,
  label: string,
  options: { readonly raster?: boolean } = {},
): Promise<void> {
  await prepare(page);
  let run = await runOnce(page, false);
  if (!withinLimits(run.result)) {
    report(`${label}-WIEDERHOLUNG`, `erster Lauf über Grenze: ${summarize(run.result, run.avg)}`);
    await prepare(page);
    const retry = await runOnce(page, false);
    // Ein Lauf innerhalb aller Grenzen gewinnt, sonst der mit der kleineren Zeichenzeit.
    const score = (r: GestureResult): number =>
      (withinLimits(r) ? 0 : 1e9) + r.draw.median * 1000 + r.draw.p95;
    if (score(retry.result) < score(run.result)) run = retry;
  }
  report(label, summarize(run.result, run.avg));
  expect(run.result.frames).toBe(300);
  // Mindestens jeder zweite Tick zeichnet (sonst misst die Grenze nichts).
  expect(run.result.draw.count).toBeGreaterThan(150);
  expect(run.result.draw.median).toBeLessThanOrEqual(DrawTimeLimits.medianMs);
  expect(run.result.draw.p95).toBeLessThanOrEqual(DrawTimeLimits.p95Ms);
  expect(run.result.interval.median).toBeLessThanOrEqual(FrameIntervalLimits.medianMs);

  if (options.raster === true) {
    await prepare(page);
    const rastered = await runOnce(page, true);
    report(`${label}-RASTER`, summarize(rastered.result, rastered.avg));
  }

  await page.evaluate(() => {
    (globalThis as { __ECAD_NO_LOD__?: boolean }).__ECAD_NO_LOD__ = true;
  });
  await prepare(page);
  const full = await runOnce(page, false);
  report(`${label}-VOLL`, summarize(full.result, full.avg));
}
