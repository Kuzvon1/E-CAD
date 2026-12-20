import { WireLimits, WireNumberTemplateTokens } from '../contracts/wiring';
import type {
  FormatWireNumber,
  ValidateWireNumberTemplate,
  WireNumberGroupKey,
  WireNumberTemplateToken,
  WireNumberTokenValues,
} from '../contracts/wiring';
import { err, ok } from '../result';

/**
 * Nummernvorlage für Leitungsnummern (ADR 0021). Platzhalter in geschweiften Klammern, z. B.
 * `{pageNumber}.{counter}`. Geschweifte Klammern sind reserviert (keine Maskierung); alles andere ist
 * Literaltext. Eigene Festlegung, keine Normvorgabe (Leitungsnummerierung ist Projektkonvention).
 */

export const WireNumberTemplateLimits = {
  minLength: 1,
  maxLength: 64,
  counterMax: 999_999,
  digitsMax: 6,
} as const;

export const WireNumberTemplateErrorReasons = [
  'empty',
  'tooLong',
  'invalidChar',
  'unclosedBrace',
  'unmatchedBrace',
  'unknownToken',
  'missingCounter',
  'duplicateCounter',
  'resultTooLong',
] as const;
export type WireNumberTemplateErrorReason = (typeof WireNumberTemplateErrorReasons)[number];

/** i18n-Schlüssel je Grund (statisch ausgeschrieben, damit der Paritätstest sie findet). */
export const WireNumberTemplateErrorKeys: Readonly<Record<WireNumberTemplateErrorReason, string>> =
  {
    empty: 'rules.wireNumber.empty',
    tooLong: 'rules.wireNumber.tooLong',
    invalidChar: 'rules.wireNumber.invalidChar',
    unclosedBrace: 'rules.wireNumber.unclosedBrace',
    unmatchedBrace: 'rules.wireNumber.unmatchedBrace',
    unknownToken: 'rules.wireNumber.unknownToken',
    missingCounter: 'rules.wireNumber.missingCounter',
    duplicateCounter: 'rules.wireNumber.duplicateCounter',
    resultTooLong: 'rules.wireNumber.resultTooLong',
  };

type Part =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'token'; readonly token: WireNumberTemplateToken };

type ParseResult =
  | { readonly ok: true; readonly parts: readonly Part[] }
  | {
      readonly ok: false;
      readonly reason: WireNumberTemplateErrorReason;
      readonly position: number;
      readonly token?: string;
    };

const tokenSet: ReadonlySet<string> = new Set(WireNumberTemplateTokens);
const isToken = (s: string): s is WireNumberTemplateToken => tokenSet.has(s);

/** Zerlegt die Vorlage streng (Grundlage für Prüfung und Formatierung). */
function parseTemplate(template: string): ParseResult {
  const parts: Part[] = [];
  let text = '';
  let i = 0;
  while (i < template.length) {
    const ch = template.charAt(i);
    if (ch === '}') return { ok: false, reason: 'unmatchedBrace', position: i };
    if (ch !== '{') {
      text += ch;
      i++;
      continue;
    }
    const close = template.indexOf('}', i + 1);
    const nextOpen = template.indexOf('{', i + 1);
    if (close < 0 || (nextOpen >= 0 && nextOpen < close)) {
      return { ok: false, reason: 'unclosedBrace', position: i };
    }
    const name = template.slice(i + 1, close);
    if (!isToken(name)) return { ok: false, reason: 'unknownToken', position: i, token: name };
    if (text.length > 0) parts.push({ type: 'text', text });
    text = '';
    parts.push({ type: 'token', token: name });
    i = close + 1;
  }
  if (text.length > 0) parts.push({ type: 'text', text });
  return { ok: true, parts };
}

const parseCache = new Map<string, ParseResult>();

function parseCached(template: string): ParseResult {
  let r = parseCache.get(template);
  if (r === undefined) {
    r = parseTemplate(template);
    if (parseCache.size > 256) parseCache.clear();
    parseCache.set(template, r);
  }
  return r;
}

