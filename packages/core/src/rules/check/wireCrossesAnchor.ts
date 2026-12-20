import type { PageObject } from '../../contracts/document';
import type { Point } from '../../contracts/geometry';
import type { WireEnd } from '../../contracts/wiring';
import { type CheckContext, type Finding, objectTarget } from './context';

interface Anchor {
  /** `c:<Objekt>:<Anschluss>`, `j:<Knoten>`, `k:<Verbinder>` – vergleichbar mit den Leitungsankern. */
  readonly key: string;
  readonly object: PageObject;
  readonly connectionId?: string;
  readonly position: Point;
}

const endKey = (end: WireEnd): string | null => {
  switch (end.type) {
    case 'connection':
      return `c:${end.objectId}:${end.connectionId}`;
    case 'junction':
      return `j:${end.objectId}`;
    case 'connector':
      return `k:${end.objectId}`;
    case 'free':
      return null;
  }
};

function pushIndexed(map: Map<number, Anchor[]>, k: number, a: Anchor): void {
  const list = map.get(k);
  if (list === undefined) map.set(k, [a]);
  else list.push(a);
}

/**
 * `wire.crossesAnchor`: Eine Leitung läuft über einen Anschlusspunkt, Knoten oder Verbinder (oder
 * endet dort), ohne an genau diesem Anker verankert zu sein. In der Zeichnung sieht das verbunden
 * aus, elektrisch ist es das nicht (Verbindungen entstehen nur über Anker, ADR 0018). Eine Meldung
 * je (Leitung, Anker); Ziele: Leitung an der Stelle, dann der Anker.
 */
export function checkWireCrossesAnchor(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const page of ctx.checkedPages) {
    const anchors: Anchor[] = [];
    const wires: PageObject[] = [];
    for (const o of ctx.objectsOnPage(page.id)) {
      switch (o.kind) {
        case 'symbol': {
          const def = ctx.state.projectSymbols.get(o.symbolId)?.definition;
          for (const c of def?.connections ?? []) {
            const p = ctx.pinPosition(o, c.id);
            if (p !== undefined)
              anchors.push({
                key: `c:${o.id}:${c.id}`,
                object: o,
                connectionId: c.id,
                position: p,
              });
          }
          break;
        }
        case 'junction':
          anchors.push({ key: `j:${o.id}`, object: o, position: o.position });
          break;
        case 'potentialConnector':
        case 'continuation':
          anchors.push({ key: `k:${o.id}`, object: o, position: o.position });
          break;
        case 'wire':
          wires.push(o);
          break;
        default:
          break;
      }
    }
    if (anchors.length === 0 || wires.length === 0) continue;
    const byX = new Map<number, Anchor[]>();
    const byY = new Map<number, Anchor[]>();
    for (const a of anchors) {
      pushIndexed(byX, a.position.x, a);
      pushIndexed(byY, a.position.y, a);
    }
    for (const w of wires) {
      if (w.kind !== 'wire') continue;
      const own = new Set([endKey(w.from), endKey(w.to)]);
      const pts = ctx.wirePoints(w);
      const hits = new Map<string, Anchor>();
      const consider = (a: Anchor): void => {
        if (!own.has(a.key) && !hits.has(a.key)) hits.set(a.key, a);
      };
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1];
        const q = pts[i];
        if (p === undefined || q === undefined) continue;
        if (p.y === q.y) {
          const lo = Math.min(p.x, q.x);
          const hi = Math.max(p.x, q.x);
          for (const a of byY.get(p.y) ?? [])
            if (a.position.x >= lo && a.position.x <= hi) consider(a);
        } else if (p.x === q.x) {
          const lo = Math.min(p.y, q.y);
          const hi = Math.max(p.y, q.y);
          for (const a of byX.get(p.x) ?? [])
            if (a.position.y >= lo && a.position.y <= hi) consider(a);
        } else {
          for (const a of anchors) if (onSegment(a.position, p, q)) consider(a);
        }
      }
      for (const a of hits.values()) {
        out.push({
          params: {
            net: ctx.connectivity.netOfObject(w.id)?.name ?? '',
            anchorKind: a.object.kind,
            anchor: anchorLabel(ctx, a),
          },
          targets: [
            objectTarget(w, { point: a.position }),
            objectTarget(a.object, {
              ...(a.connectionId === undefined ? {} : { connectionId: a.connectionId }),
              point: a.position,
            }),
          ],
          pageIds: [page.id],
        });
      }
    }
  }
  return out;
}

/**
 * Anzeigename des Ankers: `-K3:13` (Anschluss), Potenzialname bzw. Bezeichnung (Verbinder),
 * Netzname (Knoten).
 */
function anchorLabel(ctx: CheckContext, a: Anchor): string {
  const o = a.object;
  switch (o.kind) {
    case 'symbol': {
      const connection = ctx.connectionName(o, a.connectionId ?? '');
      const device = ctx.instanceDesignation(o);
      return device === '' ? connection : `${device}:${connection}`;
    }
    case 'potentialConnector':
      return ctx.state.potentials.get(o.potentialId)?.name ?? '';
    case 'continuation':
      return o.name;
    default:
      return ctx.connectivity.netOfObject(o.id)?.name ?? '';
  }
}

/** Liegt `a` auf der Strecke p–q (ganzzahlig, exakt)? */
function onSegment(a: Point, p: Point, q: Point): boolean {
  const cross = (q.x - p.x) * (a.y - p.y) - (q.y - p.y) * (a.x - p.x);
  if (cross !== 0) return false;
  return (
    a.x >= Math.min(p.x, q.x) &&
    a.x <= Math.max(p.x, q.x) &&
    a.y >= Math.min(p.y, q.y) &&
    a.y <= Math.max(p.y, q.y)
  );
}
