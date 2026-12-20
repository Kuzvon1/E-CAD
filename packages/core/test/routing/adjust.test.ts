import { describe, expect, it } from 'vitest';
import type { Point, WireDirection } from '../../src/index';
import { adjustRoute, simplifyRoute } from '../../src/index';
import { createRng } from '../../src/test-support/index';
import { Directions, dirOf, ep, opposite } from './routingHelpers';

function violations(
  pts: readonly Point[],
  start: Point,
  sDir: WireDirection | null,
  end: Point,
  eDir: WireDirection | null,
): string[] {
  const out: string[] = [];
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first === undefined || last === undefined || pts.length < 2) return ['zu kurz'];
  if (first.x !== start.x || first.y !== start.y) out.push('Start');
  if (last.x !== end.x || last.y !== end.y) out.push('Ende');
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a && b && dirOf(a, b) === null) out.push(`Segment ${i} nicht orthogonal`);
  }
  for (let i = 2; i < pts.length; i++) {
    const a = pts[i - 2];
    const b = pts[i - 1];
    const c = pts[i];
    if (a && b && c && (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) === 0) {
      out.push(`kollinear ${i - 1}`);
    }
  }
  const second = pts[1];
  const beforeLast = pts[pts.length - 2];
  if (sDir !== null && second && dirOf(first, second) !== sDir) out.push('Richtung Start');
  if (eDir !== null && beforeLast && dirOf(beforeLast, last) !== opposite(eDir))
    out.push('Richtung Ende');
  return out;
}

function containsInOrder(haystack: readonly Point[], needle: readonly Point[]): boolean {
  if (needle.length === 0) return true;
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    if (needle.every((p, k) => haystack[i + k]?.x === p.x && haystack[i + k]?.y === p.y))
      return true;
  }
  return false;
}

describe('simplifyRoute', () => {
  it('entfernt doppelte und kollineare Punkte, Enden bleiben', () => {
    expect(
      simplifyRoute([
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 800, y: 0 },
        { x: 800, y: 400 },
        { x: 800, y: 400 },
      ]),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 800, y: 0 },
      { x: 800, y: 400 },
    ]);
  });

  it('Rückläufer auf derselben Geraden und schräge Kollinearität', () => {
    expect(
      simplifyRoute([
        { x: 0, y: 0 },
        { x: 800, y: 0 },
        { x: 400, y: 0 },
      ]),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 400, y: 0 },
    ]);
    expect(
      simplifyRoute([
        { x: 0, y: 0 },
        { x: 100, y: 100 },
        { x: 300, y: 300 },
      ]),
    ).toHaveLength(2);
  });

  it('entarteter Linienzug bleibt zwei Punkte lang; rein (Eingabe unverändert)', () => {
    const input = [
      { x: 5, y: 5 },
      { x: 5, y: 5 },
    ];
    expect(simplifyRoute(input)).toEqual(input);
    expect(input).toHaveLength(2);
  });
});

