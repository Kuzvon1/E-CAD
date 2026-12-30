import type { SymbolConnectionPoint, SymbolDefinition } from '../contracts/symbol';
import {
  ActiveStripLevelSuffixMode,
  ConnectorPinFunctionKinds,
  TerminalFunctionKinds,
} from '../contracts/terminals';
import type {
  ClassifyTerminalSide,
  DeviceLetterCodes,
  FormatStripEntryLevelName,
  ProposeStripEntryName,
  ResolveStripAccessories,
  ResolveStripSlots,
  StripAccessoryKind,
  StripAccessoryProposal,
  StripEntry,
  StripKind,
  StripSlot,
  TerminalFunctionKind,
  TerminalType,
} from '../contracts/terminals';
import { resolveBridgedConnections } from './connectivityRules';

/**
 * Fachregeln für Klemmenleisten und Steckverbinder (ADR 0028, 0030). Eigene Formulierung; Orientierung:
 * IEC 81346 (Klemme als Anschlusspunkt der Leiste, Kennbuchstaben), IEC 61082 (Klemmenplan als
 * Dokumentationsart) und übliche Praxis im Schaltschrankbau (Endwinkel, Endplatten). Keine Normwiedergabe.
 */

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

const terminalKinds: ReadonlySet<string> = new Set(TerminalFunctionKinds);
const pinKinds: ReadonlySet<string> = new Set(ConnectorPinFunctionKinds);
const slotCache = new WeakMap<SymbolDefinition, readonly StripSlot[]>();
const NO_SLOTS: readonly StripSlot[] = Object.freeze([]);

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byXyId = (a: SymbolConnectionPoint, b: SymbolConnectionPoint): number =>
  a.position.x - b.position.x || a.position.y - b.position.y || compareText(a.id, b.id);

const sortedIds = (ids: readonly string[]): readonly string[] =>
  Object.freeze([...ids].sort(compareText));

/**
 * Slots eines Symbols (`ResolveStripSlots`, Beschreibung in terminals.ts `StripSlot`).
 *
 * Ergänzung zur Contract-Beschreibung (fachlich nötig, in der Übergabe gemeldet): Anschlüsse einer
 * Klemmenfunktion, die KEINE galvanische Gruppe haben, werden nach Spalten zusammengefasst, wenn die
 * Spalte (gleiche x-Position) Ober- und Unterseite hat. Grund: Sicherungsklemme (`terminalFuse`, Verhalten
 * Durchgang statt Brücke) und Trennklemmen mit ausdrücklich leerem `bridgedConnections` haben oben und
 * unten einen Anschluss, sind aber EINE Klemmstelle (eine Ebene). Ohne die Ergänzung bekämen sie zwei
 * Ebenen. Anschlüsse ohne Gegenseite (z. B. Klemme mit nur einem Anschluss) bleiben je ein Slot.
 */
export const resolveStripSlots: ResolveStripSlots = (definition) => {
  const known = slotCache.get(definition);
  if (known !== undefined) return known;
  let result: readonly StripSlot[] = NO_SLOTS;
  if (pinKinds.has(definition.functionKind)) {
    result = Object.freeze(
      [...definition.connections]
        .sort(byXyId)
        .map((c): StripSlot =>
          Object.freeze({ kind: 'pin', level: 1, connectionIds: Object.freeze([c.id]) }),
        ),
    );
  } else if (terminalKinds.has(definition.functionKind)) {
    result = terminalSlots(definition);
  }
  slotCache.set(definition, result);
  return result;
};

function terminalSlots(def: SymbolDefinition): readonly StripSlot[] {
  const byId = new Map(def.connections.map((c) => [c.id, c]));
  const groups: SymbolConnectionPoint[][] = [];
  const grouped = new Set<string>();
  for (const g of resolveBridgedConnections(def)) {
    const members = g
      .map((id) => byId.get(id))
      .filter((c): c is SymbolConnectionPoint => c !== undefined && !grouped.has(c.id));
    if (members.length === 0) continue;
    for (const c of members) grouped.add(c.id);
    groups.push(members);
  }
  // Ungruppierte Anschlüsse: Spalten mit Ober- und Unterseite bilden eine Klemmstelle, Rest je ein Slot.
  const rest = def.connections.filter((c) => !grouped.has(c.id));
  const columns = new Map<number, SymbolConnectionPoint[]>();
  for (const c of rest) {
    const list = columns.get(c.position.x) ?? [];
    list.push(c);
    columns.set(c.position.x, list);
  }
  for (const list of columns.values()) {
    const vertical = list.every((c) => c.direction === 'up' || c.direction === 'down');
    const hasTop = list.some((c) => c.direction === 'up');
    const hasBottom = list.some((c) => c.direction === 'down');
    if (vertical && hasTop && hasBottom) groups.push(list);
    else for (const c of list) groups.push([c]);
  }
  const keyed = groups.map((members) => {
    const ids = sortedIds(members.map((c) => c.id));
    const minX = Math.min(...members.map((c) => c.position.x));
    return { ids, minX };
  });
  keyed.sort((a, b) => a.minX - b.minX || compareText(a.ids[0] ?? '', b.ids[0] ?? ''));
  return Object.freeze(
    keyed.map((g, i): StripSlot =>
      Object.freeze({ kind: 'terminalLevel', level: i + 1, connectionIds: g.ids }),
    ),
  );
}

