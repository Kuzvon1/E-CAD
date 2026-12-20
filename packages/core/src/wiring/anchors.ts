import type { DocumentState } from '../contracts/commands';
import type { SymbolInstanceObject } from '../contracts/device';
import type { EntityId, PageObject } from '../contracts/document';
import type { Point } from '../contracts/geometry';
import type { ProjectSymbol } from '../contracts/symbol';
import type { WireAnchorCandidate, WireDirection, WireEnd } from '../contracts/wiring';
import { transformSymbolDirection, transformSymbolPoint } from '../symbols/transform';

/**
 * Anker von Leitungen (ADR 0018): Position und Abgangsrichtung eines `WireEnd` aus dem Zielobjekt,
 * Anker-Kandidaten je Objekt für Fang und Leitungswerkzeug. Rein, ohne Zwischenspeicher (nur
 * Map-Zugriffe und eine Ganzzahl-Transformation je Aufruf).
 */

/** Zugriff auf Objekte und Projektsymbole (Zustand oder Endzustand eines ChangeSets). */
export interface WiringLookup {
  object(id: EntityId): PageObject | undefined;
  projectSymbol(id: EntityId): ProjectSymbol | undefined;
}

export function stateLookup(state: DocumentState): WiringLookup {
  return {
    object: (id) => state.pageObjects.get(id),
    projectSymbol: (id) => state.projectSymbols.get(id),
  };
}

/** Passt die Art des Zielobjekts zur Ankerart? */
export function anchorKindMatches(end: Exclude<WireEnd, { type: 'free' }>, o: PageObject): boolean {
  switch (end.type) {
    case 'connection':
      return o.kind === 'symbol';
    case 'junction':
      return o.kind === 'junction';
    case 'connector':
      return o.kind === 'potentialConnector' || o.kind === 'continuation';
  }
}

/** Aufgelöster Anschluss einer Symbolinstanz (Seitenkoordinaten) oder `undefined`. */
export function resolveInstanceConnection(
  instance: SymbolInstanceObject,
  symbol: ProjectSymbol | undefined,
  connectionId: string,
): { readonly position: Point; readonly direction: WireDirection } | undefined {
  const c = symbol?.definition.connections.find((x) => x.id === connectionId);
  if (c === undefined) return undefined;
  const placement = {
    position: instance.position,
    rotation: instance.rotation,
    mirrored: instance.mirrored,
  };
  return {
    position: transformSymbolPoint(c.position, placement),
    direction: transformSymbolDirection(c.direction, placement),
  };
}

/** Lage eines Ankers: Position und Abgangsrichtung (`null` bei Knoten/freiem Ende), `null` wenn ungültig. */
export function resolveWireEnd(
  lookup: WiringLookup,
  end: WireEnd,
): { readonly position: Point; readonly direction: WireDirection | null } | null {
  if (end.type === 'free') return { position: end.point, direction: null };
  const o = lookup.object(end.objectId);
  if (o === undefined || !anchorKindMatches(end, o)) return null;
  switch (o.kind) {
    case 'symbol': {
      if (end.type !== 'connection') return null;
      return (
        resolveInstanceConnection(o, lookup.projectSymbol(o.symbolId), end.connectionId) ?? null
      );
    }
    case 'junction':
      return { position: o.position, direction: null };
    case 'potentialConnector':
    case 'continuation':
      return { position: o.position, direction: o.direction };
    default:
      return null;
  }
}

/** Contract `GetWireEndPosition`: Position eines Ankers oder `null`, wenn das Ziel fehlt. */
export function getWireEndPosition(state: DocumentState, end: WireEnd): Point | null {
  return resolveWireEnd(stateLookup(state), end)?.position ?? null;
}

/** Gleicher Anker (gleiche Art, gleiches Ziel bzw. gleicher freier Punkt)? */
export function sameWireEnd(a: WireEnd, b: WireEnd): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'free')
    return b.type === 'free' && a.point.x === b.point.x && a.point.y === b.point.y;
  if (b.type === 'free') return false;
  if (a.objectId !== b.objectId) return false;
  return a.type !== 'connection' || (b.type === 'connection' && a.connectionId === b.connectionId);
}

/** Ziel-ID eines Ankers (`null` bei freiem Ende). */
export function wireEndTarget(end: WireEnd): EntityId | null {
  return end.type === 'free' ? null : end.objectId;
}

/** Contract `GetAnchorCandidates`: alle Anker eines Objekts (leer für Grafik, Text und Leitungen). */
export function getAnchorCandidates(
  state: DocumentState,
  objectId: EntityId,
): readonly WireAnchorCandidate[] {
  const o = state.pageObjects.get(objectId);
  if (o === undefined) return [];
  switch (o.kind) {
    case 'symbol': {
      const symbol = state.projectSymbols.get(o.symbolId);
      if (symbol === undefined) return [];
      const out: WireAnchorCandidate[] = [];
      for (const c of symbol.definition.connections) {
        const r = resolveInstanceConnection(o, symbol, c.id);
        if (r === undefined) continue;
        out.push({
          end: { type: 'connection', objectId: o.id, connectionId: c.id },
          position: r.position,
          direction: r.direction,
        });
      }
      return out;
    }
    case 'junction':
      return [{ end: { type: 'junction', objectId: o.id }, position: o.position, direction: null }];
    case 'potentialConnector':
    case 'continuation':
      return [
        {
          end: { type: 'connector', objectId: o.id },
          position: o.position,
          direction: o.direction,
        },
      ];
    default:
      return [];
  }
}
