import { AspectPrefixes, StructureLimits } from '../contracts/document';
import type { DesignationStyle, StructureAspect } from '../contracts/document';

/**
 * Kennzeichen nach dem Prinzip der Referenzkennzeichnung (Quelle: IEC 81346-1 / DIN EN 81346-1;
 * Seitenangabe nach üblicher Dokumentationspraxis, vgl. IEC 61082). Alles hier ist eine eigene,
 * vereinfachte Umsetzung in eigenen Worten, keine Wiedergabe von Normtext.
 *
 * Umgesetzte Grundidee: Ein Kennzeichen besteht aus Segmenten, jedes Segment gehört zu einem
 * Aspekt und beginnt (mindestens einmal je Folge) mit dem Präfix des Aspekts:
 *   `=` Funktion/Anlage, `+` Ort, `-` Produkt (Betriebsmittel). Mehrere Segmente desselben
 *   Aspekts bilden eine Hierarchie (Mehrebenen-Kennzeichen), z. B. `=A1=M2` oder `=A1.M2`.
 *
 * Bewusste Vereinfachungen (in der Übergabe als Hinweis markiert):
 * - Segmentcodes: nur A–Z und 0–9, beginnen mit Buchstaben, Großschreibung (technische Grenze aus
 *   dem Contract). Die Norm erlaubt in der Praxis mehr (z. B. Ziffern am Anfang); das wird hier
 *   nicht abgebildet.
 * - Die Reihenfolge der Aspekte im Text ist frei (`=A1+S1` und `+S1=A1` sind beide lesbar).
 */

export type DesignationAspect = StructureAspect | 'product';

/** Ein Segment eines Kennzeichens: Aspekt und Code ohne Präfix. */
export interface DesignationNode {
  readonly aspect: DesignationAspect;
  readonly code: string;
}

// ---------------------------------------------------------------------------
// Einzelner Segmentcode
// ---------------------------------------------------------------------------

export const StructureCodeErrorReasons = [
  'empty',
  'tooLong',
  'mustStartWithLetter',
  'lowercase',
  'umlaut',
  'invalidChar',
] as const;
export type StructureCodeErrorReason = (typeof StructureCodeErrorReasons)[number];

/** Hinweise (kein Fehler): gültig, aber fachlich unglücklich. */
export const StructureCodeHintReasons = ['ambiguousLetter'] as const;
export type StructureCodeHintReason = (typeof StructureCodeHintReasons)[number];

export type StructureCodeValidation =
  | {
      readonly ok: true;
      readonly hint?: { readonly reason: StructureCodeHintReason; readonly messageKey: string };
    }
  | {
      readonly ok: false;
      readonly reason: StructureCodeErrorReason;
      /** i18n-Schlüssel `rules.structure.<reason>`. */
      readonly messageKey: string;
      /** Korrekturvorschlag (Großschreibung, Umlaute umgeschrieben), falls dieser gültig wäre. */
      readonly suggestion?: string;
    };

const UMLAUTS: Readonly<Record<string, string>> = {
  Ä: 'AE',
  Ö: 'OE',
  Ü: 'UE',
  ä: 'AE',
  ö: 'OE',
  ü: 'UE',
  ß: 'SS',
};

/** Großschreibung und Umlaut-Umschrift (Ä→AE, ß→SS); entfernt umgebende Leerzeichen. */
export function normalizeStructureCode(code: string): string {
  let out = '';
  for (const ch of code.trim()) out += UMLAUTS[ch] ?? ch.toUpperCase();
  return out;
}

const codeRe = new RegExp(StructureLimits.codePattern);

function reasonKey(reason: string): string {
  return `rules.structure.${reason}`;
}

/**
 * Prüft einen Segmentcode (ohne Präfix). Regeln: nicht leer, höchstens 16 Zeichen, nur
 * Großbuchstaben A–Z und Ziffern, erstes Zeichen ein Buchstabe. Bei Verstoß liefert die Funktion
 * einen Grund (i18n `rules.structure.<reason>`) und, wenn sinnvoll, einen Vorschlag.
 * Für Produkt (`-`) wird zusätzlich auf leicht verwechselbare Buchstaben I und O hingewiesen
 * (Hinweis, kein Fehler: Verwechslung mit 1 und 0 ist Praxisregel, die Norm ist hier nicht belegt).
 */
