/** M14 T1: Prüfung und Weitergabe von `functions`, `levelFunctions`, `pathContactKinds` (ADR 0085, 0090). */
import { describe, expect, it } from 'vitest';
import {
  ArticleDataKeys,
  ArticleFunctionLimits,
  applyChangeSet,
  articleCommandFactories as A,
  canonicalJson,
  compareStates,
  copyToClipboard,
  createDocumentEditor,
  createDocumentState,
  diffProjectArticles,
  findClipboardArticleConflicts,
  parseFunctionNotation,
  formatFunctionNotation,
  pasteObjects,
  toDocumentSnapshot,
  validateArticleData,
  validateArticleFunctions,
  validateSymbolDefinition,
  type ArticleData,
  type ArticleFunction,
  type DocumentState,
  type SymbolDefinition,
} from '../src/index';
import { checkArticle } from '../src/model/articleValidate';
import { checkTerminalType } from '../src/model/terminalCableValidate';
import {
  buildArticleFunctionChanges,
  buildEveryKindDocument,
  createSequentialIdGenerator,
  sampleFunctions,
} from '../src/test-support/index';
import { articleData, articleEditor, expectReject, goldenArticles } from './articlesHelpers';
import { def, must } from './helpers';

const no = (a: string, b: string, over: object = {}) => ({
  kind: 'contactNO',
  contactKind: 'NO',
  circuit: 'auxiliary',
  poles: [[a, b]],
  ...over,
});
const problem = (value: unknown): string => {
  const r = validateArticleFunctions(value);
  return r.ok ? 'ok' : `${String(r.error.params?.['reason'])} ${String(r.error.params?.['field'])}`;
};
/** Die drei Zustände, die überall unterscheidbar bleiben müssen. */
const forms: readonly (readonly [string, readonly ArticleFunction[] | undefined])[] = [
  ['fehlt', undefined],
  ['leer', []],
  ['gefüllt', sampleFunctions],
];
const withFunctions = (functions: readonly ArticleFunction[] | undefined): ArticleData =>
  articleData('FN-1', functions === undefined ? {} : { functions });

