import type { PageObject } from '../contracts/document';
import type { SymbolInstanceLayout } from '../contracts/editing';
import { Units } from '../contracts/geometry';
import type { Vec2 } from '../contracts/geometry';
import type { SnapKind } from '../contracts/query';
import {
  arcEndPoint,
  arcMidPoint,
  arcStartPoint,
  angleInSweep,
  pointOnCircle,
} from '../geometry/arc';

export interface SnapCandidate {
  readonly kind: Exclude<SnapKind, 'grid'>;
  readonly point: Vec2;
}

const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Fangpunkte eines Objekts (Gleitkomma; Rundung beim Ergebnis). */
export function snapCandidates(
  o: PageObject,
  symbolLayout?: SymbolInstanceLayout | null,
): SnapCandidate[] {
  const out: SnapCandidate[] = [];
  const add = (kind: SnapCandidate['kind'], point: Vec2): void => {
    out.push({ kind, point });
  };
  switch (o.kind) {
    case 'line':
    case 'dimension':
      add('endpoint', o.start);
      add('endpoint', o.end);
      if (o.kind === 'line') add('midpoint', mid(o.start, o.end));
      break;
    case 'polyline': {
      const n = o.points.length;
      for (const p of o.points) add('endpoint', p);
      const segs = o.closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const a = o.points[i];
        const b = o.points[(i + 1) % n];
        if (a !== undefined && b !== undefined) add('midpoint', mid(a, b));
      }
      break;
    }
    case 'rectangle': {
      const { x, y } = o.origin;
      const c = [
        { x, y },
        { x: x + o.width, y },
        { x: x + o.width, y: y + o.height },
        { x, y: y + o.height },
      ];
      for (const p of c) add('endpoint', p);
      for (let i = 0; i < 4; i++) {
        const a = c[i];
        const b = c[(i + 1) % 4];
        if (a !== undefined && b !== undefined) add('midpoint', mid(a, b));
      }
      add('center', { x: x + o.width / 2, y: y + o.height / 2 });
      break;
    }
    case 'circle':
      add('center', o.center);
      for (let q = 0; q < 4; q++) {
        add('quadrant', pointOnCircle(o.center, o.radius, (q * Units.fullCircle) / 4));
      }
      break;
    case 'arc':
      add('endpoint', arcStartPoint(o.center, o.radius, o.startAngle));
      add('endpoint', arcEndPoint(o.center, o.radius, o.startAngle, o.sweepAngle));
      add('midpoint', arcMidPoint(o.center, o.radius, o.startAngle, o.sweepAngle));
      add('center', o.center);
      for (let q = 0; q < 4; q++) {
        const a = (q * Units.fullCircle) / 4;
        if (angleInSweep(a, o.startAngle, o.sweepAngle)) {
          add('quadrant', pointOnCircle(o.center, o.radius, a));
        }
      }
      break;
    case 'text':
      add('endpoint', o.position);
      break;
    case 'symbol':
      for (const c of symbolLayout?.connections ?? []) add('connection', c.position);
      break;
  }
  return out;
}
