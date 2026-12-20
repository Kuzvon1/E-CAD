import { DeviceLimits, LetterCodeSchemes } from '../contracts/device';
import type {
  DesignationContext,
  DeviceDesignationFormatter,
  FormatDeviceDesignation,
  ParseDeviceDesignation,
  ParsedDeviceDesignation,
  ProductCodeRequest,
  ProposeProductCode,
} from '../contracts/device';
import type { DesignationSettings } from '../contracts/device';
import type { EntityId, StructureNode } from '../contracts/document';
import { err, ok } from '../result';
import { FunctionDefinitions } from './functionDefinitions';
import { formatDesignation, parseDesignation } from './designation';
import type { DesignationNode } from './designation';

/**
 * Betriebsmittelkennzeichnung (Produktcode, Formatieren, Parsen, Auto-BMK). Systematik nach dem
 * Prinzip von IEC 81346-1 (Funktion =, Ort +, Produkt -), eigene Umsetzung in eigenen Worten
 * (docs/adr/0016-bmk-und-auto-bmk.md). Mehrstufige Produktkennzeichen sind in M2 nicht vorgesehen.
 */

// ---------------------------------------------------------------------------
// Produktcode prüfen
// ---------------------------------------------------------------------------

export const ProductCodeErrorReasons = [
  'empty',
  'tooLong',
  'lowercase',
  'umlaut',
  'invalidChar',
  'mustStartWithLetter',
] as const;
export type ProductCodeErrorReason = (typeof ProductCodeErrorReasons)[number];

/**
 * Hinweise (gültig, aber unüblich). HINWEIS-Stufe, weil die Norm dazu keine harte Vorgabe macht:
 * - `noNumber`: nur Buchstaben, keine laufende Nummer (z. B. `K`)
 * - `unusualPattern`: nicht Buchstaben gefolgt von Zahl (z. B. `K1A`, `1K`-ähnliche Mischformen)
 * - `ambiguousLetter`: enthält I oder O (leicht mit 1 und 0 zu verwechseln, Praxisregel)
 */
export const ProductCodeHintReasons = ['noNumber', 'unusualPattern', 'ambiguousLetter'] as const;
export type ProductCodeHintReason = (typeof ProductCodeHintReasons)[number];

export type ProductCodeValidation =
  | {
      readonly ok: true;
      readonly hint?: { readonly reason: ProductCodeHintReason; readonly messageKey: string };
    }
  | {
      readonly ok: false;
      readonly reason: ProductCodeErrorReason;
      /** i18n-Schlüssel `rules.designation.<reason>`. */
      readonly messageKey: string;
    };

const key = (reason: string): string => `rules.designation.${reason}`;
const productRe = new RegExp(DeviceLimits.productCodePattern);

/**
 * Prüft einen Produktcode. Fehler: leer (ein leerer Code bedeutet „nicht gekennzeichnet“ und wird
 * vom Aufrufer nicht geprüft), zu lang, Kleinbuchstaben, Umlaute, Sonderzeichen, erstes Zeichen
 * kein Buchstabe. Üblich: ein oder zwei Buchstaben, gefolgt von einer Zahl (`K1`, `QA12`); alles
 * andere Zulässige liefert einen Hinweis.
 */
export function validateProductCode(code: string): ProductCodeValidation {
  const fail = (reason: ProductCodeErrorReason): ProductCodeValidation => ({
    ok: false,
    reason,
    messageKey: key(reason),
  });
  if (code.length === 0) return fail('empty');
  if (/[ÄÖÜäöüß]/.test(code)) return fail('umlaut');
  if (/[a-z]/.test(code)) return fail('lowercase');
  if (code.length > DeviceLimits.productCodeMaxLength) return fail('tooLong');
  if (!/^[A-Z0-9]+$/.test(code)) return fail('invalidChar');
  if (!productRe.test(code)) return fail('mustStartWithLetter');
  const hint = (reason: ProductCodeHintReason): ProductCodeValidation => ({
    ok: true,
    hint: { reason, messageKey: key(reason) },
  });
  if (/^[A-Z]{1,2}[0-9]+$/.test(code)) {
    return /[IO]/.test(code.replace(/[0-9]+$/, '')) ? hint('ambiguousLetter') : { ok: true };
  }
  if (/^[A-Z]+$/.test(code)) return hint('noNumber');
  return hint('unusualPattern');
}

