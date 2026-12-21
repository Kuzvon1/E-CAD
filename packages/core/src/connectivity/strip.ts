import type { DocumentState } from '../contracts/commands';
import type { PinRef } from '../contracts/connectivity';
import type { SymbolInstanceObject } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import type { SymbolDefinition } from '../contracts/symbol';
import type { StripPinRef } from '../contracts/terminals';
import { resolveBridgedConnections } from '../rules/connectivityRules';
import { formatStripEntryLevelName } from '../rules/stripRules';
import { compareStrings } from './natural';

/**
 * Leistenanschlüsse in der Netzberechnung (ADR 0028, Abschnitt 4):
 * - Anschlüsse mit demselben (Eintrag, Ebene, Seite) liegen in einem Netz – über alle Darstellungen und
 *   Seiten; Stift und Buchse desselben Pins sind beide dem Pin zugeordnet und damit „gesteckt“.
 * - Seite: Sind die Anschlüsse einer Darstellung auf derselben (Eintrag, Ebene) laut Symbol galvanisch
 *   verbunden (Klemme: `bridgedConnections`/Verhalten `bridged`), gibt es keine Seite (`''`). Sonst
 *   (Sicherungsklemme: Durchgang statt Brücke, M5 Review B1) trennt die Seite – die Anschlussrichtung(en)
 *   der galvanischen Gruppe im Symbol (`up` = Oberseite, `down` = Unterseite) – die Anschlüsse; das
 *   Potenzial läuft wie bei einer losen Darstellung gerichtet über den Durchgang (`terminalFuse: pass`).
 * - Brücken verbinden die (Eintrag, Ebene) ihrer Klemmen, getrennt nach Seite.
 * - Netzliste: ein Knoten je (Eintrag, Ebene, Seite), `connection` = Klemmenname bzw. `<Name>.<Ebene>`,
 *   Symbol und Seite der ersten Darstellung.
 *
 * Die erste Darstellung hängt weder von IDs noch von Koordinaten ab (ADR 0020, M5 Review B3):
 * Seitenbaum-Reihenfolge, dann Symbolschlüssel (Codepoint-Ordnung, damit bei Stift/Buchse immer
 * `plug.*` vor `socket.*`), dann Anschlussbezeichnung; erst bei völligem Gleichstand Objekt- und
 * Anschluss-ID (dann sind Symbol und Seite des Knotens ohnehin gleich).
 */

/** Zuordnung eines Anschlusses oder `null` (keine Leiste bzw. ungültiger Verweis). */
export function stripRefOf(
  o: Pick<SymbolInstanceObject, 'stripAssignments'>,
  connectionId: string,
): StripPinRef | null {
  return o.stripAssignments?.[connectionId] ?? null;
}

/** Klemmen-/Pinbezeichnung mit Ebene nach `formatStripEntryLevelName` (`5`, `5.1`, `5.2`); unbekannter Eintrag/Zubehör → `null`. */
export function stripEntryLabel(state: DocumentState, ref: StripPinRef): string | null {
  const entry = state.stripEntries.get(ref.entryId);
  if (entry === undefined || entry.kind === 'accessory') return null;
  const levelCount = entry.kind === 'terminal' ? entry.levelCount : 1;
  return formatStripEntryLevelName(entry.name, ref.level, levelCount);
}

/** Schlüssel einer (Eintrag, Ebene). */
export const stripPinKey = (ref: StripPinRef): string => `${ref.entryId}\n${String(ref.level)}`;

/** Schlüssel eines Netzlisten-Knotens: (Eintrag, Ebene, Seite). */
export const stripNodeKey = (ref: StripPinRef, side: string): string =>
  `${stripPinKey(ref)}\n${side}`;

/** Galvanische Gruppe je Anschluss (Index; Anschlüsse ohne Gruppe je eine eigene). */
const groupCache = new WeakMap<SymbolDefinition, ReadonlyMap<string, number>>();

function galvanicGroups(def: SymbolDefinition): ReadonlyMap<string, number> {
  const known = groupCache.get(def);
  if (known !== undefined) return known;
  const out = new Map<string, number>();
  let next = 0;
  for (const group of resolveBridgedConnections(def)) {
    const g = next++;
    for (const id of group) if (!out.has(id)) out.set(id, g);
  }
  for (const c of def.connections) if (!out.has(c.id)) out.set(c.id, next++);
  groupCache.set(def, out);
  return out;
}

