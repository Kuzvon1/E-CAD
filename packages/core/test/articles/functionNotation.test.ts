/** M14 T3: Kurzschreibweise der Funktionen (ADR 0088), Abnahme 1, 2 und 5. */
import { describe, expect, it } from 'vitest';
import {
  ArticleFunctionLimits as L,
  ArticleFunctionTemplateIds,
  ContactKinds,
  FunctionKinds,
  FunctionNotationErrorReasons,
  formatFunctionNotation,
  getArticleFunctionTemplate,
  parseFunctionNotation,
  validateArticleFunctions,
  type ArticleFunction,
  type Language,
} from '../../src/index';

const Languages: readonly Language[] = ['de', 'en'];

const parse = (text: string): readonly ArticleFunction[] | null => {
  const r = parseFunctionNotation(text);
  if (!r.ok) throw new Error(`${text.slice(0, 80)}: ${JSON.stringify(r.error)}`);
  return r.functions;
};
const failure = (text: string): string => {
  const r = parseFunctionNotation(text);
  return r.ok ? 'ok' : `${r.error.reason} ${String(r.error.position)} ${r.error.found}`;
};
const brief = (text: string): string[] =>
  (parse(text) ?? []).map(
    (f) =>
      `${f.kind} ${String(f.contactKind)} ${String(f.circuit)} ${f.poles.map((p) => p.join('/')).join(' ')}` +
      (f.text === undefined ? '' : ` "${f.text}"`),
  );

describe('Lesen', () => {
  it('Beispiel der Vorgabe; Wechsler bleibt gemeinsam/Öffner/Schließer', () => {
    expect(brief('Spule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22; W 11/12/14')).toEqual([
      'coil null null A1/A2',
      'powerContactNO NO main 1/2 3/4 5/6',
      'contactNO NO auxiliary 13/14',
      'contactNC NC auxiliary 21/22',
      'contactCO CO auxiliary 11/12/14',
    ]);
  });

  it.each([
    ['S', 'NO', 'contactNO NO auxiliary'],
    ['Ö', 'NC', 'contactNC NC auxiliary'],
    ['OE', 'nc', 'contactNC NC auxiliary'],
    ['SV', 'NOD', 'contactNOOnDelay NO auxiliary'],
    ['ÖV', 'NCD', 'contactNCOnDelay NC auxiliary'],
    ['SR', 'NOR', 'contactNOOffDelay NO auxiliary'],
    ['ÖR', 'NCR', 'contactNCOffDelay NC auxiliary'],
    ['SF', 'NOE', 'contactNOEarly NO auxiliary'],
    ['ÖS', 'NCL', 'contactNCLate NC auxiliary'],
    ['ÜS', 'OLNO', 'thermalContactNO NO auxiliary'],
    ['ÜÖ', 'OLNC', 'thermalContactNC NC auxiliary'],
    ['TS', 'PBNO', 'pushbuttonNO NO auxiliary'],
    ['TÖ', 'PBNC', 'pushbuttonNC NC auxiliary'],
    ['NotHalt', 'EStop', 'emergencyStop NC auxiliary'],
    ['Haupt', 'Main', 'powerContactNO NO main'],
    ['Motorschutz', 'MotorProtector', 'motorProtectiveSwitch NO main'],
    ['Überlast', 'Overload', 'overloadRelay NO main'],
    ['LS', 'Breaker', 'circuitBreaker NO main'],
    ['FI', 'RCD', 'residualCurrentDevice NO main'],
    ['FILS', 'RCBO', 'residualCurrentBreakerOvercurrent NO main'],
    ['Sicherung', 'Fuse', 'fuse null null'],
    ['Spule', 'Coil', 'coil null null'],
    ['Schützspule', 'ContactorCoil', 'contactorCoil null null'],
    ['Relaisspule', 'RelayCoil', 'relayCoil null null'],
    ['Leuchte', 'Lamp', 'lamp null null'],
    ['Netzteil', 'PSU', 'powerSupply null null'],
  ])('Wort %s = %s, ohne Rücksicht auf Groß- und Kleinschreibung', (de, en, meaning) => {
    for (const w of [de, en, de.toLowerCase(), en.toUpperCase(), de.normalize('NFD')]) {
      expect(brief(`${w} 1/2`), w).toEqual([`${meaning} 1/2`]);
    }
  });

  it('mehrere Pole: je Wort eine oder mehrere Funktionen', () => {
    expect(brief('S 13/14 23/24 "Meldung"')).toEqual([
      'contactNO NO auxiliary 13/14 "Meldung"',
      'contactNO NO auxiliary 23/24 "Meldung"',
    ]);
    expect(brief('@contactNO 13/14 23/24')).toEqual(['contactNO NO auxiliary 13/14 23/24']);
  });

  it('allgemeine Form', () => {
    expect(brief('@contactNC(NC,main) 1/2')).toEqual(['contactNC NC main 1/2']);
    expect(brief('@CONTACTNC(nc,MAIN) 1/2')).toEqual(['contactNC NC main 1/2']);
    expect(brief('@proximitySensor(-) 1/4/3')).toEqual(['proximitySensor null null 1/4/3']);
    expect(brief('@proximitySensor 13/14')).toEqual(['proximitySensor NO auxiliary 13/14']);
    // Die Tabelle kennt für Schutzschalter keine Kontaktart; dafür gibt es die Wörter.
    expect(brief('@circuitBreaker 1/2')).toEqual(['circuitBreaker null null 1/2']);
    expect(brief('@plcDigitalInput 1 2')).toEqual(['plcDigitalInput null null 1 2']);
  });

  it('Trenner: Zeilenumbrüche aller Art, auch hinter dem Semikolon und am Ende', () => {
    const expected = brief('S 13/14; Ö 21/22');
    for (const s of [';', '\n', '\r\n', '\r', ';\r\n', ' ; ', '\n\n \n']) {
      expect(brief(`S 13/14${s}Ö 21/22`), JSON.stringify(s)).toEqual(expected);
    }
    expect(brief('\u00a0 S\u00a013/14 ;\tÖ 21/22; \r\n')).toEqual(expected);
  });

  it('leer = keine Angabe, - = ausdrücklich keine', () => {
    for (const s of ['', '  ', '\n']) expect(parse(s)).toBeNull();
    for (const s of ['-', ' - ']) expect(parse(s)).toEqual([]);
  });

  it('Text behält Semikolon, Schrägstrich und Leerzeichen; Namen bleiben groß/klein, in NFC', () => {
    expect(brief('S 13/14 " a; b/c "')).toEqual(['contactNO NO auxiliary 13/14 " a; b/c "']);
    expect(brief('Leuchte x1/X1')).toEqual(['lamp null null x1/X1']);
    expect(parse('Leuchte A\u0308/B')?.[0]?.poles).toEqual([['Ä', 'B']]);
  });
});