// ---------------------------------------------------------------------------
// Formatieren
// ---------------------------------------------------------------------------

/** Codes von der Wurzel bis zum Knoten; unbekannte Knoten brechen die Kette ab (defensiv). */
export function structureChainCodes(
  id: EntityId | null,
  nodes: ReadonlyMap<EntityId, StructureNode>,
): readonly string[] {
  const out: string[] = [];
  const seen = new Set<EntityId>();
  let cur = id;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    const n = nodes.get(cur);
    if (n === undefined) break;
    out.push(n.code);
    cur = n.parentId;
  }
  return out.reverse();
}

/**
 * Kennzeichen eines Betriebsmittels, z. B. `=A1+S1-K1`. Modi: `full` (Standard) immer vollständig;
 * `productOnly` nur `-K1`; `differing` lässt Funktion bzw. Ort weg, wenn sie mit `relativeTo`
 * (Struktur der Seite) übereinstimmen; ohne `relativeTo` wie `full`. Hat das Betriebsmittel
 * keinen Funktions- bzw. Ortsbezug, entfällt der Teil. Ohne Produktcode erscheint `-?`.
 */
export const formatDeviceDesignation: FormatDeviceDesignation = (device, nodes, options) => {
  const mode = options.mode ?? 'full';
  const ctx: DesignationContext | undefined = options.relativeTo;
  const list: DesignationNode[] = [];
  if (mode !== 'productOnly') {
    const relative = mode === 'differing' ? ctx : undefined;
    let showFn = true;
    let showLoc = true;
    if (relative !== undefined) {
      showFn = relative.functionNodeId !== device.functionNodeId;
      showLoc = relative.locationNodeId !== device.locationNodeId;
    }
    if (showFn) {
      for (const code of structureChainCodes(device.functionNodeId, nodes))
        list.push({ aspect: 'function', code });
    }
    if (showLoc) {
      for (const code of structureChainCodes(device.locationNodeId, nodes))
        list.push({ aspect: 'location', code });
    }
  }
  const text = formatDesignation(list, options.style);
  return `${text}-${device.productCode === '' ? '?' : device.productCode}`;
};

/** Bindet Knoten, Schreibweise und Anzeigemodus an `formatDeviceDesignation`. */
export function createDeviceDesignationFormatter(
  nodes: ReadonlyMap<EntityId, StructureNode>,
  style: 'repeatPrefix' | 'dotSeparated',
  defaultMode: 'full' | 'differing' | 'productOnly' = 'full',
): DeviceDesignationFormatter {
  return (device, options) =>
    formatDeviceDesignation(device, nodes, {
      style,
      mode: options?.mode ?? defaultMode,
      relativeTo: options?.relativeTo,
    });
}

// ---------------------------------------------------------------------------
// Parsen
// ---------------------------------------------------------------------------

const failParse = (reason: string, position: number): ReturnType<ParseDeviceDesignation> =>
  err({
    code: 'VALIDATION_FAILED' as const,
    messageKey: key(reason),
    params: { reason, position },
  });

/**
 * Liest `=A1+S1-K1`, `-K1` oder `K1` (ohne Präfix gilt der Text als Produktcode). Fehlende
 * Aspekte ergeben leere Listen bzw. leeren Produktcode. Mehr als ein Produktsegment ist in M2
 * nicht erlaubt (`tooDeep`). Fehler: `VALIDATION_FAILED` mit `params.reason` und `params.position`.
 */
export const parseDeviceDesignation: ParseDeviceDesignation = (text, style) => {
  const trimmed = text.trim();
  if (trimmed.length === 0) return failParse('empty', 0);
  const source = /^[=+-]/.test(trimmed) ? trimmed : `-${trimmed}`;
  const shift = source.length - trimmed.length;
  const parsed = parseDesignation(source, style);
  if (!parsed.ok) return failParse(parsed.reason, Math.max(parsed.position - shift, 0));
  const functionCodes: string[] = [];
  const locationCodes: string[] = [];
  const products: string[] = [];
  for (const n of parsed.nodes) {
    if (n.aspect === 'function') functionCodes.push(n.code);
    else if (n.aspect === 'location') locationCodes.push(n.code);
    else products.push(n.code);
  }
  if (products.length > 1) return failParse('tooDeep', 0);
  const value: ParsedDeviceDesignation = {
    functionCodes,
    locationCodes,
    productCode: products[0] ?? '',
  };
  return ok(value);
};

