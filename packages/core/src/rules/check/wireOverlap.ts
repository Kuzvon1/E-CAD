import type { EntityId } from '../../contracts/document';
import type { Point } from '../../contracts/geometry';
import { type CheckContext, type Finding, objectTarget } from './context';

interface Segment {
  readonly wireId: EntityId;
  /** Parameter entlang der Geraden (Anfang < Ende). */
  readonly t0: number;
  readonly t1: number;
  readonly p0: Point;
  readonly p1: Point;
}

const gcd = (a: number, b: number): number => {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) [x, y] = [y, x % y];
  return x;
};

/**
 * `wire.overlap`: Zwei verschiedene Leitungen überdecken sich auf einem Stück positiver Länge
 * kollinear (auch schräg). Die Zeichnung lässt dann nicht erkennen, welche Leitung wohin führt.
 * Eine Meldung je Leitungspaar (erste Überdeckung, Ziel: Mitte des überdeckten Stücks).
 *
 * Verfahren: Segmente je Gerade gruppieren (gekürzter Richtungsvektor + Abstandsterm, ganzzahlig),
 * je Gruppe nach Anfang sortieren und mit einer Liste offener Segmente durchlaufen.
 */
export function checkWireOverlap(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const page of ctx.checkedPages) {
    const lines = new Map<string, Segment[]>();
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'wire') continue;
      const pts = ctx.wirePoints(o);
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        if (a === undefined || b === undefined) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        if (dx === 0 && dy === 0) continue;
        const g = gcd(dx, dy);
        dx /= g;
        dy /= g;
        if (dx < 0 || (dx === 0 && dy < 0)) {
          dx = -dx;
          dy = -dy;
        }
        const key = `${dx},${dy},${dy * a.x - dx * a.y}`;
        const ta = dx * a.x + dy * a.y;
        const tb = dx * b.x + dy * b.y;
        const seg: Segment =
          ta < tb
            ? { wireId: o.id, t0: ta, t1: tb, p0: a, p1: b }
            : { wireId: o.id, t0: tb, t1: ta, p0: b, p1: a };
        const list = lines.get(key);
        if (list === undefined) lines.set(key, [seg]);
        else list.push(seg);
      }
    }
    const pairs = new Map<string, { a: EntityId; b: EntityId; point: Point }>();
    for (const segs of lines.values()) {
      if (segs.length < 2) continue;
      segs.sort((s, u) => s.t0 - u.t0 || s.t1 - u.t1);
      let active: Segment[] = [];
      for (const s of segs) {
        active = active.filter((x) => x.t1 > s.t0);
        for (const x of active) {
          if (x.wireId === s.wireId) continue;
          const [a, b] = x.wireId < s.wireId ? [x.wireId, s.wireId] : [s.wireId, x.wireId];
          const pairKey = `${a}|${b}`;
          if (pairs.has(pairKey)) continue;
          const end = x.t1 < s.t1 ? x.p1 : s.p1;
          pairs.set(pairKey, {
            a,
            b,
            point: { x: Math.round((s.p0.x + end.x) / 2), y: Math.round((s.p0.y + end.y) / 2) },
          });
        }
        active.push(s);
      }
    }
    for (const { a, b, point } of pairs.values()) {
      const wa = ctx.state.pageObjects.get(a);
      const wb = ctx.state.pageObjects.get(b);
      if (wa === undefined || wb === undefined) continue;
      const na = ctx.connectivity.netOfObject(a)?.name ?? '';
      const nb = ctx.connectivity.netOfObject(b)?.name ?? '';
      out.push({
        params: { net: na, otherNet: nb, sameNet: na === nb },
        targets: [objectTarget(wa, { point }), objectTarget(wb, { point })],
        pageIds: [page.id],
      });
    }
  }
  return out;
}