describe('adjustRoute', () => {
  const zigzag: Point[] = [
    { x: 0, y: 0 },
    { x: 2000, y: 0 },
    { x: 2000, y: 2000 },
    { x: 4000, y: 2000 },
    { x: 4000, y: 4000 },
    { x: 6000, y: 4000 },
  ];

  it('unverschobene Enden → Linienzug unverändert', () => {
    expect(adjustRoute(zigzag, ep(0, 0, 'right'), ep(6000, 4000, 'left'))).toEqual(zigzag);
  });

  it('Start senkrecht verschoben → ein zusätzlicher Knick, Knickpunkte bleiben', () => {
    const res = adjustRoute(zigzag, ep(0, 800, 'right'), ep(6000, 4000, 'left'));
    expect(violations(res, { x: 0, y: 800 }, 'right', { x: 6000, y: 4000 }, 'left')).toEqual([]);
    expect(containsInOrder(res, zigzag.slice(1, -1))).toBe(true);
  });

  it('Start entlang des Segments verschoben → nur Verkürzung', () => {
    const res = adjustRoute(zigzag, ep(800, 0, 'right'), ep(6000, 4000, 'left'));
    expect(res).toEqual([{ x: 800, y: 0 }, ...zigzag.slice(1)]);
  });

  it('Abgang zeigt vom Knickpunkt weg → U-Form, Richtung eingehalten', () => {
    const res = adjustRoute(zigzag, ep(3000, 0, 'right'), ep(6000, 4000, 'left'));
    expect(violations(res, { x: 3000, y: 0 }, 'right', { x: 6000, y: 4000 }, 'left')).toEqual([]);
    expect(containsInOrder(res, zigzag.slice(2, -1))).toBe(true);
  });

  it('ohne Knickpunkte → L-/Z-Verbindung', () => {
    const res = adjustRoute(
      [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
      ],
      ep(0, 0, 'right'),
      ep(4000, 1200, 'left'),
    );
    expect(violations(res, { x: 0, y: 0 }, 'right', { x: 4000, y: 1200 }, 'left')).toEqual([]);
    expect(res).toHaveLength(4);
  });

  it('ein Knickpunkt, beide Enden verschoben', () => {
    const res = adjustRoute(
      [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
        { x: 4000, y: 4000 },
      ],
      ep(0, 400, 'right'),
      ep(4400, 4000, 'up'),
    );
    expect(violations(res, { x: 0, y: 400 }, 'right', { x: 4400, y: 4000 }, 'up')).toEqual([]);
  });

  it('Property: 1 000 zufällige Verschiebungen → orthogonal, Richtungen, mittlere Knickpunkte unverändert', () => {
    const rng = createRng(4711);
    const failures: string[] = [];
    let threeBendEnds = 0;
    for (let n = 0; n < 1000; n++) {
      const grid = 400;
      // Linienzug mit abwechselnd waagerechten/senkrechten Segmenten
      const count = rng.int(3, 7);
      let horizontal = rng.bool();
      let p: Point = { x: rng.int(-10, 10) * grid, y: rng.int(-10, 10) * grid };
      const pts: Point[] = [p];
      for (let i = 0; i <= count; i++) {
        const step = rng.int(1, 8) * grid * (rng.bool() ? 1 : -1);
        p = horizontal ? { x: p.x + step, y: p.y } : { x: p.x, y: p.y + step };
        pts.push(p);
        horizontal = !horizontal;
      }
      const original = pts.slice();
      const s0 = original[0];
      const s1 = original[1];
      const e0 = original[original.length - 1];
      const e1 = original[original.length - 2];
      if (!s0 || !s1 || !e0 || !e1) continue;
      const moveStart = rng.bool(0.7);
      const moveEnd = !moveStart || rng.bool(0.3);
      const offset = (): number => (rng.bool(0.2) ? rng.int(-30, 30) * 50 : rng.int(-6, 6) * grid);
      const ns = moveStart ? { x: s0.x + offset(), y: s0.y + offset() } : s0;
      const ne = moveEnd ? { x: e0.x + offset(), y: e0.y + offset() } : e0;
      const sDir = rng.bool(0.2) ? null : rng.bool(0.7) ? dirOf(s0, s1) : rng.pick(Directions);
      const eDir = rng.bool(0.2) ? null : rng.bool(0.7) ? dirOf(e0, e1) : rng.pick(Directions);
      const res = adjustRoute(original, ep(ns.x, ns.y, sDir), ep(ne.x, ne.y, eDir));
      if (ns.x === ne.x && ns.y === ne.y) continue;
      const v = violations(res, ns, sDir, ne, eDir);
      const middle = original.slice(2, -2);
      if (!containsInOrder(res, middle)) v.push('mittlere Knickpunkte verändert');
      // je Ende höchstens 2 zusätzliche Knicke, U-Form (3) nur ausnahmsweise
      const extra = res.length - original.length;
      if (extra > 6) v.push(`zu viele Knicke (+${extra})`);
      if (extra > 4) threeBendEnds++;
      if (v.length > 0)
        failures.push(
          `#${n}: ${v.join(', ')} ${JSON.stringify({ original, ns, ne, sDir, eDir, res })}`,
        );
      expect(adjustRoute(original, ep(ns.x, ns.y, sDir), ep(ne.x, ne.y, eDir))).toEqual(res);
    }
    expect(failures.slice(0, 3)).toEqual([]);
    expect(threeBendEnds).toBeLessThan(50);
  });
});