const rejectTemplate = (
  reason: WireNumberTemplateErrorReason,
  position: number,
  token?: string,
): ReturnType<ValidateWireNumberTemplate> =>
  err({
    code: 'VALIDATION_FAILED' as const,
    messageKey: WireNumberTemplateErrorKeys[reason],
    params: { reason, position, ...(token === undefined ? {} : { token }) },
  });

/**
 * Prüft eine Vorlage: 1..64 Zeichen, keine Steuerzeichen (Zeilenumbruch, Tabulator), nur bekannte
 * Platzhalter in geschweiften Klammern, `{counter}` genau einmal, und das kürzestmögliche Ergebnis
 * (Literaltext + eine Zählerstelle, übrige Platzhalter leer) passt in `WireLimits.numberMaxLength`.
 * Fehler: `VALIDATION_FAILED`, `params.reason` (i18n `rules.wireNumber.<reason>`), `params.position`
 * (Zeichenindex) und bei `unknownToken` `params.token`.
 */
export const validateWireNumberTemplate: ValidateWireNumberTemplate = (template) => {
  if (template.length < WireNumberTemplateLimits.minLength) return rejectTemplate('empty', 0);
  if (template.length > WireNumberTemplateLimits.maxLength) {
    return rejectTemplate('tooLong', WireNumberTemplateLimits.maxLength);
  }
  // eslint-disable-next-line no-control-regex
  const ctrl = /[\u0000-\u001f\u007f]/.exec(template);
  if (ctrl !== null) return rejectTemplate('invalidChar', ctrl.index);
  const parsed = parseCached(template);
  if (!parsed.ok) return rejectTemplate(parsed.reason, parsed.position, parsed.token);
  let counters = 0;
  let literal = 0;
  let pos = 0;
  for (const p of parsed.parts) {
    if (p.type === 'text') {
      literal += p.text.length;
      pos += p.text.length;
      continue;
    }
    if (p.token === 'counter' && ++counters > 1) return rejectTemplate('duplicateCounter', pos);
    pos += p.token.length + 2;
  }
  if (counters === 0) return rejectTemplate('missingCounter', 0);
  if (literal + 1 > WireLimits.numberMaxLength) return rejectTemplate('resultTooLong', 0);
  return ok(undefined);
};

/** Zähler mit Mindeststellen (führende Nullen). Negative/gebrochene Werte werden abgeschnitten. */
export function formatWireCounter(counter: number, digits: number): string {
  const n = Math.max(0, Math.trunc(counter));
  const d = Math.min(Math.max(0, Math.trunc(digits)), WireNumberTemplateLimits.digitsMax);
  return String(n).padStart(d, '0');
}

function substitute(
  template: string,
  values: Omit<WireNumberTokenValues, 'counter'>,
  counterText: string,
): string {
  const parsed = parseCached(template);
  // Ungültige Vorlage: Text unverändert zurück (Aufrufer prüft vorher mit validateWireNumberTemplate).
  if (!parsed.ok) return template;
  let out = '';
  for (const p of parsed.parts) {
    if (p.type === 'text') out += p.text;
    else out += p.token === 'counter' ? counterText : values[p.token];
  }
  return out;
}

/**
 * Setzt die Werte in die Vorlage ein; `{counter}` mit `counterDigits` Mindeststellen. Rein.
 * Kürzt NICHT: Lange Werte (z. B. `{page}` mit tiefer Struktur) können `WireLimits.numberMaxLength`
 * überschreiten; der Aufrufer (Nummerierung) prüft das Ergebnis gegen `WireLimits.numberPattern`.
 */
export const formatWireNumber: FormatWireNumber = (settings, values) =>
  substitute(settings.template, values, formatWireCounter(values.counter, settings.counterDigits));

/**
 * Schlüssel der Zählergruppe: Vorlage mit allen Platzhaltern außer `{counter}` eingesetzt; `{counter}`
 * bleibt als Text stehen, z. B. `{pageNumber}.{counter}` auf Seite 3 → `3.{counter}`. Gleicher
 * Schlüssel = gleicher Zähler (ADR 0021). Rein.
 */
export const wireNumberGroupKey: WireNumberGroupKey = (settings, values) =>
  substitute(settings.template, values, '{counter}');
