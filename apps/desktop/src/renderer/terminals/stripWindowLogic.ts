import type {
  DocumentState,
  EntityId,
  StripAccessoryKind,
  StripEntry,
  TerminalBridge,
} from '@ecad/core/contracts';

/**
 * Reine Logik des Fensters „Klemmenleisten und Stecker“ (ohne React): Zeilen, Umordnen per Ziehen bzw.
 * Knopf, Einfügeposition, Brückenauswahl. Jede Aktion wird zu GENAU einem core-Befehl (ein Undo-Schritt).
 */

/** Ziel eines `moveEntries`-Aufrufs. */
export interface MoveRequest {
  readonly entryIds: readonly EntityId[];
  /** `null` = ans Ende. */
  readonly beforeEntryId: EntityId | null;
}

/** Reihenfolge nach dem Verschieben (zum Vergleich, ob sich etwas ändert). */
function applyMove(order: readonly EntityId[], move: MoveRequest): EntityId[] {
  const moving = new Set(move.entryIds);
  const rest = order.filter((id) => !moving.has(id));
  const moved = order.filter((id) => moving.has(id));
  const at = move.beforeEntryId === null ? rest.length : rest.indexOf(move.beforeEntryId);
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
}

function sameOrder(a: readonly EntityId[], b: readonly EntityId[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/**
 * Ziehen und Ablegen: `dragged` (Einträge der Leiste, Reihenfolge egal) wird VOR die Zeile `targetIndex`
 * gelegt (`targetIndex === order.length` = ans Ende). Liegt das Ziel in der gezogenen Gruppe, gilt die
 * nächste nicht gezogene Zeile. `null`, wenn sich die Reihenfolge nicht ändert.
 */
export function dropMove(
  order: readonly EntityId[],
  dragged: readonly EntityId[],
  targetIndex: number,
): MoveRequest | null {
  const moving = new Set(dragged.filter((id) => order.includes(id)));
  if (moving.size === 0) return null;
  let before: EntityId | null = null;
  for (let i = Math.max(0, targetIndex); i < order.length; i++) {
    const id = order[i];
    if (id !== undefined && !moving.has(id)) {
      before = id;
      break;
    }
  }
  const move: MoveRequest = {
    entryIds: order.filter((id) => moving.has(id)),
    beforeEntryId: before,
  };
  return sameOrder(applyMove(order, move), order) ? null : move;
}

/**
 * Knöpfe „Nach oben“/„Nach unten“: die Auswahl als Gruppe um eine Zeile verschieben (an der ersten bzw.
 * letzten ausgewählten Zeile gemessen). `null` am Rand.
 */
export function stepMove(
  order: readonly EntityId[],
  selected: readonly EntityId[],
  direction: -1 | 1,
): MoveRequest | null {
  const chosen = new Set(selected);
  const indices = order.map((id, i) => (chosen.has(id) ? i : -1)).filter((i) => i >= 0);
  const first = indices[0];
  const last = indices.at(-1);
  if (first === undefined || last === undefined) return null;
  return direction < 0 ? dropMove(order, selected, first - 1) : dropMove(order, selected, last + 2);
}

/**
 * Einfügeposition für „Klemme/Pin/Zubehör einfügen“: vor der ersten ausgewählten Zeile; ohne Auswahl vor
 * dem abschließenden Endwinkel (sonst ans Ende), damit neue Klemmen nicht hinter dem Abschluss landen.
 */
export function insertBefore(
  entries: readonly StripEntry[],
  selected: ReadonlySet<EntityId>,
): EntityId | null {
  const first = entries.find((e) => selected.has(e.id));
  if (first !== undefined) return first.id;
  const last = entries.at(-1);
  return last?.kind === 'accessory' && last.accessory === 'endBracket' ? last.id : null;
}

/** Ergebnis der Brückenprüfung: Klemmen der Brücke oder i18n-Schlüssel des Grundes. */
export type BridgeCandidate =
  | { readonly ok: true; readonly entryIds: readonly EntityId[] }
  | { readonly ok: false; readonly reasonKey: string };

/**
 * „Brücke anlegen“: ausgewählte Klemmen (mind. zwei) auf Ebene `level`. Zubehör/Pins zählen nicht; jede
 * Klemme braucht die Ebene und darf dort noch nicht verbrückt sein (Vorprüfung, core prüft erneut).
 */
export function bridgeCandidate(
  state: DocumentState,
  stripId: EntityId,
  selected: readonly EntityId[],
  level: number,
): BridgeCandidate {
  const terminals: EntityId[] = [];
  for (const id of state.getStripEntryIds(stripId)) {
    if (!selected.includes(id)) continue;
    const e = state.stripEntries.get(id);
    if (e?.kind !== 'terminal') continue;
    if (e.levelCount < level) return { ok: false, reasonKey: 'strips.bridge.levelMissing' };
    terminals.push(id);
  }
  if (terminals.length < 2) return { ok: false, reasonKey: 'strips.bridge.tooFew' };
  for (const bid of state.getStripBridgeIds(stripId)) {
    const b = state.terminalBridges.get(bid);
    if (b?.level === level && b.entryIds.some((id) => terminals.includes(id))) {
      return { ok: false, reasonKey: 'strips.bridge.alreadyBridged' };
    }
  }
  return { ok: true, entryIds: terminals };
}

/** Brücke mit Anzeigename (`B1`, `B2` … nach Lage der ersten Klemme in der Leiste). */
export interface NamedBridge {
  readonly bridge: TerminalBridge;
  readonly name: string;
}

/** Brücken einer Leiste, nummeriert nach der Position ihrer ersten Klemme (dann Ebene, ID). */
export function namedBridges(state: DocumentState, stripId: EntityId): NamedBridge[] {
  const order = state.getStripEntryIds(stripId);
  const position = (b: TerminalBridge): number =>
    Math.min(...b.entryIds.map((id) => order.indexOf(id)).filter((i) => i >= 0));
  return state
    .getStripBridgeIds(stripId)
    .map((id) => state.terminalBridges.get(id))
    .filter((b): b is TerminalBridge => b !== undefined)
    .sort((a, b) => position(a) - position(b) || a.level - b.level || (a.id < b.id ? -1 : 1))
    .map((bridge, i) => ({ bridge, name: `B${String(i + 1)}` }));
}

/** Zeile der Eintragstabelle. */
export interface StripRow {
  readonly entry: StripEntry;
  /** Position 1-basiert. */
  readonly position: number;
  /** Brücken an diesem Eintrag als Text, z. B. `B1` bzw. `B1 (2)` bei mehrstöckigen Klemmen. */
  readonly bridges: string;
}

export function stripRows(state: DocumentState, stripId: EntityId): StripRow[] {
  const bridges = namedBridges(state, stripId);
  const rows: StripRow[] = [];
  state.getStripEntryIds(stripId).forEach((id, i) => {
    const entry = state.stripEntries.get(id);
    if (entry === undefined) return;
    const multi = entry.kind === 'terminal' && entry.levelCount > 1;
    const text = bridges
      .filter((b) => b.bridge.entryIds.includes(id))
      .map((b) => (multi ? `${b.name} (${String(b.bridge.level)})` : b.name))
      .join(', ');
    rows.push({ entry, position: i + 1, bridges: text });
  });
  return rows;
}

/** Brücken, die einen der ausgewählten Einträge enthalten (für „Brücke lösen“). */
export function bridgesOfSelection(
  state: DocumentState,
  stripId: EntityId,
  selected: readonly EntityId[],
): EntityId[] {
  return state.getStripBridgeIds(stripId).filter((bid) => {
    const b = state.terminalBridges.get(bid);
    return b !== undefined && b.entryIds.some((id) => selected.includes(id));
  });
}

/**
 * Auswahl per Klick: ohne Taste nur diese Zeile, mit Strg umschalten, mit Umschalt den Bereich ab der
 * letzten angeklickten Zeile.
 */
export function clickSelection(
  order: readonly EntityId[],
  current: readonly EntityId[],
  anchor: EntityId | null,
  clicked: EntityId,
  modifiers: { readonly ctrl: boolean; readonly shift: boolean },
): EntityId[] {
  if (modifiers.shift && anchor !== null && order.includes(anchor)) {
    const a = order.indexOf(anchor);
    const b = order.indexOf(clicked);
    const [from, to] = a <= b ? [a, b] : [b, a];
    return order.slice(from, to + 1);
  }
  if (modifiers.ctrl) {
    return current.includes(clicked)
      ? current.filter((id) => id !== clicked)
      : order.filter((id) => id === clicked || current.includes(id));
  }
  return [clicked];
}

/** Zubehörarten, die der Anwender von Hand einfügen kann (alle). */
export const InsertableAccessories: readonly StripAccessoryKind[] = [
  'endBracket',
  'endPlate',
  'partitionPlate',
  'spacer',
  'groupMarker',
];
