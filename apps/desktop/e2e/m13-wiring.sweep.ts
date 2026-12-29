/**
 * Zeitmessung je Zeigerschritt für die M13-Leistungsspecs, wie `move()` in `m12-load-perf`: ein Schritt ist die
 * Verarbeitung des Zeigerereignisses bis zur nächsten Aufgabe. Dazu wird, unverändert, die Zeit bis nach dem
 * folgenden Frame (mit Neuzeichnen) festgehalten.
 */
import type { Page } from '@playwright/test';

export interface Times {
  readonly max: number;
  readonly median: number;
}

export interface Steps {
  /** Verarbeitung des Ereignisses (Budget je Schritt). */
  readonly step: Times;
  /** Nur die Ereignisbehandlung selbst (ohne eingeschobenes Zeichnen), zur Einordnung. */
  readonly handlerMax: number;
  /** Ereignis bis nach dem nächsten Frame. */
  readonly frame: Times;
  /** Erster Schritt eines Ziehens (Aufnehmen), in `step` und `frame` nicht enthalten. */
  readonly pickup: number | null;
  readonly count: number;
  /** Schritte, in denen die Vorschau des Einsetzens und Verbindens etwas zeigte. */
  readonly planned: number;
  /**
   * Längste Abfrage des Plans direkt nach einem Schritt. Nahe 0: Er war schon berechnet, lag also in der
   * gemessenen Zeit.
   */
  readonly planAfterMax: number;
}

/**
 * Bewegt den Zeiger in `count` Schritten über die Zeichenfläche (Bruchteile ihrer Größe). `drag`: mit gedrückter
 * Taste vom ersten Punkt aus. `ctrl`: mit `Strg` (ohne Vorschau).
 */
export function sweep(
  page: Page,
  from: readonly [number, number],
  to: readonly [number, number],
  count: number,
  drag: boolean,
  ctrl = false,
): Promise<Steps> {
  return page.evaluate(
    async ({ a, b, n, down, held }) => {
      const canvas = document.querySelector('[data-testid=overlay-canvas]');
      if (canvas === null) throw new Error('canvas fehlt');
      const hook = globalThis as unknown as {
        __ECAD_WIRING_PREVIEW__?: () => { insertions: unknown[]; connections: unknown[] } | null;
      };
      const rect = canvas.getBoundingClientRect();
      const task = (): Promise<void> =>
        new Promise((done) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => {
            done();
          };
          channel.port2.postMessage(null);
        });
      const frame = async () => {
        await new Promise((done) => requestAnimationFrame(done));
        await task();
      };
      const at = (t: number) => ({
        x: rect.left + rect.width * (a[0] + (b[0] - a[0]) * t),
        y: rect.top + rect.height * (a[1] + (b[1] - a[1]) * t),
      });
      const fire = (type: string, p: { x: number; y: number }, buttons: number) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            clientX: p.x,
            clientY: p.y,
            button: type === 'pointermove' ? -1 : 0,
            buttons,
            ctrlKey: held,
            pointerId: 1,
            bubbles: true,
          }),
        );
      if (down) fire('pointerdown', at(0), 1);
      const steps: number[] = [];
      const frames: number[] = [];
      let pickup: number | null = null;
      let planned = 0;
      let planAfterMax = 0;
      let handlerMax = 0;
      for (let i = 1; i <= n; i += 1) {
        await frame();
        const t0 = performance.now();
        fire('pointermove', at(i / n), down ? 1 : 0);
        handlerMax = Math.max(handlerMax, performance.now() - t0);
        await task();
        const step = performance.now() - t0;
        await frame();
        const whole = performance.now() - t0;
        const t1 = performance.now();
        const plan = hook.__ECAD_WIRING_PREVIEW__?.() ?? null;
        planAfterMax = Math.max(planAfterMax, performance.now() - t1);
        if (plan !== null && plan.insertions.length + plan.connections.length > 0) planned += 1;
        if (down && i === 1) pickup = step;
        else {
          steps.push(step);
          frames.push(whole);
        }
      }
      if (down) fire('pointerup', at(1), 0);
      const round = (v: number) => Math.round(v * 10) / 10;
      const times = (values: number[]) => {
        const sorted = [...values].sort((x, y) => x - y);
        return {
          max: round(sorted.at(-1) ?? 0),
          median: round(sorted[Math.floor(sorted.length / 2)] ?? 0),
        };
      };
      return {
        step: times(steps),
        handlerMax: round(handlerMax),
        frame: times(frames),
        pickup: pickup === null ? null : round(pickup),
        count: steps.length,
        planned,
        planAfterMax: round(planAfterMax),
      };
    },
    { a: from, b: to, n: count, down: drag, held: ctrl },
  );
}

export function record(name: string, steps: Steps): void {
  // eslint-disable-next-line no-console -- Messwerte im Testprotokoll
  console.log(`M13-A6 ${name}: ${JSON.stringify(steps)}`);
}
