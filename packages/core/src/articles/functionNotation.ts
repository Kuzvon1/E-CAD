import {
  ArticleFunctionLimits as Limits,
  type ArticleFunction,
  type FormatFunctionNotation,
  type FunctionNotationError,
  type FunctionNotationErrorReason,
  type ParseFunctionNotation,
} from '../contracts/articleFunctions';
import { ContactCircuits, type ContactCircuit } from '../contracts/crossReference';
import {
  ContactKinds,
  FunctionKinds,
  type ContactKind,
  type FunctionKind,
} from '../contracts/device';
import { ContactCircuitRules } from '../rules/contactPoles';
import { FunctionDefinitions } from '../rules/functionDefinitions';

/**
 * Kurzschreibweise der Funktionen (Contracts `ParseFunctionNotation`/`FormatFunctionNotation`, ADR 0088).
 *
 * Der Leser geht einmal von links nach rechts über den Text. Normalisiert (NFC) wird je Stück, nicht die ganze Zelle,
 * damit `position` immer eine Stelle im Text des Anwenders ist. Wechsler bleiben in der üblichen Schreibweise
 * 11/12/14; umgesetzt wird hier nichts.
 */

/** Was ein Wort bedeutet. `each`: je Pol eine Funktion, sonst alle Pole zusammen eine. */
interface Meaning {
  readonly kind: FunctionKind;
  readonly contactKind: ContactKind | null;
  readonly circuit: ContactCircuit | null;
  readonly each: boolean;
}

interface Word extends Meaning {
  /** Schreibweise des Schreibers je Sprache; der Leser nimmt immer alle. */
  readonly de: string;
  readonly en: string;
  readonly also: readonly string[];
}

const contact = (
  de: string,
  en: string,
  kind: FunctionKind,
  contactKind: ContactKind,
  also: readonly string[] = [],
): Word => ({ de, en, also, kind, contactKind, circuit: 'auxiliary', each: true });
const mainPath = (de: string, en: string, kind: FunctionKind): Word => ({
  de,
  en,
  also: [],
  kind,
  contactKind: 'NO',
  circuit: 'main',
  each: false,
});
const other = (de: string, en: string, kind: FunctionKind): Word => ({
  de,
  en,
  also: [],
  kind,
  contactKind: null,
  circuit: null,
  each: false,
});

/** Nur ergänzen, nie umdeuten: Die Wörter stehen in Tabellen der Anwender. */
const Words: readonly Word[] = [
  contact('S', 'NO', 'contactNO', 'NO'),
  contact('Ö', 'NC', 'contactNC', 'NC', ['OE']),
  contact('W', 'CO', 'contactCO', 'CO'),
  contact('SV', 'NOD', 'contactNOOnDelay', 'NO'),
  contact('ÖV', 'NCD', 'contactNCOnDelay', 'NC'),
  contact('SR', 'NOR', 'contactNOOffDelay', 'NO'),
  contact('ÖR', 'NCR', 'contactNCOffDelay', 'NC'),
  contact('SF', 'NOE', 'contactNOEarly', 'NO'),
  contact('ÖS', 'NCL', 'contactNCLate', 'NC'),
  contact('ÜS', 'OLNO', 'thermalContactNO', 'NO'),
  contact('ÜÖ', 'OLNC', 'thermalContactNC', 'NC'),
  contact('TS', 'PBNO', 'pushbuttonNO', 'NO'),
  contact('TÖ', 'PBNC', 'pushbuttonNC', 'NC'),
  contact('NotHalt', 'EStop', 'emergencyStop', 'NC'),
  mainPath('Haupt', 'Main', 'powerContactNO'),
  mainPath('Motorschutz', 'MotorProtector', 'motorProtectiveSwitch'),
  mainPath('Überlast', 'Overload', 'overloadRelay'),
  mainPath('LS', 'Breaker', 'circuitBreaker'),
  mainPath('FI', 'RCD', 'residualCurrentDevice'),
  mainPath('FILS', 'RCBO', 'residualCurrentBreakerOvercurrent'),
  other('Sicherung', 'Fuse', 'fuse'),
  other('Spule', 'Coil', 'coil'),
  other('Schützspule', 'ContactorCoil', 'contactorCoil'),
  other('Relaisspule', 'RelayCoil', 'relayCoil'),
  other('Leuchte', 'Lamp', 'lamp'),
  other('Netzteil', 'PSU', 'powerSupply'),
];

// `Map` statt Objekt: fremde Wörter wie `__proto__` treffen nichts.
const byWord: ReadonlyMap<string, Word> = new Map(
  Words.flatMap((w) => [w.de, w.en, ...w.also].map((s) => [s.toLowerCase(), w] as const)),
);
const meaningKey = (f: Omit<Meaning, 'each'>): string =>
  `${f.kind} ${String(f.contactKind)} ${String(f.circuit)}`;
const byMeaning: ReadonlyMap<string, Word> = new Map(Words.map((w) => [meaningKey(w), w]));

