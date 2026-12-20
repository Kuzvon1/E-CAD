import { describe, expect, it } from 'vitest';
import { nextDirection } from './connectorTool';
import { hitGrip, hitSegment, moveVertex, segmentOffset, shiftSegment } from './wireEdit';
import { addSweepHit, pairInputs, sameTarget, type WireTargetHit } from './wireTool';
import { seedOfTarget } from './wiringOverlay';

const pts = [
  { x: 0, y: 0 },
  { x: 1000, y: 0 },
  { x: 1000, y: 1000 },
  { x: 2000, y: 1000 },
];

describe('wireEdit', () => {
  it('Griffe: Knickpunkte vor Enden, sonst null', () => {
    expect(hitGrip(pts, { x: 1010, y: 5 }, 50)).toEqual({ type: 'vertex', index: 1 });
    expect(hitGrip(pts, { x: 0, y: 20 }, 50)).toEqual({ type: 'end', end: 'from' });
    expect(hitGrip(pts, { x: 2000, y: 1000 }, 50)).toEqual({ type: 'end', end: 'to' });
    expect(hitGrip(pts, { x: 500, y: 500 }, 50)).toBeNull();
  });

  it('Segment unter dem Punkt (waagerecht und senkrecht)', () => {
    expect(hitSegment(pts, { x: 500, y: 30 }, 50)).toBe(0);
    expect(hitSegment(pts, { x: 1020, y: 500 }, 50)).toBe(1);
    expect(hitSegment(pts, { x: 500, y: 500 }, 50)).toBeNull();
  });

  it('Knickpunkt verschieben hält die Segmente orthogonal, Enden bleiben', () => {
    const moved = moveVertex(pts, 1, { x: 1400, y: 200 });
    expect(moved[0]).toEqual({ x: 0, y: 0 });
    expect(moved[1]).toEqual({ x: 1400, y: 200 });
    expect(moved[2]).toEqual({ x: 1400, y: 1000 });
    expect(moved[3]).toEqual({ x: 2000, y: 1000 });
  });

  it('Segmentversatz rasterweise; Vorschau ergänzt Stummel an Enden', () => {
    expect(segmentOffset(pts, 1, { x: 1000, y: 500 }, { x: 1390, y: 500 }, 400)).toBe(400);
    expect(segmentOffset(pts, 0, { x: 500, y: 0 }, { x: 500, y: -150 }, 400)).toBe(0);
    expect(shiftSegment(pts, 1, 400)).toEqual([
      { x: 0, y: 0 },
      { x: 1400, y: 0 },
      { x: 1400, y: 1000 },
      { x: 2000, y: 1000 },
    ]);
    expect(shiftSegment(pts, 0, 200).slice(0, 3)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 200 },
      { x: 1000, y: 200 },
    ]);
  });
});

describe('wireTool / Verbinder / Netz-Hilfen', () => {
  const hit = (objectId: string, connectionId = 'c1'): WireTargetHit => ({
    target: { type: 'connection', objectId, connectionId },
    point: { x: 0, y: 0 },
    direction: 'down',
    kind: 'connection',
  });
  const free: WireTargetHit = {
    target: { type: 'free', point: { x: 5, y: 5 } },
    point: { x: 5, y: 5 },
    direction: null,
    kind: null,
  };

  it('Überstreichen sammelt nur Anker ohne Doppelte; Paaren verlangt gleiche Anzahl', () => {
    let hits = addSweepHit([], hit('a'));
    hits = addSweepHit(hits, hit('a'));
    hits = addSweepHit(hits, free);
    hits = addSweepHit(hits, hit('b'));
    expect(hits).toHaveLength(2);
    expect(pairInputs('p', hits, [hit('c')])).toBeNull();
    expect(pairInputs('p', hits, [hit('c'), hit('d')])).toHaveLength(2);
    expect(sameTarget(hit('a').target, hit('a', 'c2').target)).toBe(false);
  });

  it('Richtung dreht reihum; Netz-Ausgangspunkt aus Ziel', () => {
    expect(nextDirection('down')).toBe('left');
    expect(nextDirection(nextDirection(nextDirection(nextDirection('down'))))).toBe('down');
    expect(seedOfTarget(free.target)).toBeNull();
    expect(seedOfTarget(hit('a').target)).toEqual({ objectId: 'a', connectionId: 'c1' });
    expect(seedOfTarget({ type: 'onWire', wireId: 'w', point: { x: 0, y: 0 } })).toEqual({
      objectId: 'w',
    });
  });
});
