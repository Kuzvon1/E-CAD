import type { Point } from '../contracts/geometry';
import type { SimplifyRoute } from '../contracts/routing';

/**
 * Entfernt aufeinanderfolgende gleiche Punkte und kollineare Zwischenpunkte (auch Rückläufer, die auf
 * derselben Geraden liegen). Start- und Endpunkt bleiben immer erhalten; ein Linienzug mit ≥ 2
 * Punkten bleibt ≥ 2 Punkte lang (bei Start = Ende entartet: `[start, end]`). Gilt auch für schräge
 * Segmente (Kreuzprodukt).
 */
export const simplifyRoute: SimplifyRoute = (points) => {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last?.x === p.x && last.y === p.y) continue;
    while (out.length >= 2) {
      const a = out[out.length - 2];
      const b = out[out.length - 1];
      if (a === undefined || b === undefined) break;
      const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      if (cross !== 0) break;
      out.pop();
    }
    out.push({ x: p.x, y: p.y });
  }
  if (out.length === 1 && points.length >= 2) {
    const only = out[0];
    if (only !== undefined) out.push({ x: only.x, y: only.y });
  }
  return out;
};
