import { describe, expect, it } from 'vitest';
import type { Box, RouteRequest, RouteStatus } from '../../src/index';
import { routeOrthogonal, RoutingDefaults } from '../../src/index';
import { createRng } from '../../src/test-support/index';
import { dirOf, ep, randomEndpoint, randomScene, routeViolations } from './routingHelpers';

const G = 400;

function req(partial: Partial<RouteRequest> & Pick<RouteRequest, 'start' | 'end'>): RouteRequest {
  return { grid: G, obstacles: [], existingSegments: [], ...partial };
}

function expectValid(request: RouteRequest): ReturnType<typeof routeOrthogonal> {
  const res = routeOrthogonal(request);
  expect(routeViolations(request, res)).toEqual([]);
  return res;
}

describe('routeOrthogonal – Tabellenfälle', () => {
  it('gerade senkrecht (Start = Ziel-Achse) → direct', () => {
    const res = expectValid(req({ start: ep(0, 0, 'down'), end: ep(0, 4000, 'up') }));
    expect(res.status).toBe('direct');
    expect(res.points).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 4000 },
    ]);
    expect(res.bends).toBe(0);
    expect(res.length).toBe(4000);
  });

  it('gerade waagerecht mit freien Enden → direct', () => {
    const res = expectValid(req({ start: ep(0, 800), end: ep(6000, 800) }));
    expect(res.status).toBe('direct');
    expect(res.points).toHaveLength(2);
  });

  it('L-Form', () => {
    const res = expectValid(req({ start: ep(0, 0, 'right'), end: ep(4000, 4000, 'up') }));
    expect(res.status).toBe('routed');
    expect(res.points).toEqual([
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 4000 },
    ]);
  });

  it('Z-Form', () => {
    const res = expectValid(req({ start: ep(0, 0, 'right'), end: ep(4000, 2000, 'left') }));
    expect(res.status).toBe('routed');
    expect(res.bends).toBe(2);
    expect(res.length).toBe(6000);
    const mid = res.points[1];
    expect(mid?.y).toBe(0);
    expect((mid?.x ?? 0) % G).toBe(0);
  });

  it('U-Form: Abgang entgegen dem Ziel', () => {
    const res = expectValid(req({ start: ep(0, 0, 'left'), end: ep(4000, 0) }));
    expect(res.status).toBe('routed');
    expect(dirOf(res.points[0] ?? { x: 0, y: 0 }, res.points[1] ?? { x: 0, y: 0 })).toBe('left');
    expect(res.bends).toBeGreaterThanOrEqual(2);
    // beide Anschlüsse nach oben → U über die Oberseite
    const u = expectValid(req({ start: ep(0, 0, 'up'), end: ep(4000, 0, 'up') }));
    expect(u.points).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: -400 },
      { x: 4000, y: -400 },
      { x: 4000, y: 0 },
    ]);
  });

  it('Hindernis dazwischen → Umweg', () => {
    const obstacle: Box = { minX: 3000, minY: -1000, maxX: 5000, maxY: 1000 };
    const res = expectValid(
      req({ start: ep(0, 0, 'right'), end: ep(8000, 0, 'left'), obstacles: [obstacle] }),
    );
    expect(res.status).toBe('routed');
    expect(res.length).toBeGreaterThan(8000);
    expect(res.bends).toBe(4);
  });

  it('Ziel umschlossen → fallback (L-/Z-Form, Richtungen eingehalten)', () => {
    // Rahmen um (8000, 0): Innenmaß 6400..9600 × -1600..1600, Wandstärke 400
    const walls: Box[] = [
      { minX: 6000, minY: -2000, maxX: 10_000, maxY: -1600 },
      { minX: 6000, minY: 1600, maxX: 10_000, maxY: 2000 },
      { minX: 6000, minY: -2000, maxX: 6400, maxY: 2000 },
      { minX: 9600, minY: -2000, maxX: 10_000, maxY: 2000 },
    ];
    const request = req({ start: ep(0, 400, 'right'), end: ep(8000, 0, 'left'), obstacles: walls });
    const res = expectValid(request);
    expect(res.status).toBe('fallback');
  });

  it('Budget überschritten → fallback', () => {
    const res = expectValid(
      req({
        start: ep(0, 0, 'right'),
        end: ep(20_000, 12_000, 'left'),
        options: { maxSearchNodes: 5 },
      }),
    );
    expect(res.status).toBe('fallback');
  });

  it('Endpunkt neben dem Raster → Stummel bis zur nächsten Rasterlinie', () => {
    const res = expectValid(req({ start: ep(0, 150, 'right'), end: ep(4000, 4000, 'up') }));
    expect(res.status).toBe('routed');
    expect(res.points[1]).toEqual({ x: 400, y: 150 });
    // Ziel neben dem Raster in x: letzter Knick liegt auf der Rasterzeile vor dem Ziel
    const end = expectValid(req({ start: ep(0, 0, 'right'), end: ep(4130, 4000, 'up') }));
    expect(end.status).toBe('routed');
    const beforeLast = end.points[end.points.length - 2];
    expect(beforeLast?.x).toBe(4130);
    expect((beforeLast?.y ?? 1) % G).toBe(0);
  });

  it('Kreuzen erlaubt, kollineares Überdecken nicht', () => {
    // senkrechte Leitung zwischen Start und Ziel: wird gekreuzt
    const cross = expectValid(
      req({
        start: ep(0, 0, 'right'),
        end: ep(8000, 0, 'left'),
        existingSegments: [{ a: { x: 4000, y: -4000 }, b: { x: 4000, y: 4000 } }],
      }),
    );
    expect(cross.status).toBe('direct');
    // waagerechte Leitung auf der Achse: Umweg statt Überdeckung
    const overlap = expectValid(
      req({
        start: ep(0, 0, 'right'),
        end: ep(8000, 0, 'left'),
        existingSegments: [{ a: { x: 2000, y: 0 }, b: { x: 6000, y: 0 } }],
      }),
    );
    expect(overlap.status).toBe('routed');
    expect(overlap.bends).toBeGreaterThan(0);
  });

  it('Kreuzungsstrafe wirkt: Standard kreuzt (L), hohe Strafe weicht aus', () => {
    const base = {
      start: ep(0, 0, 'right'),
      end: ep(4000, 4000, null),
      existingSegments: [{ a: { x: 2000, y: -800 }, b: { x: 2000, y: 800 } }],
    };
    // Standard: L (1 Knick + 1 Kreuzung = 6 Raster) ist billiger als 2 Knicke (8 Raster)
    const cheap = expectValid(req(base));
    expect(cheap.bends).toBe(1);
    const res = expectValid(req({ ...base, options: { crossingPenalty: 10 } }));
    expect(res.bends).toBe(2);
    for (let i = 1; i < res.points.length; i++) {
      const a = res.points[i - 1];
      const b = res.points[i];
      if (a === undefined || b === undefined) continue;
      const crossesAt0 =
        a.y === 0 && b.y === 0 && Math.min(a.x, b.x) <= 2000 && Math.max(a.x, b.x) >= 2000;
      expect(crossesAt0).toBe(false);
    }
  });

  it('Start = Ziel → direct, Länge 0', () => {
    const res = routeOrthogonal(req({ start: ep(400, 400), end: ep(400, 400) }));
    expect(res.status).toBe('direct');
    expect(res.length).toBe(0);
  });

  it('Standardwerte des Contracts', () => {
    expect(RoutingDefaults.bendPenalty).toBe(4);
    expect(RoutingDefaults.maxSearchNodes).toBe(20_000);
  });
});

