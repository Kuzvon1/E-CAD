import { describe, expect, it } from 'vitest';
import {
  angleInSweep,
  arcBox,
  arcEndPoint,
  arcMidPoint,
  arcStartPoint,
  boxContains,
  boxContainsPoint,
  boxExpand,
  boxFromPoints,
  boxIntersects,
  boxUnion,
  boxUnionAll,
  distancePointToArc,
  distancePointToCircle,
  distancePointToPolyline,
  distancePointToSegment,
  normalizeAngle,
  roundCoord,
  rotateVector,
  unitVector,
} from '../src/index';

describe('Winkel und Rundung', () => {
  it('normalizeAngle bildet auf [0, 360000) ab', () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(360_000)).toBe(0);
    expect(normalizeAngle(-90_000)).toBe(270_000);
    expect(normalizeAngle(725_000)).toBe(5000);
    expect(normalizeAngle(-1e-13)).toBe(0);
  });

  it('roundCoord rundet Math.round-konform und liefert nie -0', () => {
    expect(roundCoord(1.5)).toBe(2);
    expect(roundCoord(-1.4)).toBe(-1);
    expect(Object.is(roundCoord(-0.4), 0)).toBe(true);
  });

  it('unitVector ist bei Vielfachen von 90° exakt', () => {
    expect(unitVector(0)).toEqual({ x: 1, y: 0 });
    expect(unitVector(90_000)).toEqual({ x: 0, y: 1 });
    expect(unitVector(180_000)).toEqual({ x: -1, y: 0 });
    expect(unitVector(270_000)).toEqual({ x: 0, y: -1 });
    expect(unitVector(45_000).x).toBeCloseTo(Math.SQRT1_2, 12);
  });

  it('rotateVector dreht auf dem Bildschirm im Uhrzeigersinn (y nach unten)', () => {
    expect(rotateVector(1, 0, 90_000)).toEqual({ x: 0, y: 1 });
    expect(rotateVector(0, 1, 90_000)).toEqual({ x: -1, y: 0 });
  });
});

describe('Hüllkörper-Operationen', () => {
  const a = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
  it('union, intersects, contains, expand', () => {
    const b = { minX: 5, minY: 5, maxX: 20, maxY: 8 };
    expect(boxUnion(a, b)).toEqual({ minX: 0, minY: 0, maxX: 20, maxY: 10 });
    expect(boxIntersects(a, b)).toBe(true);
    expect(boxIntersects(a, { minX: 10, minY: 10, maxX: 11, maxY: 11 })).toBe(true); // Berühren
    expect(boxIntersects(a, { minX: 10.1, minY: 0, maxX: 11, maxY: 1 })).toBe(false);
    expect(boxContains(a, { minX: 1, minY: 1, maxX: 9, maxY: 10 })).toBe(true);
    expect(boxContains(a, b)).toBe(false);
    expect(boxExpand(a, 2)).toEqual({ minX: -2, minY: -2, maxX: 12, maxY: 12 });
    expect(boxContainsPoint(a, { x: 10, y: 0 })).toBe(true);
    expect(boxContainsPoint(a, { x: 10.5, y: 0 })).toBe(false);
  });

  it('boxFromPoints / boxUnionAll behandeln leere Eingaben', () => {
    expect(boxFromPoints([])).toBeNull();
    expect(boxUnionAll([])).toBeNull();
    expect(
      boxFromPoints([
        { x: 3, y: -1 },
        { x: -2, y: 4 },
      ]),
    ).toEqual({ minX: -2, minY: -1, maxX: 3, maxY: 4 });
  });
});