describe('Prüfung von functions (Abnahme 9)', () => {
  it('Beispiele sind gültig, neues Objekt mit gleichem Inhalt', () => {
    const r = must(validateArticleFunctions(sampleFunctions));
    expect(r).toEqual(sampleFunctions);
    expect(r[0]).not.toBe(sampleFunctions[0]);
    expect(problem([])).toBe('ok');
  });

  it('Grenzen: 64 Funktionen, 16 Pole, 32 Namen je Pol, 256 Namen', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => no(`${i}a`, `${i}b`));
    expect(problem(many(ArticleFunctionLimits.maxFunctions))).toBe('ok');
    expect(problem(many(65))).toBe('tooMany functions');
    const poles = (n: number, names: number) =>
      Array.from({ length: n }, (_, i) =>
        Array.from({ length: names }, (_, j) => `${String(i)}.${String(j)}`),
      );
    const free = (p: unknown) => ({
      kind: 'powerSupply',
      contactKind: null,
      circuit: null,
      poles: p,
    });
    expect(problem([free(poles(16, 1))])).toBe('ok');
    expect(problem([free(poles(17, 1))])).toBe('tooMany functions[0].poles');
    expect(problem([free(poles(1, 32))])).toBe('ok');
    expect(problem([free(poles(1, 33))])).toBe('tooMany functions[0].poles[0]');
    expect(problem([free(poles(8, 32))])).toBe('ok');
    expect(problem([free(poles(8, 32)), free(poles(1, 1))])).toBe('tooMany functions[1].poles');
  });

  it.each<[string, unknown, string]>([
    ['keine Liste', {}, 'notArray functions'],
    ['null', null, 'notArray functions'],
    ['Text', 'S 13/14', 'notArray functions'],
    ['Lücke in der Liste', Array(1), 'notObject functions[0]'],
    ['unbekannte Art', [no('1', '2', { kind: 'x' })], 'invalidEnum functions[0].kind'],
    [
      'Art aus der Prototypenkette',
      [no('1', '2', { kind: 'toString' })],
      'invalidEnum functions[0].kind',
    ],
    ['unbekanntes Feld', [no('1', '2', { extra: 1 })], 'unknownField functions[0].extra'],
    [
      'Feld fehlt',
      [{ kind: 'coil', contactKind: null, poles: [['1']] }],
      'missingField functions[0].circuit',
    ],
    ['Stromkreis fehlt', [no('1', '2', { circuit: null })], 'circuitMismatch functions[0].circuit'],
    [
      'Stromkreis zu viel',
      [no('1', '2', { contactKind: null })],
      'circuitMismatch functions[0].circuit',
    ],
    ['ohne Pol', [no('1', '2', { poles: [] })], 'tooShort functions[0].poles'],
    ['ein Name', [no('1', '2', { poles: [['1']] })], 'wrongNameCount functions[0].poles[0]'],
    [
      'drei Namen am Schließer',
      [no('1', '2', { poles: [['1', '2', '3']] })],
      'wrongNameCount functions[0].poles[0]',
    ],
    [
      'Wechsler mit zwei Namen',
      [no('1', '2', { contactKind: 'CO' })],
      'wrongNameCount functions[0].poles[0]',
    ],
    [
      'Spule ohne Name',
      [{ kind: 'coil', contactKind: null, circuit: null, poles: [[]] }],
      'wrongNameCount functions[0].poles[0]',
    ],
    ['Name mit ;', [no('1;2', '3')], 'invalidName functions[0].poles[0][0]'],
    ['Name mit /', [no('1/2', '3')], 'invalidName functions[0].poles[0][0]'],
    ['Name mit "', [no('1"', '3')], 'invalidName functions[0].poles[0][0]'],
    ['Name mit Leerzeichen', [no('1 2', '3')], 'invalidName functions[0].poles[0][0]'],
    [
      'Name mit geschütztem Leerzeichen',
      [no('1\u00a02', '3')],
      'invalidName functions[0].poles[0][0]',
    ],
    ['Name mit Zeilenumbruch am Ende', [no('1\n', '3')], 'invalidName functions[0].poles[0][0]'],
    ['Name mit Nullzeichen', [no('1\u0000', '3')], 'invalidName functions[0].poles[0][0]'],
    ['leerer Name', [no('', '3')], 'invalidName functions[0].poles[0][0]'],
    ['17 Zeichen', [no('x'.repeat(17), '3')], 'invalidName functions[0].poles[0][0]'],
    ['Zahl statt Name', [no(13 as never, '14')], 'notString functions[0].poles[0][0]'],
    ['gleicher Name', [no('13', '13')], 'duplicateName functions[0].poles[0][1]'],
    [
      'gleicher Name in zwei Polen',
      [
        no('1', '2', {
          poles: [
            ['1', '2'],
            ['3', '1'],
          ],
        }),
      ],
      'duplicateName functions[0].poles[1][1]',
    ],
    ['leerer Text', [no('1', '2', { text: ' ' })], 'tooShort functions[0].text'],
    ['langer Text', [no('1', '2', { text: 'x'.repeat(61) })], 'tooLong functions[0].text'],
    ['Text mit "', [no('1', '2', { text: 'a"b' })], 'forbiddenCharacter functions[0].text'],
    ['Text mit Umbruch', [no('1', '2', { text: 'a\nb' })], 'forbiddenCharacter functions[0].text'],
    ['Text null', [no('1', '2', { text: null })], 'notString functions[0].text'],
    ['Schaltzeichen null', [no('1', '2', { symbol: null })], 'notObject functions[0].symbol'],
    [
      'Schaltzeichen mit Pfad',
      [no('1', '2', { symbol: { libraryId: '../x', key: 'a' } })],
      'invalidKey functions[0].symbol.libraryId',
    ],
    [
      'Schaltzeichen ohne Schlüssel',
      [no('1', '2', { symbol: { libraryId: 'project', key: '' } })],
      'invalidKey functions[0].symbol.key',
    ],
  ])('%s', (_name, value, expected) => {
    expect(problem(value)).toBe(expected);
  });

  it('__proto__ und constructor als Schlüssel werden abgelehnt, nichts wird verändert', () => {
    for (const key of ['__proto__', 'constructor']) {
      const text = JSON.stringify([no('1', '2')]).replace('{', `{"${key}":{"polluted":true},`);
      expect(problem(JSON.parse(text))).toBe(`unknownField functions[0].${key}`);
    }
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('gleiche Namen in zwei Funktionen und Eigenbezeichnungen sind erlaubt', () => {
    expect(problem([no('13', '14'), no('13', '14'), no('COM-1', '+24V')])).toBe('ok');
  });

  it('Normalform NFC: Eingabe wird umgesetzt, in Dateien ist sie Pflicht', () => {
    const decomposed = [no('O\u0308', '2', { text: 'Gera\u0308t' })];
    expect(must(validateArticleFunctions(decomposed))[0]).toMatchObject({
      poles: [['Ö', '2']],
      text: 'Gerät',
    });
    const article = { ...articleData('X'), id: '00000000-0000-4000-8000-000000000001' };
    expect(() => {
      checkArticle({ ...article, functions: decomposed });
    }).toThrow('notNormalized');
  });
});

