import {
  formatFunctionNotation,
  getArticleFunctionTemplate,
  parseFunctionNotation,
} from '@ecad/core';
import { ArticleFunctionTemplateIds, type ArticleFunction } from '@ecad/core/contracts';
import { createSymbolCatalog } from '@ecad/symbols';
import { describe, expect, it } from 'vitest';
import {
  EmptyFunctionsForm,
  applyNotation,
  changeoverTypos,
  formToFunctions,
  functionsToForm,
  insertFunctions,
  moveRow,
  newRow,
  notationOf,
  withContactKind,
  withKind,
  type FunctionsForm,
} from './functionForm';
import { fittingSymbols, namedSymbols } from './functionSymbols';

const parse = (text: string): readonly ArticleFunction[] => {
  const r = parseFunctionNotation(text);
  if (!r.ok || r.functions === null) throw new Error(text);
  return r.functions;
};
const saved = (form: FunctionsForm) => {
  const r = formToFunctions(form, 'de');
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.functions;
};
const at = <T>(list: readonly T[], i: number): T => {
  const x = list[i];
  if (x === undefined) throw new Error(`kein Eintrag ${String(i)}`);
  return x;
};

describe('Funktionen im Formular', () => {
  it('jede Vorlage übersteht Tabelle und Kurzschreibweise unverändert', () => {
    for (const id of ArticleFunctionTemplateIds) {
      const functions = getArticleFunctionTemplate(id);
      const form = functionsToForm(functions);
      expect(saved(form), id).toEqual(functions);
      expect(saved(applyNotation(EmptyFunctionsForm, notationOf(form, 'en'))), id).toEqual(
        functions,
      );
    }
  });

  it('„nicht erfasst“, „hat keine“ und gefüllt sind verschieden, der Wechsel verliert keine Zeile', () => {
    expect(saved(functionsToForm(undefined))).toBeUndefined();
    expect(saved(functionsToForm([]))).toEqual([]);
    const form = functionsToForm(parse('S 13/14'));
    const off: FunctionsForm = { ...form, mode: 'none' };
    expect(saved(off)).toEqual([]);
    expect(saved({ ...off, mode: 'recorded' })).toEqual(parse('S 13/14'));
  });

  it('„erfasst“ ohne Zeile ist ein Fehler, keine stille Umdeutung', () => {
    expect(formToFunctions({ mode: 'recorded', rows: [], draft: null }, 'de')).toEqual({
      ok: false,
      error: { reason: 'empty' },
    });
  });

  it('Fehler in der Tabelle nennen die Stelle in der Kurzschreibweise', () => {
    const form = functionsToForm(parse('S 13/14; W 11/12/14'));
    const rows = form.rows.map((r, i) => (i === 1 ? { ...r, poles: '11/12' } : r));
    expect(formToFunctions({ ...form, rows }, 'de')).toMatchObject({
      ok: false,
      error: { reason: 'notation', error: { reason: 'wrongNameCount', position: 12 } },
    });
  });

  it.each(['13/14;', '13/14"x"', ''])('ungültige Anschlüsse werden abgelehnt: %j', (poles) => {
    const form: FunctionsForm = { mode: 'recorded', rows: [{ ...newRow(), poles }], draft: null };
    expect(formToFunctions(form, 'de').ok).toBe(false);
  });

  it('fehlerhafte Kurzschreibweise lässt die Tabelle stehen und sperrt das Speichern', () => {
    const before = functionsToForm(parse('S 13/14'));
    const next = applyNotation(before, 'S 13/14; W 11');
    expect(next.rows).toBe(before.rows);
    expect(formToFunctions(next, 'de')).toMatchObject({ ok: false, error: { reason: 'notation' } });
  });

  it('Kurzschreibweise: leer = nicht erfasst, „-“ = hat keine', () => {
    const before = functionsToForm(parse('S 13/14'));
    expect(saved(applyNotation(before, ' '))).toBeUndefined();
    expect(saved(applyNotation(before, '-'))).toEqual([]);
  });

  it('das bevorzugte Schaltzeichen überlebt die Kurzschreibweise', () => {
    const symbol = { libraryId: 'iec60617', key: 'push.no' };
    const [a, b, c] = parse('S 13/14 23/24; Ö 31/32');
    const list = [at([a], 0), { ...at([b], 0), symbol }, at([c], 0)] as ArticleFunction[];
    const before = functionsToForm(list);
    const after = (text: string) => saved(applyNotation(before, text));
    // unverändert, verschoben, umbenannt an derselben Stelle
    expect(after('S 13/14 23/24; Ö 31/32')).toEqual(list);
    expect(after('S 23/24 13/14')?.map((f) => f.symbol)).toEqual([symbol, undefined]);
    expect(after('S 13/14 43/44; Ö 31/32')?.map((f) => f.symbol)).toEqual([
      undefined,
      symbol,
      undefined,
    ]);
    // andere Art: das Schaltzeichen passt nicht mehr
    expect(after('S 13/14; Ö 23/24')?.map((f) => f.symbol)).toEqual([undefined, undefined]);
  });

  it('Vorlage ersetzt oder hängt an', () => {
    const form = functionsToForm(parse('Spule A1/A2'));
    const block = getArticleFunctionTemplate('auxBlock2No');
    expect(saved(insertFunctions(form, block, 'append'))).toEqual([
      ...parse('Spule A1/A2'),
      ...block,
    ]);
    expect(saved(insertFunctions(form, block, 'replace'))).toEqual(block);
  });

  it('Reihenfolge: am Rand geschieht nichts', () => {
    const { rows } = functionsToForm(parse('S 13/14 23/24'));
    expect(moveRow(rows, 0, -1)).toBe(rows);
    expect(moveRow(rows, 1, 1)).toBe(rows);
    expect(moveRow(rows, 0, 1).map((r) => r.poles)).toEqual(['23/24', '13/14']);
  });

  it('Funktionsart setzt übliche Kontaktart und Stromkreis; ohne Kontaktart kein Stromkreis', () => {
    expect(withKind(newRow(), 'powerContactNO')).toMatchObject({
      contactKind: 'NO',
      circuit: 'main',
    });
    expect(withKind(newRow(), 'coil')).toMatchObject({ contactKind: null, circuit: null });
    expect(withContactKind(newRow(), null)).toMatchObject({ contactKind: null, circuit: null });
    expect(withContactKind(withKind(newRow(), 'coil'), 'CO')).toMatchObject({
      circuit: 'auxiliary',
    });
  });
});