// ---------------------------------------------------------------------------
// Auto-BMK
// ---------------------------------------------------------------------------

/** Schlüssel für `reserved` und Zählbereiche: `functionNodeId|locationNodeId|productCode`. */
export function designationKey(
  functionNodeId: EntityId | null,
  locationNodeId: EntityId | null,
  productCode: string,
): string {
  return `${functionNodeId ?? ''}|${locationNodeId ?? ''}|${productCode}`;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function letterFor(request: ProductCodeRequest, settings: DesignationSettings): string {
  if (request.letterCode !== undefined && request.letterCode.length > 0) return request.letterCode;
  const scheme = LetterCodeSchemes.includes(settings.letterCodeScheme)
    ? settings.letterCodeScheme
    : 'singleLetter';
  return FunctionDefinitions[request.functionKind].letterCodes[scheme];
}

/**
 * Nächster Produktcode (`K3`). Zählt nur Codes der Form Kennbuchstabe + Ziffern (`K1A`, `KF1`
 * zählen für `K` nicht). `structure`: nur Betriebsmittel mit gleicher Funktion und gleichem Ort;
 * `project`: alle. `fillGaps` nimmt die kleinste freie Zahl ab 1, `increment` die höchste + 1.
 * `reserved` (Schlüssel aus `designationKey`) zählt wie vorhandene Betriebsmittel.
 */
export const proposeProductCode: ProposeProductCode = (devices, request, settings, reserved) => {
  const letter = letterFor(request, settings);
  const re = new RegExp(`^${escapeRe(letter)}([0-9]{1,8})$`);
  const sameScope = (fn: EntityId | null, loc: EntityId | null): boolean =>
    settings.numberingScope === 'project' ||
    (fn === request.functionNodeId && loc === request.locationNodeId);
  const used = new Set<number>();
  const take = (code: string): void => {
    const m = re.exec(code);
    const n = m?.[1] === undefined ? 0 : Number(m[1]);
    if (n >= 1) used.add(n);
  };
  for (const d of devices) {
    if (sameScope(d.functionNodeId, d.locationNodeId)) take(d.productCode);
  }
  if (reserved !== undefined) {
    for (const r of reserved) {
      const parts = r.split('|');
      if (parts.length !== 3) continue;
      const fn = parts[0] === '' ? null : (parts[0] ?? null);
      const loc = parts[1] === '' ? null : (parts[1] ?? null);
      if (sameScope(fn, loc)) take(parts[2] ?? '');
    }
  }
  let next = 1;
  if (settings.numbering === 'increment') {
    for (const n of used) if (n >= next) next = n + 1;
  } else {
    while (used.has(next)) next++;
  }
  return `${letter}${next}`;
};

// ---------------------------------------------------------------------------
// Sortierung
// ---------------------------------------------------------------------------

/**
 * Natürlicher Vergleich von Kennzeichen/Produktcodes (`K2` vor `K10`, `=A2` vor `=A10`):
 * Ziffernfolgen werden als Zahl verglichen, der Rest zeichenweise (Codepoint, deterministisch).
 */
export function naturalCompareDesignation(a: string, b: string): number {
  const ta = a.match(/[0-9]+|[^0-9]+/g) ?? [];
  const tb = b.match(/[0-9]+|[^0-9]+/g) ?? [];
  const n = Math.min(ta.length, tb.length);
  for (let i = 0; i < n; i++) {
    const x = ta[i] ?? '';
    const y = tb[i] ?? '';
    const dx = /^[0-9]/.test(x);
    const dy = /^[0-9]/.test(y);
    if (dx && dy) {
      const nx = x.replace(/^0+(?=[0-9])/, '');
      const ny = y.replace(/^0+(?=[0-9])/, '');
      if (nx.length !== ny.length) return nx.length < ny.length ? -1 : 1;
      if (nx !== ny) return nx < ny ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  if (ta.length !== tb.length) return ta.length < tb.length ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}