const lowerMap = <T extends string>(values: readonly T[]): ReadonlyMap<string, T> =>
  new Map(values.map((v) => [v.toLowerCase(), v]));
const kindByName = lowerMap(FunctionKinds);
const contactKindByName = lowerMap(ContactKinds);
const circuitByName = lowerMap(ContactCircuits);

/** Kontaktart und Stromkreis, die `@…` ohne Klammer bedeutet. */
function tableContact(kind: FunctionKind): Pick<Meaning, 'contactKind' | 'circuit'> {
  const contactKind = FunctionDefinitions[kind].contactKind;
  const circuit = ContactCircuitRules[kind].circuit;
  return contactKind === null || circuit === null
    ? { contactKind: null, circuit: null }
    : { contactKind, circuit };
}

/** `@art`, `@art(NO,main)` oder `@art(-)` = ausdrücklich ohne Kontaktart. */
function readGeneral(word: string): Meaning | null {
  const open = word.indexOf('(');
  const kind = kindByName.get(word.slice(1, open < 0 ? undefined : open).toLowerCase());
  if (kind === undefined) return null;
  if (open < 0) return { kind, ...tableContact(kind), each: false };
  if (!word.endsWith(')')) return null;
  const inner = word.slice(open + 1, -1).toLowerCase();
  if (inner === '-') return { kind, contactKind: null, circuit: null, each: false };
  const comma = inner.indexOf(',');
  const contactKind = contactKindByName.get(inner.slice(0, comma < 0 ? 0 : comma));
  const circuit = circuitByName.get(inner.slice(comma + 1));
  if (contactKind === undefined || circuit === undefined) return null;
  return { kind, contactKind, circuit, each: false };
}

const readWord = (raw: string): Meaning | null => {
  const word = raw.normalize('NFC');
  return word.startsWith('@') ? readGeneral(word) : (byWord.get(word.toLowerCase()) ?? null);
};

// ---------------------------------------------------------------------------
// Leser
// ---------------------------------------------------------------------------

const FoundMaxLength = 40;
const NamePattern = new RegExp(Limits.namePattern);
const Space = /\s/;
const isLineBreak = (c: string): boolean => c === '\n' || c === '\r';
const isControl = (c: string): boolean => c < ' ' || c === '\u007f';

/** Kürzt für die Meldung, ohne ein Zeichen aus zwei Einheiten zu zerschneiden. */
function clip(piece: string): string {
  if (piece.length <= FoundMaxLength) return piece;
  const last = piece.charCodeAt(FoundMaxLength - 1);
  return piece.slice(0, last >= 0xd800 && last <= 0xdbff ? FoundMaxLength - 1 : FoundMaxLength);
}

class NotationFailure extends Error {
  readonly error: FunctionNotationError;
  constructor(reason: FunctionNotationErrorReason, index: number, found: string) {
    super(reason);
    this.error = { reason, position: index + 1, found: clip(found) };
  }
}

interface Token {
  readonly text: string;
  readonly at: number;
}