describe('fittingSymbols', () => {
  const catalog = createSymbolCatalog();
  it('bietet nur Schaltzeichen gleicher Kontaktart, gleiche Funktionsart zuerst', () => {
    const keys = fittingSymbols(at(parse('S 13/14'), 0), catalog).map((o) => o.definition.key);
    expect(keys).toContain('contact.no');
    expect(keys).toContain('push.no');
    expect(keys).not.toContain('contact.nc');
    expect(keys.indexOf('contact.no')).toBeLessThan(keys.indexOf('push.no'));
  });
  it('findet zu jeder Vorlage ein Schaltzeichen', () => {
    for (const id of ArticleFunctionTemplateIds) {
      for (const f of getArticleFunctionTemplate(id)) {
        expect(
          fittingSymbols(f, catalog).length,
          formatFunctionNotation([f], 'de'),
        ).toBeGreaterThan(0);
      }
    }
  });
});

describe('Vorschau mit Anschlussnamen (Review M14, K1 und W1)', () => {
  const preview = (notation: string) =>
    (namedSymbols(at(parse(notation), 0), createSymbolCatalog()) ?? []).map((s) => [
      s.definition.connections.map((c) => c.defaultName).join('/'),
      s.uncertain,
    ]);

  it('zeigt, was beim Setzen am Schaltzeichen steht', () => {
    expect(preview('Netzteil +/-/L/N')).toEqual([['L/N/+/-', false]]);
    expect(preview('@motor U1/V1/W1/U2/V2/W2')).toEqual([['U1/V1/W1/W2/U2/V2', false]]);
    expect(preview('@proximitySensor(-) 1/3/4')).toEqual([['1/4/3', false]]);
    expect(preview('Netzteil 1/2/3/4')).toEqual([['1/2/3/4', true]]);
    expect(preview('Haupt L1/T1 L2/T2 L3/T3')).toEqual([['L1/T1/L2/T2/L3/T3', false]]);
    expect(preview('W 21/22/24')).toEqual([['21/22/24', false]]);
    expect(preview('W 21/24/22')).toEqual([['21/22/24', false]]);
  });

  it('nennt Wechsler mit widersprüchlichen Ziffern, gespeichert wird unverändert', () => {
    const typo = parse('W 11/14/12; W 21/22/24; W 15/16/18; W COM/NO/NC; S 14/13');
    expect(changeoverTypos(typo)).toEqual([{ found: '11/14/12', expected: '11/12/14' }]);
    expect(saved(functionsToForm(typo))).toEqual(typo);
  });
});
