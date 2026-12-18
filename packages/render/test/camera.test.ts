import { describe, expect, it } from 'vitest';
import { CameraLimits } from '@ecad/core';
import {
  clampScale,
  pageToScreen,
  panBy,
  screenToPage,
  visibleBox,
  wheelFactor,
  zoomAt,
  zoomToFit,
} from '../src/index';

const vp = { width: 1000, height: 600 };

describe('Kamera', () => {
  it('screen↔page sind invers', () => {
    const cam = { center: { x: 12_345, y: 6789 }, scale: 0.0377 };
    const p = { x: 321, y: 222 };
    const back = pageToScreen(cam, vp, screenToPage(cam, vp, p));
    expect(back.x).toBeCloseTo(p.x, 6);
    expect(back.y).toBeCloseTo(p.y, 6);
  });

  it('Zoom um Cursor hält den Seitenpunkt unter dem Cursor fest', () => {
    let cam = { center: { x: 10_000, y: 7000 }, scale: 0.05 };
    const cursor = { x: 730, y: 140 };
    const before = screenToPage(cam, vp, cursor);
    for (const f of [wheelFactor(1), wheelFactor(3), wheelFactor(-2), 0.37]) {
      cam = zoomAt(cam, vp, cursor, f);
      const after = screenToPage(cam, vp, cursor);
      expect(after.x).toBeCloseTo(before.x, 6);
      expect(after.y).toBeCloseTo(before.y, 6);
    }
  });

  it('Grenzen CameraLimits', () => {
    const cam = { center: { x: 0, y: 0 }, scale: 0.05 };
    expect(zoomAt(cam, vp, { x: 0, y: 0 }, 1e9).scale).toBe(CameraLimits.maxScale);
    expect(zoomAt(cam, vp, { x: 0, y: 0 }, 1e-9).scale).toBe(CameraLimits.minScale);
    expect(clampScale(5)).toBe(CameraLimits.maxScale);
  });

  it('zoomToFit zeigt das Blatt mit Rand vollständig und zentriert', () => {
    const box = { minX: 0, minY: 0, maxX: 42_000, maxY: 29_700 };
    const cam = zoomToFit(box, vp, 20);
    const v = visibleBox(cam, vp);
    expect(v.minX).toBeLessThanOrEqual(0);
    expect(v.maxX).toBeGreaterThanOrEqual(42_000);
    expect(v.minY).toBeLessThanOrEqual(0);
    expect(v.maxY).toBeGreaterThanOrEqual(29_700);
    expect(cam.center).toEqual({ x: 21_000, y: 14_850 });
    // Rand: Blatt belegt höchstens Viewport − 2·Rand in der begrenzenden Achse
    expect(29_700 * cam.scale).toBeCloseTo(vp.height - 40, 6);
  });

  it('Pan: Inhalt folgt der Maus', () => {
    const cam = { center: { x: 0, y: 0 }, scale: 0.1 };
    const p = { x: 5000, y: 3000 };
    const s0 = pageToScreen(cam, vp, p);
    const s1 = pageToScreen(panBy(cam, 30, -20), vp, p);
    expect(s1.x - s0.x).toBeCloseTo(30, 9);
    expect(s1.y - s0.y).toBeCloseTo(-20, 9);
  });
});
