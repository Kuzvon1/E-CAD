import type { DocumentState } from '../contracts/commands';
import type { PinRef } from '../contracts/connectivity';
import type { SymbolInstanceObject } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import type { StripPinRef } from '../contracts/terminals';
import { compareStrings } from './natural';

/**
 * Leistenanschlüsse in der Netzberechnung (ADR 0028, Abschnitt 4):
 * - Anschlüsse mit demselben (Eintrag, Ebene) liegen in einem Netz – über alle Darstellungen und Seiten;
 *   Stift und Buchse desselben Pins sind beide dem Pin zugeordnet und damit „gesteckt“.
 * - Brücken verbinden die (Eintrag, Ebene) ihrer Klemmen.
 * - Netzliste: ein Knoten je (Eintrag, Ebene), `connection` = Klemmenname bzw. `<Name>.<Ebene>`, Symbol und
 *   Seite der ersten Darstellung.
 *
 * Die erste Darstellung wird unabhängig von IDs bestimmt (Seitenbaum-Reihenfolge, Einfügepunkt y, x,
 * Symbolschlüssel; erst bei völligem Gleichstand Objekt-ID), damit Netzliste und Netznamen über
 * ID-Erzeuger hinweg gleich bleiben.
 */

/** Zuordnung eines Anschlusses oder `null` (keine Leiste bzw. ungültiger Verweis). */
export function stripRefOf(
  o: Pick<SymbolInstanceObject, 'stripAssignments'>,
  connectionId: string,
): StripPinRef | null {
  return o.stripAssignments?.[connectionId] ?? null;
}

/** Klemmen-/Pinbezeichnung mit Ebene: `5`, `5.2` (Ebene > 1); unbekannter Eintrag/Zubehör → `null`. */
export function stripEntryLabel(state: DocumentState, ref: StripPinRef): string | null {
  const entry = state.stripEntries.get(ref.entryId);
  if (entry === undefined || entry.kind === 'accessory') return null;
  return ref.level > 1 ? `${entry.name}.${String(ref.level)}` : entry.name;
}

/** Schlüssel einer (Eintrag, Ebene). */
export const stripPinKey = (ref: StripPinRef): string => `${ref.entryId}\n${String(ref.level)}`;

/**
 * Vereinigungsschlüssel einer (Eintrag, Ebene) für die seitenübergreifende Zusammenführung: verbrückte
 * (Eintrag, Ebene) teilen den Schlüssel ihrer Brücke. `null`, wenn der Eintrag nicht (mehr) existiert.
 */
export function createStripJoinKey(state: DocumentState): (ref: StripPinRef) => string | null {
  let bridged: Map<string, EntityId> | null = null;
  return (ref) => {
    const entry = state.stripEntries.get(ref.entryId);
    if (entry === undefined || entry.kind === 'accessory') return null;
    if (bridged === null) {
      bridged = new Map();
      for (const b of state.terminalBridges.values()) {
        for (const e of b.entryIds) bridged.set(stripPinKey({ entryId: e, level: b.level }), b.id);
      }
    }
    const key = stripPinKey(ref);
    const bridge = bridged.get(key);
    return bridge === undefined ? `S\n${key}` : `B\n${bridge}`;
  };
}

/** Erste Darstellung einer (Eintrag, Ebene). */
export interface StripRepresentation {
  readonly object: SymbolInstanceObject;
  /** Erster Anschluss (nach Anschluss-ID) der Darstellung auf dieser Ebene. */
  readonly pin: PinRef;
  readonly symbolKey: string;
}

/**
 * Liefert (zwischengespeichert je Aufruf von `create…`) die erste Darstellung einer (Eintrag, Ebene) oder
 * `undefined` (keine Darstellung).
 */
export function createFirstRepresentation(
  state: DocumentState,
  pageRank: ReadonlyMap<EntityId, number>,
): (ref: StripPinRef) => StripRepresentation | undefined {
  const cache = new Map<string, StripRepresentation | null>();
  return (ref) => {
    const key = stripPinKey(ref);
    const known = cache.get(key);
    if (known !== undefined) return known ?? undefined;
    let best: StripRepresentation | undefined;
    let bestRank = 0;
    for (const u of state.getStripEntryUsage(ref.entryId)) {
      if (u.level !== ref.level) continue;
      const o = state.pageObjects.get(u.objectId);
      if (o?.kind !== 'symbol') continue;
      if (best?.object.id === o.id) continue; // erster Anschluss gewinnt
      const symbolKey = state.projectSymbols.get(o.symbolId)?.definition.key ?? '';
      const rank = pageRank.get(o.pageId) ?? Number.MAX_SAFE_INTEGER;
      const better =
        best === undefined ||
        (rank - bestRank ||
          o.position.y - best.object.position.y ||
          o.position.x - best.object.position.x ||
          compareStrings(symbolKey, best.symbolKey) ||
          compareStrings(o.id, best.object.id)) < 0;
      if (better) {
        best = { object: o, pin: { objectId: o.id, connectionId: u.connectionId }, symbolKey };
        bestRank = rank;
      }
    }
    cache.set(key, best ?? null);
    return best;
  };
}