// ---------------------------------------------------------------------------
// Funktion je Ebene (M14, ADR 0090)
// ---------------------------------------------------------------------------

/**
 * Funktion einer Ebene (1-basiert), z. B. Etagenklemme mit Schutzleiter- und Durchgangsebene. Ohne `levelFunctions`
 * gilt `functionKind` für alle Ebenen. Auswertungen lesen die Funktion eines Klemmentyps nur hierüber.
 */
export function terminalLevelFunction(
  type: Pick<TerminalType, 'functionKind' | 'levelFunctions'>,
  level: number,
): TerminalFunctionKind {
  return type.levelFunctions?.[level - 1] ?? type.functionKind;
}

// ---------------------------------------------------------------------------
// Bezeichnungsvorschlag
// ---------------------------------------------------------------------------

const NUMERIC = /^[0-9]+$/;

/**
 * Nächste freie Klemmen-/Pinbezeichnung (`ProposeStripEntryName`). Nur rein numerische Namen zählen
 * (führende Nullen werden als Zahl gelesen, `01` belegt also die 1). Andere Namen (`PE`, `N`, `A`) bleiben
 * unberücksichtigt. Ergebnis ist immer eine Zahl ohne führende Nullen ab 1.
 */
export const proposeStripEntryName: ProposeStripEntryName = (
  entries,
  kind,
  numbering,
  reserved,
) => {
  const used = new Set<number>();
  const take = (name: string): void => {
    if (NUMERIC.test(name)) {
      const n = Number(name);
      if (Number.isSafeInteger(n)) used.add(n);
    }
  };
  for (const e of entries) if (e.kind === kind) take(e.name);
  if (reserved !== undefined) for (const r of reserved) take(r);
  if (numbering === 'increment') {
    let max = 0;
    for (const n of used) if (n > max) max = n;
    return String(max + 1);
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return String(n);
};

// ---------------------------------------------------------------------------
// Zubehör
// ---------------------------------------------------------------------------

/** Zubehör, das die offene Seite einer Klemmengruppe abdeckt. */
const COVERING: ReadonlySet<StripAccessoryKind> = new Set(['endPlate', 'partitionPlate']);

const compareEntries = (a: StripEntry, b: StripEntry): number =>
  a.sortIndex - b.sortIndex || compareText(a.id, b.id);

/**
 * „Gleichartig“ im Sinne der Endplattenregel: dieselbe Bauform, sodass die folgende Klemme die offene
 * Seite der vorigen abdeckt. Vereinfachung (HINWEIS, ohne Artikeldaten nicht genauer möglich): gleicher
 * Typ, oder beide Typen mit derselben Breite (`width` gesetzt). Ob zwei Typen wirklich zueinander passen,
 * hängt von der Baureihe ab (Artikeldaten ab M6).
 */
function compatible(a: TerminalType, b: TerminalType | undefined): boolean {
  if (b === undefined) return false;
  if (a.id === b.id) return true;
  return a.width !== null && b.width !== null && a.width === b.width;
}

/**
 * Fehlendes Zubehör einer Klemmenleiste (`ResolveStripAccessories`):
 * 1. Endwinkel am Anfang und am Ende, wenn dort keiner steht (bei nur einem Eintrag, der ein Endwinkel
 *    ist, fehlt der zweite am Ende).
 * 2. Endplatte hinter einer Klemme, deren Typ `requiresEndPlate` hat, wenn der nächste Eintrag weder eine
 *    gleichartige Klemme (siehe `compatible`) noch eine Endplatte/Trennplatte ist. Klemmen ohne Typ
 *    brauchen keine (unbekannte Bauform).
 * Leere Leisten und Steckverbinder (Einträge mit Pins) bekommen keine Vorschläge. Reihenfolge des
 * Ergebnisses = Leistenreihenfolge der Einfügestellen; mehrere Teile vor derselben Stelle in
 * Einfügereihenfolge (z. B. Endplatte, dann Endwinkel am Ende).
 */
export const resolveStripAccessories: ResolveStripAccessories = (entries, terminalTypes) => {
  if (entries.length === 0 || entries.some((e) => e.kind === 'pin')) return [];
  const sorted = [...entries].sort(compareEntries);
  const out: StripAccessoryProposal[] = [];
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const isBracket = (e: StripEntry | undefined): boolean =>
    e?.kind === 'accessory' && e.accessory === 'endBracket';
  if (first !== undefined && !isBracket(first)) {
    out.push({ accessory: 'endBracket', beforeEntryId: first.id });
  }
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    if (e?.kind !== 'terminal' || e.terminalTypeId === null) continue;
    const type = terminalTypes.get(e.terminalTypeId);
    if (type?.requiresEndPlate !== true) continue;
    const next = sorted[i + 1];
    if (next === undefined) {
      out.push({ accessory: 'endPlate', beforeEntryId: null });
      continue;
    }
    if (next.kind === 'accessory') {
      if (COVERING.has(next.accessory)) continue;
      out.push({ accessory: 'endPlate', beforeEntryId: next.id });
      continue;
    }
    const nextType =
      next.kind === 'terminal' && next.terminalTypeId !== null
        ? terminalTypes.get(next.terminalTypeId)
        : undefined;
    if (!compatible(type, nextType)) out.push({ accessory: 'endPlate', beforeEntryId: next.id });
  }
  const closingMissing = sorted.length === 1 ? true : !isBracket(last);
  if (closingMissing) out.push({ accessory: 'endBracket', beforeEntryId: null });
  return out;
};