describe('Fehler: Grund, Stelle ab 1, Stück (Abnahme 2)', () => {
  const many = (n: number, f: (i: number) => string, sep = ' '): string =>
    Array.from({ length: n }, (_, i) => f(i)).join(sep);
  const sixtyFour = `S ${many(64, () => '1/2')}`;
  const cases: readonly (readonly [string, string])[] = [
    ['X 13/14', 'unknownKeyword 1 X'],
    ['S 13/14; Schalter 1/2', 'unknownKeyword 10 Schalter'],
    ['13/14', 'unknownKeyword 1 13/14'],
    ['__proto__ 1/2', 'unknownKeyword 1 __proto__'],
    ['constructor 1/2', 'unknownKeyword 1 constructor'],
    ['@constructor 1/2', 'unknownKeyword 1 @constructor'],
    ['@contactNO(NO) 1/2', 'unknownKeyword 1 @contactNO(NO)'],
    ['@contactNO(NO,main 1/2', 'unknownKeyword 1 @contactNO(NO,main'],
    ['"Text"', 'unknownKeyword 1 "Text"'],
    ['S 13/14; -', 'unknownKeyword 10 -'],
    ['S', 'missingNames 1 S'],
    ['S 13/14; Ö ;', 'missingNames 10 Ö'],
    ['S "Text"', 'missingNames 1 S'],
    ['S 13', 'wrongNameCount 3 13'],
    ['S 13/14 23/24/25', 'wrongNameCount 9 23/24/25'],
    ['W 11/12', 'wrongNameCount 3 11/12'],
    ['S 13/', 'invalidName 3 13/'],
    ['S 13//14', 'invalidName 3 13//14'],
    ['Spule A1/12345678901234567', 'invalidName 10 12345678901234567'],
    ['S 13/1\u00014', 'invalidName 6 1\u00014'],
    // Griechisches Fragezeichen: wird bei der Normalisierung zum Semikolon.
    ['S 13/14\u037e', 'invalidName 6 14\u037e'],
    ['S 13/13', 'duplicateName 6 13'],
    ['Haupt 1/2 3/2', 'duplicateName 13 2'],
    ['S 13/14 "offen', 'unclosedText 9 "offen'],
    ['S 13/14 "offen\nÖ 21/22 "x"', 'unclosedText 9 "offen'],
    [`S 13/14 "${'x'.repeat(61)}"`, `textTooLong 9 "${'x'.repeat(39)}`],
    ['S 13/14 "Text" 23/24', 'unexpectedText 16 23/24'],
    ['S 13/14 "Text"x', 'unexpectedText 15 x'],
    ['S 13/14"Text"', 'unexpectedText 8 "Text"'],
    ['S 13/14 ""', 'unexpectedText 9 ""'],
    ['S 13/14 "a\tb"', 'unexpectedText 11 \t'],
    ['S 13/14;; Ö 21/22', 'unexpectedText 9 ;'],
    [';', 'unexpectedText 1 ;'],
    [`${sixtyFour} 3/4`, `tooMany ${String(sixtyFour.length + 2)} 3/4`],
    [`${sixtyFour}; Spule A1/A2`, `tooMany ${String(sixtyFour.length + 3)} Spule`],
    [`@fuse ${many(17, (i) => String(i + 10))}`, 'tooMany 55 26'],
    [`Netzteil ${many(33, (i) => String(i + 10), '/')}`, 'tooMany 106 42'],
    // 8 Funktionen zu 32 Namen sind genau 256.
    [
      `${many(8, () => `Netzteil ${many(32, (i) => String(i + 10), '/')}`, ';')};Spule A1/A2`,
      'tooMany 847 A1',
    ],
    // Führende Leerzeichen zählen mit, sonst passte die Stelle nicht zur Zelle.
    ['   S 13', 'wrongNameCount 6 13'],
    // Zerlegte Umlaute verschieben die Stelle nicht.
    ['U\u0308S 97/98; X', 'unknownKeyword 12 X'],
    // Der erste Fehler von links.
    ['S 13; X 1/2', 'wrongNameCount 3 13'],
  ];
  it.each(cases)('%j → %s', (text, expected) => {
    expect(failure(text)).toBe(expected);
  });

  it('kürzt das Stück auf 40 Zeichen, ohne ein Zeichen zu zerschneiden', () => {
    expect(failure(`${'x'.repeat(39)}😀y 1/2`)).toBe(`unknownKeyword 1 ${'x'.repeat(39)}`);
    expect(failure(`${'x'.repeat(38)}😀y 1/2`)).toBe(`unknownKeyword 1 ${'x'.repeat(38)}😀`);
  });

  it('jeder Grund kommt vor', () => {
    const seen = new Set(cases.map(([, e]) => e.split(' ')[0]));
    expect([...FunctionNotationErrorReasons].filter((r) => !seen.has(r))).toEqual([]);
  });

  it('das gemeldete Stück steht wirklich an der Stelle', () => {
    for (const [text] of cases) {
      const r = parseFunctionNotation(text);
      if (r.ok) throw new Error(text);
      expect(text.startsWith(r.error.found, r.error.position - 1), text).toBe(true);
      expect(r.error.found.length).toBeGreaterThan(0);
      expect(r.error.found.length).toBeLessThanOrEqual(40);
    }
  });
});