describe('routeOrthogonal – Property-Test', () => {
  it('2 000 zufällige Anfragen erfüllen alle Invarianten und sind deterministisch', () => {
    const rng = createRng(20_261_220);
    const counts: Record<RouteStatus, number> = { routed: 0, fallback: 0, direct: 0 };
    const failures: string[] = [];
    for (let n = 0; n < 2000; n++) {
      const grid = rng.bool(0.8) ? 400 : 500;
      const width = 16_000;
      const height = 12_000;
      const scene = randomScene(rng, grid, width, height, rng.int(0, 25), rng.int(0, 40));
      const clearance = RoutingDefaults.clearance;
      const request: RouteRequest = {
        start: randomEndpoint(rng, grid, width, height, scene.obstacles, clearance),
        end: randomEndpoint(rng, grid, width, height, scene.obstacles, clearance),
        grid,
        obstacles: scene.obstacles,
        existingSegments: scene.segments,
      };
      const res = routeOrthogonal(request);
      if (
        request.start.point.x === request.end.point.x &&
        request.start.point.y === request.end.point.y
      ) {
        continue;
      }
      counts[res.status]++;
      const v = routeViolations(request, res);
      if (v.length > 0)
        failures.push(
          `#${n} ${res.status}: ${v.join(', ')} ${JSON.stringify(request.start)} ${JSON.stringify(request.end)} ${JSON.stringify(res.points)}`,
        );
      expect(routeOrthogonal(request)).toEqual(res);
    }
    expect(failures.slice(0, 5)).toEqual([]);
    expect(counts.routed + counts.direct).toBeGreaterThan(1600);
  });
});