describe('Abstände', () => {
  it('Punkt–Strecke', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 10, y: 0 };
    expect(distancePointToSegment({ x: 5, y: 3 }, a, b)).toBe(3);
    expect(distancePointToSegment({ x: -4, y: 3 }, a, b)).toBe(5);
    expect(distancePointToSegment({ x: 13, y: 4 }, a, b)).toBe(5);
    expect(distancePointToSegment({ x: 3, y: 4 }, a, a)).toBe(5);
  });

  it('Punkt–Polylinie offen und geschlossen', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    expect(distancePointToPolyline({ x: 5, y: 5 }, pts, false)).toBeCloseTo(5, 9);
    expect(distancePointToPolyline({ x: 0, y: 5 }, pts, false)).toBeCloseTo(5, 9);
    // geschlossen kommt die Diagonale (10,10)→(0,0) hinzu
    expect(distancePointToPolyline({ x: 0, y: 5 }, pts, true)).toBeCloseTo(5 * Math.SQRT1_2, 9);
    expect(distancePointToPolyline({ x: 5, y: 5 }, [], false)).toBe(Infinity);
  });

  it('Punkt–Kreis ist der Abstand zur Linie (innen wie außen)', () => {
    const c = { x: 0, y: 0 };
    expect(distancePointToCircle({ x: 13, y: 0 }, c, 10)).toBe(3);
    expect(distancePointToCircle({ x: 0, y: 4 }, c, 10)).toBe(6);
  });

  it('Punkt–Bogen: im Winkelbereich Radiusabstand, sonst Endpunkte', () => {
    const c = { x: 0, y: 0 };
    // Viertelkreis von 0° bis 90° (rechts unten auf dem Bildschirm)
    expect(distancePointToArc({ x: 13, y: 0.0001 }, c, 10, 0, 90_000)).toBeCloseTo(3, 3);
    // Punkt links: nächster Bogenpunkt ist der Endpunkt bei 90° (0,10)
    expect(distancePointToArc({ x: -5, y: 10 }, c, 10, 0, 90_000)).toBeCloseTo(5, 9);
    // Negativer Überstreichwinkel: von 0° bis -90° (nach oben)
    expect(distancePointToArc({ x: 0, y: -13 }, c, 10, 0, -90_000)).toBeCloseTo(3, 9);
    expect(distancePointToArc({ x: 0, y: 13 }, c, 10, 0, -90_000)).toBeCloseTo(
      Math.hypot(10, 13),
      9,
    );
    expect(distancePointToArc(c, c, 10, 0, 90_000)).toBe(10);
  });
});

describe('Bögen', () => {
  const c = { x: 100, y: 200 };
  it('Anfangs-, End- und Mittelpunkt (0° = +x, positiv = +y)', () => {
    expect(arcStartPoint(c, 50, 0)).toEqual({ x: 150, y: 200 });
    expect(arcEndPoint(c, 50, 0, 90_000)).toEqual({ x: 100, y: 250 });
    expect(arcEndPoint(c, 50, 0, -90_000)).toEqual({ x: 100, y: 150 });
    const m = arcMidPoint(c, 50, 0, 180_000);
    expect(m).toEqual({ x: 100, y: 250 });
  });

  it('angleInSweep behandelt Umlauf und negative Winkel', () => {
    expect(angleInSweep(0, 315_000, 90_000)).toBe(true);
    expect(angleInSweep(45_000, 315_000, 90_000)).toBe(true);
    expect(angleInSweep(46_000, 315_000, 90_000)).toBe(false);
    expect(angleInSweep(350_000, 10_000, -30_000)).toBe(true);
    expect(angleInSweep(340_000, 10_000, -30_000)).toBe(true);
    expect(angleInSweep(339_000, 10_000, -30_000)).toBe(false);
  });

  it('arcBox nimmt Quadrantenpunkte im Bereich mit', () => {
    const o = { x: 0, y: 0 };
    const b = arcBox(o, 1000, 315_000, 90_000);
    expect(b.maxX).toBe(1000);
    expect(b.minX).toBeCloseTo(1000 * Math.SQRT1_2, 9);
    expect(b.minY).toBeCloseTo(-1000 * Math.SQRT1_2, 9);
    expect(b.maxY).toBeCloseTo(1000 * Math.SQRT1_2, 9);
    expect(arcBox(o, 1000, 0, 270_000)).toEqual({
      minX: -1000,
      minY: -1000,
      maxX: 1000,
      maxY: 1000,
    });
    const neg = arcBox(o, 1000, 90_000, -120_000);
    expect(neg.minX).toBe(0);
    expect(neg.maxX).toBe(1000);
    expect(neg.maxY).toBe(1000);
    expect(neg.minY).toBeCloseTo(-500, 9);
  });
});