describe('fehlend, leer und gefüllt bleiben unterscheidbar (Abnahme 7, 8)', () => {
  it('undefined zählt wie fehlend und erscheint nicht im Ergebnis; ohne Angabe bytegleich', () => {
    const plain = articleData('FN-1');
    const checked = must(validateArticleData({ ...plain, functions: undefined }));
    expect('functions' in checked).toBe(false);
    expect(JSON.stringify(checked)).toBe(JSON.stringify(must(validateArticleData(plain))));
    expect('functions' in must(validateArticleData({ ...plain, functions: [] }))).toBe(true);
    const nulled = validateArticleData({ ...plain, functions: null });
    expect(nulled.ok).toBe(false);
  });

  it.each(forms)('Befehle, Schnappschuss, Undo: %s', (_name, functions) => {
    const e = articleEditor();
    must(e.execute(A.upsertProjectArticles([withFunctions(functions)])));
    const find = (s: DocumentState) =>
      [...s.articles.values()].find((a) => a.orderNumber === 'FN-1');
    expect(find(e.getState())?.functions).toEqual(functions);
    const text = canonicalJson(toDocumentSnapshot(e.getState(), '', 0));
    const again = must(createDocumentState(JSON.parse(text) as never));
    expect(find(again)?.functions).toEqual(functions);
    expect('functions' in (find(again) ?? {})).toBe(functions !== undefined);
    // Ein zweiter Aufruf mit gleichen Daten ändert nichts, jeder andere Zustand schon.
    for (const [, other] of forms) {
      const cs = must(
        A.upsertProjectArticles([withFunctions(other)]).prepare({
          state: e.getState(),
          generateId: createSequentialIdGenerator('x'),
        }),
      );
      expect(cs.changes.length).toBe(other === functions ? 0 : 1);
    }
  });

  it('Abgleich mit dem Stamm nennt functions bei jedem Unterschied', () => {
    expect(ArticleDataKeys).toContain('functions');
    for (const [, mine] of forms) {
      const e = articleEditor();
      must(e.execute(A.upsertProjectArticles([withFunctions(mine)])));
      for (const [, theirs] of forms) {
        const row = diffProjectArticles(e.getState(), [withFunctions(theirs)]).find(
          (d) => d.key.orderNumber === 'FN-1',
        );
        expect(row?.changedFields).toEqual(mine === theirs ? [] : ['functions']);
      }
    }
  });

  it('ungültige Funktionen: eigener Grund, Stelle in den Angaben', () => {
    const e = articleEditor();
    const bad = articleData('FN-1', { functions: [no('1', '1') as ArticleFunction] });
    expectReject(e, A.upsertProjectArticles([bad]), 'invalidFunctions');
    const r = e.execute(A.upsertProjectArticles([bad]));
    expect(!r.ok && r.error.params).toMatchObject({
      field: 'article.functions[0].poles[0][1]',
      detail: 'duplicateName',
    });
  });

  it.each(forms)('Zwischenablage in ein anderes Projekt: %s', (_name, functions) => {
    const e = articleEditor();
    const { ids } = goldenArticles();
    const objects = [...e.getState().pageObjects.values()].filter(
      (o) => o.kind === 'symbol' && o.deviceId === ids.devices['P1'],
    );
    const device = { kind: 'device' as const, id: def(ids.devices['P1']) };
    must(
      e.execute(
        A.assignArticle({ article: withFunctions(functions), owners: [device], quantity: 1000 }),
      ),
    );
    const payload = copyToClipboard(
      e.getState(),
      objects.map((o) => o.id),
      'p',
    );
    const target = createDocumentEditor(
      must(
        createDocumentState({
          ...toDocumentSnapshot(e.getState(), '', 0),
          articles: [],
          articleAssignments: [],
        }),
      ),
      { generateId: createSequentialIdGenerator('paste'), now: () => 0 },
    );
    // Über JSON, wie die Zwischenablage des Betriebssystems.
    const received = JSON.parse(JSON.stringify(payload)) as typeof payload;
    must(
      target.execute(
        pasteObjects(received, {
          targetPageId: def(objects[0]).pageId,
          position: { x: 8000, y: 8000 },
          designation: 'renumber',
          projectId: 'q',
        }),
      ),
    );
    const pasted = [...target.getState().articles.values()].find((a) => a.orderNumber === 'FN-1');
    expect(pasted).toBeDefined();
    expect(pasted?.functions).toEqual(functions);
    expect('functions' in (pasted ?? {})).toBe(functions !== undefined);
    for (const [, other] of forms) {
      must(target.execute(A.upsertProjectArticles([withFunctions(other)])));
      const conflicts = findClipboardArticleConflicts(target.getState(), received);
      expect(conflicts.some((a) => a.orderNumber === 'FN-1')).toBe(other !== functions);
      must(target.execute(A.upsertProjectArticles([withFunctions(functions)])));
    }
  });
});

