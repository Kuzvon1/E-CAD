import type { Point } from '../contracts/geometry';
import type { WireEnd, WireObject } from '../contracts/wiring';
import { anchorKindMatches, resolveInstanceConnection, type WiringLookup } from '../wiring/anchors';
import { ValidationFailure } from './primitives';

/**
 * Anker-Invarianten einer Leitung gegen einen (End-)Zustand (ADR 0018, beim Schreiben UND Laden):
 * Ziel existiert, liegt auf derselben Seite, hat die passende Art, `connectionId` existiert in der
 * Definition; die abgeleiteten Endpunkte fallen nicht mit dem Nachbarpunkt zusammen.
 */
function resolveEnd(
  wire: WireObject,
  end: WireEnd,
  which: 'from' | 'to',
  lookup: WiringLookup,
): Point {
  const field = `pageObject.${which}`;
  if (end.type === 'free') return end.point;
  const target = lookup.object(end.objectId);
  if (target === undefined) throw new ValidationFailure('unknownReference', `${field}.objectId`);
  if (target.pageId !== wire.pageId) throw new ValidationFailure('wrongPage', `${field}.objectId`);
  if (!anchorKindMatches(end, target)) {
    throw new ValidationFailure('invalidAnchor', `${field}.type`);
  }
  switch (target.kind) {
    case 'symbol': {
      const c =
        end.type === 'connection'
          ? resolveInstanceConnection(
              target,
              lookup.projectSymbol(target.symbolId),
              end.connectionId,
            )
          : undefined;
      if (c === undefined)
        throw new ValidationFailure('unknownConnection', `${field}.connectionId`);
      return c.position;
    }
    case 'junction':
    case 'potentialConnector':
    case 'continuation':
      return target.position;
    default:
      throw new ValidationFailure('invalidAnchor', `${field}.type`);
  }
}

const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

export function checkWireReferences(wire: WireObject, lookup: WiringLookup): void {
  const start = resolveEnd(wire, wire.from, 'from', lookup);
  const end = resolveEnd(wire, wire.to, 'to', lookup);
  const first = wire.vertices[0];
  const last = wire.vertices[wire.vertices.length - 1];
  if (first === undefined || last === undefined) {
    if (same(start, end)) throw new ValidationFailure('degenerateWire', 'pageObject.to');
    return;
  }
  if (same(start, first)) throw new ValidationFailure('duplicatePoint', 'pageObject.from');
  if (same(end, last)) throw new ValidationFailure('duplicatePoint', 'pageObject.to');
}