// ---------------------------------------------------------------------------
// Seite intern/extern (ADR 0030)
// ---------------------------------------------------------------------------

/**
 * Seite einer Verbindung an einer Klemme (`ClassifyTerminalSide`):
 * 1. über eine Kabelader → `external`;
 * 2. Ziel ist ein Betriebsmittel, Leiste und Ziel haben je einen Ort (+) und die Orte sind verschieden
 *    → `external`;
 * 3. sonst `internal` (Potenzialverbinder, offenes Ende, gleicher Ort).
 * HINWEIS: Fehlt der Ort an Leiste ODER Ziel (`null`), gilt die Verbindung als intern – ein unbekannter
 * Ort wird nicht als „anderer Ort“ gewertet, damit Projekte ohne Ortsstruktur keine Außenseite erhalten.
 */
export const classifyTerminalSide: ClassifyTerminalSide = (input) => {
  if (input.viaCableCore) return 'external';
  const target = input.targetLocationNodeId;
  if (target === undefined || target === null || input.stripLocationNodeId === null) {
    return 'internal';
  }
  return target === input.stripLocationNodeId ? 'internal' : 'external';
};

// ---------------------------------------------------------------------------
// Kennbuchstaben
// ---------------------------------------------------------------------------

/**
 * Kennbuchstaben neuer Leisten (Auto-BMK). Einbuchstabig `X` (verbreitete Praxis für Klemmen und
 * Steckverbinder). Zweibuchstabig `XD`: Klasse „Verbinden“ (X), Unterklasse für Niederspannungs-
 * Verbindungsobjekte wie Klemmen und Steckverbinder, orientiert an IEC 81346-2.
 * HINWEIS: Für reine Signal-/Datensteckverbinder ist nach 81346-2 eine andere Unterklasse üblich
 * (häufig `XF`/`XG` je nach Ausgabe); der Anwender überschreibt bei Bedarf. Die Funktionstabelle führt
 * Klemmensymbole bisher unter `XA` (M2) – für Leisten zählt ab M5 diese Tabelle.
 */
export const StripLetterCodes: Readonly<Record<StripKind, DeviceLetterCodes>> = Object.freeze({
  terminalStrip: Object.freeze({ singleLetter: 'X', twoLetter: 'XD' }),
  connector: Object.freeze({ singleLetter: 'X', twoLetter: 'XD' }),
});

/**
 * Kennbuchstaben neuer Kabel: `W` (Leiten/Führen von Energie und Signalen, verbreitet und nach 81346-2),
 * zweibuchstabig `WD` (Niederspannungs-Energieübertragung).
 * HINWEIS: Für Signal-/Datenleitungen ist eine andere Unterklasse üblich (je nach Ausgabe `WF`/`WG`);
 * eine Unterscheidung je Kabeltyp ist in M5 nicht vorgesehen.
 */
export const CableLetterCodes: DeviceLetterCodes = Object.freeze({
  singleLetter: 'W',
  twoLetter: 'WD',
});

// ---------------------------------------------------------------------------
// Schreibweise der Ebene (M6, Review M5 N3; ADR 0028 Nachtrag M6)
// ---------------------------------------------------------------------------

/**
 * Bezeichnung einer (Klemme, Ebene) für Netzliste, Verbindungsliste, Klemmen-/Kabelplan und
 * Klemmenreferenzen. Gültig ist `ActiveStripLevelSuffixMode` (Anwenderentscheidung 2026-12-21):
 * - `allLevelsWhenMultiLevel`: Klemmen mit mehr als einer Ebene immer mit Suffix (`5.1`, `5.2`),
 *   einstöckige Klemmen und Pins nie (`5`).
 * - `fromSecondLevel` (Verhalten bis M5): Suffix erst ab Ebene 2 (`5`, `5.2`).
 * Eine leere Bezeichnung bleibt leer (kein Suffix an nichts). Ebenen unter 1 gelten als Ebene 1.
 */
export const formatStripEntryLevelName: FormatStripEntryLevelName = (
  entryName,
  level,
  levelCount,
  mode = ActiveStripLevelSuffixMode,
) => {
  if (entryName === '') return '';
  const lvl = Math.max(1, Math.trunc(level));
  const withSuffix = mode === 'allLevelsWhenMultiLevel' ? levelCount > 1 : lvl > 1;
  return withSuffix ? `${entryName}.${String(lvl)}` : entryName;
};