export function validateStructureCode(
  code: string,
  aspect: DesignationAspect,
): StructureCodeValidation {
  const fail = (reason: StructureCodeErrorReason): StructureCodeValidation => {
    const normalized = normalizeStructureCode(code);
    const base = { ok: false as const, reason, messageKey: reasonKey(reason) };
    return normalized !== code && validateStructureCode(normalized, aspect).ok
      ? { ...base, suggestion: normalized }
      : base;
  };
  if (code.length === 0) return fail('empty');
  if (/[ÄÖÜäöüß]/.test(code)) return fail('umlaut');
  if (/[a-z]/.test(code)) return fail('lowercase');
  if (code.length > StructureLimits.codeMaxLength) return fail('tooLong');
  if (!codeRe.test(code)) return fail('invalidChar');
  if (!/^[A-Z]/.test(code)) return fail('mustStartWithLetter');
  if (aspect === 'product' && /[IO]/.test(code)) {
    return {
      ok: true,
      hint: { reason: 'ambiguousLetter', messageKey: reasonKey('ambiguousLetter') },
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Mehrstufige Kennzeichen formatieren / parsen
// ---------------------------------------------------------------------------

const prefixOf = (aspect: DesignationAspect): string => AspectPrefixes[aspect];

/**
 * Formatiert eine Folge von Segmenten. `repeatPrefix`: jedes Segment mit Präfix (`=A1=M2+S1`);
 * `dotSeparated`: Präfix einmal je zusammenhängender Folge gleichen Aspekts, Segmente durch
 * Punkt getrennt (`=A1.M2+S1`). Die Reihenfolge der Eingabe bleibt erhalten. Prüft nicht.
 */
export function formatDesignation(
  nodes: readonly DesignationNode[],
  style: DesignationStyle,
): string {
  let out = '';
  let prev: DesignationAspect | null = null;
  for (const node of nodes) {
    if (style === 'dotSeparated' && prev === node.aspect) out += `.${node.code}`;
    else out += `${prefixOf(node.aspect)}${node.code}`;
    prev = node.aspect;
  }
  return out;
}

export const DesignationParseReasons = [
  'empty',
  'missingPrefix',
  'emptySegment',
  'misplacedSeparator',
  'tooDeep',
  ...StructureCodeErrorReasons,
] as const;
export type DesignationParseReason = (typeof DesignationParseReasons)[number];

export type DesignationParseResult =
  | { readonly ok: true; readonly nodes: readonly DesignationNode[] }
  | {
      readonly ok: false;
      readonly reason: DesignationParseReason;
      readonly messageKey: string;
      /** Index des fehlerhaften Zeichens im Eingabetext. */
      readonly position: number;
    };

const aspectOfPrefix: Readonly<Record<string, DesignationAspect>> = {
  '=': 'function',
  '+': 'location',
  '-': 'product',
};

/**
 * Liest ein Kennzeichen streng in der angegebenen Schreibweise. `repeatPrefix` erlaubt keinen
 * Punkt, `dotSeparated` keine unmittelbar wiederholten Präfixe desselben Aspekts (`=A1=M2`).
 * Segmente werden mit `validateStructureCode` geprüft (keine automatische Korrektur).
 * Je Aspekt sind höchstens `StructureLimits.maxDepth` Ebenen erlaubt.
 */
export function parseDesignation(text: string, style: DesignationStyle): DesignationParseResult {
  const fail = (reason: DesignationParseReason, position: number): DesignationParseResult => ({
    ok: false,
    reason,
    messageKey: reasonKey(reason),
    position,
  });
  if (text.length === 0) return fail('empty', 0);
  const nodes: DesignationNode[] = [];
  const depth: Record<DesignationAspect, number> = { function: 0, location: 0, product: 0 };
  let i = 0;
  let current: DesignationAspect | null = null;
  while (i < text.length) {
    const ch = text.charAt(i);
    let aspect: DesignationAspect;
    if (ch === '.') {
      if (style !== 'dotSeparated' || current === null) return fail('misplacedSeparator', i);
      aspect = current;
    } else {
      const a = aspectOfPrefix[ch];
      if (a === undefined) return fail(i === 0 ? 'missingPrefix' : 'invalidChar', i);
      if (style === 'dotSeparated' && a === current) return fail('misplacedSeparator', i);
      aspect = a;
    }
    const start = i + 1;
    let end = start;
    while (end < text.length && !'=+-.'.includes(text.charAt(end))) end++;
    const code = text.slice(start, end);
    if (code.length === 0) return fail('emptySegment', i);
    const v = validateStructureCode(code, aspect);
    if (!v.ok) return fail(v.reason, start);
    if (++depth[aspect] > StructureLimits.maxDepth) return fail('tooDeep', i);
    nodes.push({ aspect, code });
    current = aspect;
    i = end;
  }
  return { ok: true, nodes };
}

// ---------------------------------------------------------------------------
// Seitenkennzeichnung
// ---------------------------------------------------------------------------

/**
 * Seitenkennzeichnung: Funktionskette, Ortskette, `/`, Seitennummer, z. B. `=A1=M2+S1/3`
 * (Quelle der Schreibweise: gängige Praxis nach IEC 81346 / IEC 61082). Ohne Struktur nur `/3`.
 */
export function formatPageDesignation(
  functionChain: readonly string[],
  locationChain: readonly string[],
  pageNumber: number,
  style: DesignationStyle,
): string {
  const nodes: DesignationNode[] = [
    ...functionChain.map((code): DesignationNode => ({ aspect: 'function', code })),
    ...locationChain.map((code): DesignationNode => ({ aspect: 'location', code })),
  ];
  return `${formatDesignation(nodes, style)}/${pageNumber}`;
}

export type PageDesignationParseResult =
  | {
      readonly ok: true;
      readonly functionChain: readonly string[];
      readonly locationChain: readonly string[];
      readonly pageNumber: number;
    }
  | {
      readonly ok: false;
      readonly reason: DesignationParseReason | 'invalidPageNumber';
      readonly messageKey: string;
      readonly position: number;
    };

/** Gegenstück zu `formatPageDesignation`. Produkt-Segmente sind auf Seiten nicht erlaubt. */
export function parsePageDesignation(
  text: string,
  style: DesignationStyle,
): PageDesignationParseResult {
  const slash = text.lastIndexOf('/');
  const failAt = (
    reason: DesignationParseReason | 'invalidPageNumber',
    position: number,
  ): PageDesignationParseResult => ({ ok: false, reason, messageKey: reasonKey(reason), position });
  if (slash < 0 || !/^[1-9][0-9]{0,4}$/.test(text.slice(slash + 1))) {
    return failAt('invalidPageNumber', Math.max(slash + 1, 0));
  }
  const head = text.slice(0, slash);
  const parsed =
    head.length === 0 ? { ok: true as const, nodes: [] } : parseDesignation(head, style);
  if (!parsed.ok) return parsed;
  const fn: string[] = [];
  const loc: string[] = [];
  for (const n of parsed.nodes) {
    if (n.aspect === 'function') fn.push(n.code);
    else if (n.aspect === 'location') loc.push(n.code);
    else return failAt('invalidChar', head.indexOf('-'));
  }
  return {
    ok: true,
    functionChain: fn,
    locationChain: loc,
    pageNumber: Number(text.slice(slash + 1)),
  };
}

/** Natürlicher Sortierschlüssel eines Segments: Ziffernfolgen werden auf feste Länge aufgefüllt. */
function segmentKey(code: string): string {
  return code.replace(/[0-9]+/g, (d) => d.padStart(StructureLimits.codeMaxLength, '0'));
}

function chainKey(chain: readonly string[]): string {
  // \u0001 trennt Segmente, \u0000 beendet die Kette: kürzere Ketten sortieren vor ihren Unterebenen.
  return `${chain.map(segmentKey).join('\u0001')}\u0000`;
}

/**
 * Sortierschlüssel für den Seitenbaum: erst Funktionskette, dann Ortskette, dann Seitennummer;
 * natürliche Zahlenreihenfolge (`A2` vor `A10`). Vergleich per `<` / `localeCompare` ist nicht nötig,
 * der Schlüssel ist für einfachen Zeichenkettenvergleich (`a < b`) gedacht.
 */
export function pageSortKey(
  functionChain: readonly string[],
  locationChain: readonly string[],
  pageNumber: number,
): string {
  return `${chainKey(functionChain)}${chainKey(locationChain)}${String(pageNumber).padStart(8, '0')}`;
}

/** Vergleichsfunktion für `Array.prototype.sort` auf Basis von `pageSortKey`. */
export function comparePageKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