describe('Feindliche Zellen (Abnahme 5)', () => {
  it.each([
    ['tausend Semikolons', ';'.repeat(1_000), 'unexpectedText 1 ;'],
    ['tausend Schrägstriche', `S ${'/'.repeat(1_000)}`, `invalidName 3 ${'/'.repeat(40)}`],
    ['3 999 offene Anführungszeichen', `S ${'"'.repeat(3_997)}`, 'missingNames 1 S'],
    ['4 001 Zeichen', 'x'.repeat(4_001), 'tooMany 4001 x'],
    ['4 000 Zeichen', 'x'.repeat(4_000), `unknownKeyword 1 ${'x'.repeat(40)}`],
    ['tausend Klammern', `@${'('.repeat(1_000)}`, `unknownKeyword 1 @${'('.repeat(39)}`],
  ])('%s', (_name, text, expected) => {
    expect(failure(text)).toBe(expected);
  });

  it('bleibt schnell: 2 000 böse Zellen und eine mit 5 MB', () => {
    const cells = [
      ';'.repeat(4_000),
      'S '.repeat(2_000),
      `S ${'1/'.repeat(1_990)}`,
      `S 13/14 "${'"'.repeat(3_900)}`,
      `S${' '.repeat(3_990)}13`,
      '\n'.repeat(3_990) + 'S',
    ];
    const started = Date.now();
    for (let i = 0; i < 2_000; i++) parseFunctionNotation(cells[i % cells.length] ?? '');
    parseFunctionNotation('S 13/14;'.repeat(650_000));
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe('Schreiben und Umkehrung (Abnahme 1)', () => {
  it('Wörter der Sprache, gleiche Kontakte zusammengefasst', () => {
    const f = getArticleFunctionTemplate('contactor3pNoNc');
    expect(formatFunctionNotation(f, 'de')).toBe(
      'Schützspule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22',
    );
    expect(formatFunctionNotation(f, 'en')).toBe(
      'ContactorCoil A1/A2; Main 1/2 3/4 5/6; NO 13/14; NC 21/22',
    );
    expect(formatFunctionNotation(getArticleFunctionTemplate('relay2Co'), 'de')).toBe(
      'Relaisspule A1/A2; W 11/12/14 21/22/24',
    );
  });

  it('Kontakt mit Text steht allein; zwei Hauptstromsätze bleiben zwei Funktionen', () => {
    for (const s of [
      'S 13/14; S 23/24 "Meldung"; S 33/34 43/44',
      'Haupt 1/2 3/4; Haupt 5/6',
      '@contactNO 13/14 23/24; S 33/34',
      '@contactNC(NC,main) 1/2',
      '@proximitySensor(-) 1/4/3',
    ]) {
      expect(formatFunctionNotation(parse(s) ?? [], 'de')).toBe(s);
    }
  });

  it.each(ArticleFunctionTemplateIds)('Vorlage %s', (id) => {
    const f = getArticleFunctionTemplate(id);
    for (const language of Languages) expect(parse(formatFunctionNotation(f, language))).toEqual(f);
  });

  it('2 000 Zufallslisten in beiden Sprachen, ohne das bevorzugte Schaltzeichen', () => {
    let seed = 20261230;
    const rnd = (n: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    const pick = <T>(list: readonly T[]): T => list[rnd(list.length)] as T;
    const nameChars = Array.from('0123456789ABCLNPEUVWxyz+-.@(),_ÄÖÜß~µ😀');
    const textChars = Array.from('abc ÄÖ;/@-()\u2028😀,.');
    // Zeichen außerhalb der Grundebene zählen zwei Einheiten und dürfen nicht zerschnitten werden.
    const word = (chars: readonly string[], max: number): string => {
      const n = 1 + rnd(max);
      let s = pick(chars.filter((c) => c.length <= max));
      while (s.length < n) {
        const c = pick(chars);
        if (s.length + c.length > max) break;
        s += c;
      }
      return s;
    };
    const text = (): string => {
      const t = word(textChars, L.textMaxLength);
      return t.trim() === '' ? 'x' : t;
    };
    const makeFunction = (): ArticleFunction => {
      const contactKind = pick([null, ...ContactKinds]);
      const used = new Set<string>();
      const name = (): string => {
        for (;;) {
          const n = word(nameChars, pick([2, 2, 3, L.nameMaxLength]));
          if (used.has(n)) continue;
          used.add(n);
          return n;
        }
      };
      const count = contactKind === null ? 1 + rnd(5) : contactKind === 'CO' ? 3 : 2;
      const poles = Array.from({ length: pick([1, 1, 1, 2, 3]) }, () =>
        Array.from({ length: count }, name),
      );
      return {
        kind:
          rnd(2) === 0
            ? pick(['contactNO', 'contactNC', 'contactCO', 'coil'])
            : pick(FunctionKinds),
        contactKind,
        circuit: contactKind === null ? null : pick(['main', 'auxiliary']),
        poles,
        ...(rnd(4) === 0 ? { text: text() } : {}),
        ...(rnd(4) === 0 ? { symbol: { libraryId: 'ecad.iec60617', key: 'contact.no' } } : {}),
      };
    };
    let withWord = 0;
    for (let i = 0; i < 2_000; i++) {
      const checked = validateArticleFunctions(Array.from({ length: rnd(9) }, makeFunction));
      if (!checked.ok) throw new Error(JSON.stringify(checked.error));
      const expected = checked.value.map(({ symbol: _symbol, ...rest }) => rest);
      for (const language of Languages) {
        const s = formatFunctionNotation(checked.value, language);
        if (/(^|; )(S|Ö|W) /.test(s)) withWord++;
        expect(parse(s), s).toEqual(expected);
      }
    }
    // Die Zufallslisten treffen auch die Wörter, nicht nur die allgemeine Form.
    expect(withWord).toBeGreaterThan(200);
  });

  it('jede Funktionsart mit und ohne Kontaktart', () => {
    for (const kind of FunctionKinds) {
      const list: ArticleFunction[] = [
        { kind, contactKind: null, circuit: null, poles: [['1', '2']] },
        { kind, contactKind: 'NO', circuit: 'main', poles: [['1', '2']] },
        { kind, contactKind: 'NC', circuit: 'auxiliary', poles: [['1', '2']] },
      ];
      for (const l of Languages) expect(parse(formatFunctionNotation(list, l)), kind).toEqual(list);
    }
  });
});