function readCell(text: string): readonly ArticleFunction[] {
  const end = text.length;
  const functions: ArticleFunction[] = [];
  let i = 0;
  let nameTotal = 0;

  const skipSpace = (lineBreaks: boolean): void => {
    while (i < end) {
      const c = text.charAt(i);
      if (!Space.test(c) || (!lineBreaks && isLineBreak(c))) return;
      i++;
    }
  };
  /** Zusammenhängendes Stück bis Leerraum, `;` oder `"`. */
  const readToken = (): Token => {
    const at = i;
    while (i < end) {
      const c = text.charAt(i);
      if (c === ';' || c === '"' || Space.test(c)) break;
      i++;
    }
    return { text: text.slice(at, i), at };
  };
  /** Stück für eine Meldung an Stelle `at`, mindestens ein Zeichen. */
  const pieceAt = (at: number): string => {
    let e = at + 1;
    while (e < end && e < at + FoundMaxLength) {
      const c = text.charAt(e);
      if (c === ';' || Space.test(c)) break;
      e++;
    }
    return text.slice(at, e);
  };

  const readPole = (token: Token, meaning: Meaning, seen: Set<string>): string[] => {
    const parts = token.text.split('/');
    if (parts.includes('')) throw new NotationFailure('invalidName', token.at, token.text);
    const { contactKind } = meaning;
    if (contactKind !== null && parts.length !== (contactKind === 'CO' ? 3 : 2)) {
      throw new NotationFailure('wrongNameCount', token.at, token.text);
    }
    let at = token.at;
    return parts.map((raw, index) => {
      const name = raw.normalize('NFC');
      if (!NamePattern.test(name)) throw new NotationFailure('invalidName', at, raw);
      if (seen.has(name)) throw new NotationFailure('duplicateName', at, raw);
      nameTotal++;
      if (index >= Limits.maxNamesPerPole || nameTotal > Limits.maxNames) {
        throw new NotationFailure('tooMany', at, raw);
      }
      seen.add(name);
      at += raw.length + 1;
      return name;
    });
  };

  const readText = (): string => {
    const at = i;
    i++;
    while (i < end && text.charAt(i) !== '"') {
      const c = text.charAt(i);
      if (isLineBreak(c)) break;
      if (isControl(c)) throw new NotationFailure('unexpectedText', i, c);
      i++;
    }
    if (text.charAt(i) !== '"') throw new NotationFailure('unclosedText', at, text.slice(at, i));
    i++;
    const quoted = text.slice(at, i);
    const content = quoted.slice(1, -1).normalize('NFC');
    if (content.trim() === '') throw new NotationFailure('unexpectedText', at, quoted);
    if (content.length > Limits.textMaxLength) {
      throw new NotationFailure('textTooLong', at, quoted);
    }
    return content;
  };

  const readEntry = (): void => {
    const word = readToken();
    const meaning = word.text === '' ? null : readWord(word.text);
    if (meaning === null) {
      const found = word.text === '' ? pieceAt(word.at) : word.text;
      throw new NotationFailure('unknownKeyword', word.at, found);
    }
    const { kind, contactKind, circuit, each } = meaning;
    if (functions.length >= Limits.maxFunctions) {
      throw new NotationFailure('tooMany', word.at, word.text);
    }
    const poles: string[][] = [];
    let seen = new Set<string>();
    let label: string | undefined;
    for (;;) {
      const before = i;
      skipSpace(false);
      const c = text.charAt(i);
      if (i >= end || c === ';' || isLineBreak(c)) break;
      if (label !== undefined) throw new NotationFailure('unexpectedText', i, pieceAt(i));
      if (c === '"') {
        if (poles.length === 0) break;
        // Teile sind durch Leerzeichen getrennt.
        if (i === before) throw new NotationFailure('unexpectedText', i, pieceAt(i));
        label = readText();
        continue;
      }
      const token = readToken();
      if (each) seen = new Set();
      const max = each ? Limits.maxFunctions - functions.length : Limits.maxPoles;
      if (poles.length >= max) throw new NotationFailure('tooMany', token.at, token.text);
      poles.push(readPole(token, meaning, seen));
    }
    if (poles.length === 0) throw new NotationFailure('missingNames', word.at, word.text);
    const tail = label === undefined ? {} : { text: label };
    for (const group of each ? poles.map((p) => [p]) : [poles]) {
      functions.push({ kind, contactKind, circuit, poles: group, ...tail });
    }
  };

  for (;;) {
    // Zeilenumbrüche dürfen sich häufen (`\r\n`, Leerzeilen, Umbruch hinter `;`), Semikolons nicht.
    skipSpace(true);
    if (i >= end) return functions;
    if (text.charAt(i) === ';') throw new NotationFailure('unexpectedText', i, ';');
    readEntry();
    // `readEntry` endet am Textende, an `;` oder am Zeilenumbruch.
    if (i < end) i++;
  }
}

export const parseFunctionNotation: ParseFunctionNotation = (text) => {
  const cell = text.trim();
  if (cell === '') return { ok: true, functions: null };
  if (cell === '-') return { ok: true, functions: [] };
  const start = text.length - text.trimStart().length;
  const max = Limits.notationMaxLength;
  if (cell.length > max) {
    return {
      ok: false,
      error: {
        reason: 'tooMany',
        position: start + max + 1,
        found: clip(cell.slice(max, max + FoundMaxLength + 1)),
      },
    };
  }
  try {
    return { ok: true, functions: readCell(text.trimEnd()) };
  } catch (e) {
    if (e instanceof NotationFailure) return { ok: false, error: e.error };
    throw e;
  }
};

// ---------------------------------------------------------------------------
// Schreiber
// ---------------------------------------------------------------------------

function generalWord(f: ArticleFunction): string {
  const table = tableContact(f.kind);
  if (f.contactKind === table.contactKind && f.circuit === table.circuit) return `@${f.kind}`;
  return f.contactKind === null || f.circuit === null
    ? `@${f.kind}(-)`
    : `@${f.kind}(${f.contactKind},${f.circuit})`;
}

export const formatFunctionNotation: FormatFunctionNotation = (functions, language) => {
  if (functions.length === 0) return '-';
  const entries: string[] = [];
  /** Wort des letzten Eintrags, solange ein weiterer Kontakt angehängt werden darf. */
  let open: Word | null = null;
  for (const f of functions) {
    const known = byMeaning.get(meaningKey(f));
    const word = known !== undefined && (!known.each || f.poles.length === 1) ? known : null;
    const poles = f.poles.map((names) => names.join('/')).join(' ');
    // Gleiche Kontakte hintereinander: `S 13/14 23/24`. Mit Text nicht, er stünde sonst scheinbar nur beim letzten.
    if (word !== null && word === open && f.text === undefined) {
      entries.push(`${entries.pop() ?? ''} ${poles}`);
      continue;
    }
    const text = f.text === undefined ? '' : ` "${f.text}"`;
    entries.push(`${word === null ? generalWord(f) : word[language]} ${poles}${text}`);
    open = word !== null && word.each && f.text === undefined ? word : null;
  }
  return entries.join('; ');
};