/**
 * Seite eines Leistenanschlusses innerhalb seiner (Eintrag, Ebene): `''`, wenn alle Anschlüsse der
 * Darstellung auf dieser (Eintrag, Ebene) galvanisch verbunden sind, sonst die sortierten Richtungen der
 * galvanischen Gruppe des Anschlusses (z. B. `up`, `down`). Ohne Zuordnung `''`.
 */
export function stripSideOf(
  def: SymbolDefinition,
  assignments: SymbolInstanceObject['stripAssignments'],
  connectionId: string,
): string {
  const ref = assignments?.[connectionId];
  if (ref === undefined) return '';
  const groups = galvanicGroups(def);
  const own = groups.get(connectionId);
  const dirs = new Set<string>();
  let split = false;
  for (const c of def.connections) {
    const r = assignments?.[c.id];
    if (r?.entryId !== ref.entryId || r.level !== ref.level) continue;
    if (groups.get(c.id) === own) dirs.add(c.direction);
    else split = true;
  }
  return split ? [...dirs].sort(compareStrings).join(',') : '';
}

/**
 * Vereinigungsschlüssel einer (Eintrag, Ebene, Seite) für die seitenübergreifende Zusammenführung:
 * verbrückte (Eintrag, Ebene) teilen den Schlüssel ihrer Brücke (je Seite). `null`, wenn der Eintrag
 * nicht (mehr) existiert.
 */
export function createStripJoinKey(
  state: DocumentState,
): (ref: StripPinRef, side: string) => string | null {
  let bridged: Map<string, EntityId> | null = null;
  return (ref, side) => {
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
    return bridge === undefined ? `S\n${key}\n${side}` : `B\n${bridge}\n${side}`;
  };
}

/** Erste Darstellung einer (Eintrag, Ebene[, Seite]). */
export interface StripRepresentation {
  readonly object: SymbolInstanceObject;
  /** Erster Anschluss (nach Anschlussbezeichnung, dann Anschluss-ID) der Darstellung auf dieser Ebene. */
  readonly pin: PinRef;
  readonly symbolKey: string;
}

interface Candidate extends StripRepresentation {
  readonly rank: number;
  readonly connection: string;
}

const compareCandidates = (a: Candidate, b: Candidate): number =>
  a.rank - b.rank ||
  compareStrings(a.symbolKey, b.symbolKey) ||
  compareStrings(a.connection, b.connection) ||
  compareStrings(a.object.id, b.object.id) ||
  compareStrings(a.pin.connectionId, b.pin.connectionId);

/**
 * Liefert (zwischengespeichert je Aufruf von `create…`) die erste Darstellung einer (Eintrag, Ebene) oder
 * `undefined` (keine Darstellung). Mit `side` nur Anschlüsse dieser Seite (siehe `stripSideOf`).
 * Ordnung ohne Koordinaten: Seitenrang, Symbolschlüssel, Anschlussbezeichnung, Objekt-ID, Anschluss-ID.
 */
export function createFirstRepresentation(
  state: DocumentState,
  pageRank: ReadonlyMap<EntityId, number>,
): (ref: StripPinRef, side?: string) => StripRepresentation | undefined {
  const cache = new Map<string, StripRepresentation | null>();
  return (ref, side) => {
    const key = side === undefined ? stripPinKey(ref) : `${stripNodeKey(ref, side)}\n`;
    const known = cache.get(key);
    if (known !== undefined) return known ?? undefined;
    let best: Candidate | undefined;
    for (const u of state.getStripEntryUsage(ref.entryId)) {
      if (u.level !== ref.level) continue;
      const o = state.pageObjects.get(u.objectId);
      if (o?.kind !== 'symbol') continue;
      const definition = state.projectSymbols.get(o.symbolId)?.definition;
      if (side !== undefined) {
        if (definition === undefined) continue;
        if (stripSideOf(definition, o.stripAssignments, u.connectionId) !== side) continue;
      }
      const c = definition?.connections.find((x) => x.id === u.connectionId);
      const name = o.connectionNames[u.connectionId] ?? c?.defaultName ?? '';
      const candidate: Candidate = {
        object: o,
        pin: { objectId: o.id, connectionId: u.connectionId },
        symbolKey: definition?.key ?? '',
        rank: pageRank.get(o.pageId) ?? Number.MAX_SAFE_INTEGER,
        connection: name === '' ? `#${u.connectionId}` : name,
      };
      if (best === undefined || compareCandidates(candidate, best) < 0) best = candidate;
    }
    const out: StripRepresentation | null =
      best === undefined ? null : { object: best.object, pin: best.pin, symbolKey: best.symbolKey };
    cache.set(key, out);
    return out ?? undefined;
  };
}