describe('Revisionsvergleich', () => {
  const row = (before: readonly ArticleFunction[] | undefined, after: typeof before) => {
    const state = (f: typeof before): DocumentState => {
      const snapshot = goldenArticles().snapshot;
      const [first, ...rest] = snapshot.articles;
      return must(
        createDocumentState({
          ...snapshot,
          articles: [{ ...def(first), ...(f === undefined ? {} : { functions: f }) }, ...rest],
        }),
      );
    };
    return compareStates(state(before), state(after)).changes.flatMap((c) => c.fields);
  };

  it('nennt alte und neue Kurzschreibweise; fehlend und leer sind verschieden', () => {
    const contact = [no('13', '14') as ArticleFunction];
    const text = formatFunctionNotation(contact, 'de');
    expect(text).toContain('13/14');
    expect(row(undefined, contact)).toEqual([{ field: 'functions', before: null, after: text }]);
    expect(row([], contact)).toEqual([{ field: 'functions', before: '-', after: text }]);
    expect(row(undefined, [])).toEqual([{ field: 'functions', before: null, after: '-' }]);
    expect(row(contact, contact)).toEqual([]);
  });

  it('Klemmenebenen und Kontaktart je Durchgang erscheinen als Änderung', () => {
    const before = must(createDocumentState(buildEveryKindDocument()));
    const cs = buildArticleFunctionChanges(before);
    const after = must(applyChangeSet(before, cs));
    const kinds = new Set(cs.changes.map((c) => c.kind));
    expect(kinds.has('terminalType')).toBe(true);
    const fields = compareStates(before, after).changes.flatMap((c) =>
      c.fields.map((f) => f.field),
    );
    expect(fields).toContain('levelFunctions');
    expect(fields).toContain('functions');
  });
});

describe('Kurzschreibweise', () => {
  it('leer und - sind verschieden', () => {
    expect(parseFunctionNotation('  ')).toEqual({ ok: true, functions: null });
    expect(parseFunctionNotation('-')).toEqual({ ok: true, functions: [] });
    expect(formatFunctionNotation([], 'de')).toBe('-');
  });
});

describe('levelFunctions und pathContactKinds (ADR 0090)', () => {
  const type = (over: object) => ({
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Etagenklemme',
    description: '',
    functionKind: 'terminal',
    levelCount: 2,
    ratedCrossSection: null,
    width: null,
    color: null,
    requiresEndPlate: false,
    ...over,
  });
  it.each<[string, object, string | null]>([
    ['fehlt', {}, null],
    ['undefined', { levelFunctions: undefined }, null],
    ['gültig', { levelFunctions: ['terminalPE', 'terminal'] }, null],
    ['zu kurz', { levelFunctions: ['terminalPE'] }, 'levelCountMismatch'],
    ['leer', { levelFunctions: [] }, 'levelCountMismatch'],
    ['keine Klemmenart', { levelFunctions: ['terminal', 'coil'] }, 'invalidEnum'],
    ['Lücke', { levelFunctions: Array(2) }, 'invalidEnum'],
    ['null', { levelFunctions: null }, 'notArray'],
  ])('Klemmentyp %s', (_name, over, reason) => {
    const check = () => {
      checkTerminalType(type(over));
    };
    if (reason === null) expect(check).not.toThrow();
    else expect(check).toThrow(reason);
  });

  const symbol = (over: Partial<Record<keyof SymbolDefinition, unknown>>) => {
    const base = def(
      goldenArticles().snapshot.projectSymbols.find((s) => s.definition.connections.length === 2),
    ).definition;
    const [a, b] = base.connections.map((c) => c.id);
    const { potentialPaths: _p, ...rest } = base;
    const value = {
      ...rest,
      ...over,
      ...(over.potentialPaths === 'ja' ? { potentialPaths: [[a, b]] } : {}),
    };
    const r = validateSymbolDefinition(value, 100);
    return r.ok ? null : r.error.params?.['reason'];
  };
  it.each<[string, Parameters<typeof symbol>[0], string | null]>([
    ['gültig', { potentialPaths: 'ja', pathContactKinds: ['NC'] }, null],
    ['undefined', { pathContactKinds: undefined }, null],
    ['ohne Durchgänge', { pathContactKinds: ['NC'] }, 'pathsMissing'],
    ['falsche Zahl', { potentialPaths: 'ja', pathContactKinds: [] }, 'lengthMismatch'],
    ['Wechsler', { potentialPaths: 'ja', pathContactKinds: ['CO'] }, 'invalidEnum'],
  ])('Symbol %s', (_name, over, reason) => {
    expect(symbol(over)).toBe(reason);
  });
});
