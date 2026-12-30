/** M14 T3, Abnahme 4: Schaltzeichen je Funktion eines Artikels (ADR 0085). */
import { describe, expect, it } from 'vitest';
import {
  ArticleFunctionTemplateIds,
  ProjectSymbolLibraryId,
  getArticleFunctionTemplate,
  parseFunctionNotation,
  type ArticleFunction,
  type SymbolDefinition,
} from '@ecad/core';
import {
  createSymbolCatalog,
  hasUncertainNames,
  resolveFunctionSymbols,
  type FunctionSymbolLookup,
} from '../src/index';

const catalog = createSymbolCatalog();
const find: FunctionSymbolLookup = (libraryId, key) => catalog.getSymbol(libraryId, key);

const only = (notation: string): ArticleFunction => {
  const r = parseFunctionNotation(notation);
  const f = r.ok ? r.functions?.[0] : undefined;
  if (f === undefined) throw new Error(notation);
  return f;
};
const keys = (f: ArticleFunction, lookup = find): string[] | null =>
  resolveFunctionSymbols(f, lookup)?.map((c) => `${c.key}[${c.poleIndices.join(',')}]`) ?? null;

const Drawn: Readonly<Record<string, readonly string[]>> = {
  contactor3pNoNc: ['coil.contactor', 'contactor.main.3p', 'contact.no', 'contact.nc'],
  relay1Co: ['coil.relay', 'contact.co'],
  motorProtectorNoNc: ['motor.protector.3p', 'contact.no', 'contact.nc'],
  overloadRelay: ['overload.3p', 'contact.thermal.nc', 'contact.thermal.no'],
  breaker1p: ['breaker.1p'],
  breaker2p: ['breaker.2p'],
  breaker3p: ['breaker.3p'],
  breaker4p: ['breaker.4p'],
  rcd2p: ['rcd.2p'],
  rcd4p: ['rcd.4p'],
  fuse1p: ['fuse.1p'],
  powerSupply: ['psu.1ph'],
  pushbuttonNo: ['push.no'],
  pushbuttonNc: ['push.nc'],
  lamp: ['lamp'],
  emergencyStop2Nc: ['push.estop', 'push.estop'],
};

describe('Vorlagen', () => {
  it.each(ArticleFunctionTemplateIds)('%s: jede Funktion hat genau ein Schaltzeichen', (id) => {
    const found = getArticleFunctionTemplate(id).map((f) => {
      const symbols = resolveFunctionSymbols(f, find);
      expect(symbols).toHaveLength(1);
      expect(symbols?.[0]?.poleIndices).toEqual(f.poles.map((_, i) => i));
      const s = symbols?.[0];
      expect(s?.definition.connections).toHaveLength(f.poles.flat().length);
      expect(find(s?.libraryId ?? '', s?.key ?? '')).toBe(s?.definition);
      return s?.key;
    });
    if (Drawn[id] !== undefined) expect(found).toEqual(Drawn[id]);
  });
});

describe('Vorgabe je Funktionsart und Polzahl', () => {
  it.each<[string, string[] | null]>([
    ['Haupt 1/2', ['contact.power.no[0]']],
    ['Haupt 1/2 3/4', ['contactor.main.2p[0,1]']],
    ['Haupt 1/2 3/4 5/6 7/8 9/10', [0, 1, 2, 3, 4].map((i) => `contact.power.no[${String(i)}]`)],
    ['@contactNO 13/14 23/24', ['contact.no[0]', 'contact.no[1]']],
    // Hauptstrom-Schließer und -Öffner mit allgemeiner Funktionsart.
    ['@contactNO(NO,main) 1/2', ['contact.power.no[0]']],
    ['@contactNC(NC,main) 1/2 3/4', ['contact.power.nc[0]', 'contact.power.nc[1]']],
    ['Ö 21/22', ['contact.nc[0]']],
    ['SV 57/58', ['contact.no.ondelay[0]']],
    ['ÖR 65/66', ['contact.nc.offdelay[0]']],
    ['W 11/12/14', ['contact.co[0]']],
    ['W 15/16/18', ['contact.co.ondelay[0]']],
    ['W 25/26/28', ['contact.co.ondelay[0]']],
    ['ÜS 97/98', ['contact.thermal.no[0]']],
    ['Sicherung 1/2 3/4 5/6', ['fuse.3p[0,1,2]']],
    ['Sicherung 1/2 3/4', ['fuse.1p[0]', 'fuse.1p[1]']],
    ['@motor U1/V1/W1', ['motor.3ph[0]']],
    ['@motor U1/V1/W1/PE', ['motor.3ph.pe[0]']],
    ['@motor U1/U2/PE', ['motor.1ph.pe[0]']],
    ['@motor A1/A2', ['motor.dc[0]']],
    ['@powerSupply L1/L2/L3/+/-', ['psu.3ph[0]']],
    // Fünf Anschlüsse mit Schutzleiter sind kein Drehstromnetzteil.
    ['@powerSupply L/N/PE/+/-', null],
    ['@capacitor +/-', ['capacitor.polarized[0]']],
    ['@capacitor 1/2', ['capacitor[0]']],
    ['@selectorSwitch(CO,auxiliary) 11/12/14', ['switch.selector.2pos[0]']],
    ['@proximitySensor(-) 1/4/3', ['prox.ind.3w.no[0]']],
    ['@pressureSwitch(NC,auxiliary) 21/22', ['pressure.switch.nc[0]']],
    // Nicht zeichenbar statt falsch gezeichnet.
    ['Motorschutz 1/2', null],
    ['FI 1/2 3/4 5/6', null],
    ['@circuitBreaker 1/2', null],
    ['@contactCO(CO,main) 1/2/3', null],
    ['@fluidCylinder A/B', null],
  ])('%s', (notation, expected) => {
    expect(keys(only(notation))).toEqual(expected);
  });
});

