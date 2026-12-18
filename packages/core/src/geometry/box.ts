import type { Box, Point, Vec2 } from '../contracts/geometry';

/** Kleinster Hüllkörper über mehrere Punkte; `null` bei leerer Liste. */
export function boxFromPoints(points: readonly Vec2[]): Box | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return minX > maxX ? null : { minX, minY, maxX, maxY };
}

export function boxUnion(a: Box, b: Box): Box {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

/** Vereinigung beliebig vieler Hüllkörper; `null` bei leerer Liste. */
export function boxUnionAll(boxes: readonly Box[]): Box | null {
  let result: Box | null = null;
  for (const b of boxes) result = result === null ? b : boxUnion(result, b);
  return result;
}

/** Schnitt inklusive Berühren. */
export function boxIntersects(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

/** `outer` enthält `inner` vollständig (Rand inklusive). */
export function boxContains(outer: Box, inner: Box): boolean {
  return (
    outer.minX <= inner.minX &&
    outer.minY <= inner.minY &&
    outer.maxX >= inner.maxX &&
    outer.maxY >= inner.maxY
  );
}

export function boxContainsPoint(box: Box, p: Vec2): boolean {
  return p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY;
}

/** Vergrößert (d > 0) oder verkleinert (d < 0) allseitig um `d`. */
export function boxExpand(box: Box, d: number): Box {
  return { minX: box.minX - d, minY: box.minY - d, maxX: box.maxX + d, maxY: box.maxY + d };
}

export function boxWidth(box: Box): number {
  return box.maxX - box.minX;
}

export function boxHeight(box: Box): number {
  return box.maxY - box.minY;
}

export function boxCenter(box: Box): Vec2 {
  return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
}

/** Ecken im Uhrzeigersinn ab links oben (y nach unten). */
export function boxCorners(box: Box): [Point, Point, Point, Point] {
  return [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ];
}