describe('Bevorzugtes Schaltzeichen', () => {
  const lib = 'ecad.iec60617';
  const prefer = (notation: string, key: string, libraryId = lib): ArticleFunction => ({
    ...only(notation),
    symbol: { libraryId, key },
  });

  it.each([
    ['passt', 'TS 13/14', 'push.mushroom.no', 'push.mushroom.no'],
    ['abfallverzögerter Wechsler', 'W 15/16/18', 'contact.co.offdelay', 'contact.co.offdelay'],
    ['gleichwertige Spule', 'Schützspule A1/A2', 'coil.general', 'coil.general'],
    ['falsche Kontaktart', 'S 13/14', 'contact.nc', 'contact.no'],
    ['falscher Stromkreis', 'S 13/14', 'contact.power.no', 'contact.no'],
    ['falsche Polzahl', 'Haupt 1/2 3/4 5/6', 'contactor.main.2p', 'contactor.main.3p'],
    ['andere Funktionsart ohne Kontakt', 'Leuchte X1/X2', 'horn', 'lamp'],
    ['fehlt', 'S 13/14', 'gibt.es.nicht', 'contact.no'],
  ])('%s', (_name, notation, key, expected) => {
    expect(resolveFunctionSymbols(prefer(notation, key), find)?.map((c) => c.key)).toEqual([
      expected,
    ]);
  });

  it('Projektsymbole kommen über den Nachschlag des Aufrufers', () => {
    const base = find(lib, 'contact.no');
    if (base === undefined) throw new Error('contact.no');
    const own: SymbolDefinition = { ...base, key: 'eigener.schliesser' };
    const f = prefer('S 13/14', own.key, ProjectSymbolLibraryId);
    expect(keys(f)).toEqual(['contact.no[0]']);
    const lookup: FunctionSymbolLookup = (l, k) =>
      l === ProjectSymbolLibraryId && k === own.key ? own : find(l, k);
    expect(resolveFunctionSymbols(f, lookup)).toEqual([
      { libraryId: ProjectSymbolLibraryId, key: own.key, definition: own, poleIndices: [0] },
    ]);
  });
});

describe('Zweiter Gang des Reviews', () => {
  it.each(['15/16/18', '15/18/16', '18/16/15'])(
    'W4: Zeitwechsler %s in jeder Reihenfolge: Schaltzeichen des Zeitwechslers',
    (names) => {
      expect(keys(only(`W ${names}`))).toEqual(['contact.co.ondelay[0]']);
    },
  );

  it('W6: unsichere Zuordnung einer Funktion', () => {
    const unsure = (notation: string) => hasUncertainNames(only(notation), find);
    expect(unsure('@proximitySensor(-) BN/BU/BK')).toBe(true);
    expect(unsure('Netzteil +V/-V/L1/N1')).toBe(true);
    expect(unsure('Netzteil +/-/L/N')).toBe(false);
    expect(unsure('Spule 1/2')).toBe(false);
    expect(unsure('W COM/NC/NO')).toBe(false);
    expect(unsure('Netzteil 1/2/3/4/5/6/7')).toBe(false);
  });
});
