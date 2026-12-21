import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  DocumentState,
  EntityChange,
  Page,
  PageObject,
  ProjectSearchQuery,
  SearchScope,
  TextObject,
} from '../../src/index';
import {
  BuiltinIds,
  PageObjectLimits,
  SearchLimits,
  SearchScopes,
  applyChangeSet,
  createDocumentState,
  createReplaceCommand,
  invertChangeSet,
  searchProject,
} from '../../src/index';
import {
  buildEmptySnapshot,
  buildGoldenArticleDocument,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import { bestMedianMs, must } from '../helpers';

const base = must(createDocumentState(buildGoldenArticleDocument()));
const ids = createSequentialIdGenerator('search-test');

const layerId: string = BuiltinIds.layers.text;
const [page1, page2] = [...base.pages.values()].sort((a, b) => a.number - b.number) as [Page, Page];

function text(pageId: string, content: string, layer: string = layerId, id = ids()): TextObject {
  return {
    id,
    kind: 'text',
    pageId,
    layerId: layer,
    z: 0,
    position: { x: 0, y: 0 },
    content,
    height: 350,
    rotation: 0,
    hAlign: 'left',
    vAlign: 'baseline',
    font: 'standard',
    color: null,
  };
}

function apply(state: DocumentState, changes: EntityChange[]): DocumentState {
  return must(applyChangeSet(state, { changes }));
}

const device = (code: string) => {
  const d = [...base.devices.values()].find((x) => x.productCode === code);
  if (d === undefined) throw new Error(code);
  return d;
};

const t1 = text(page1.id, 'Schütz -K1 ein');
const t2 = text(page2.id, 'K10 und K1');
const k1 = device('K1');
const state = apply(base, [
  { kind: 'pageObject', id: t1.id, before: null, after: t1 as PageObject },
  { kind: 'pageObject', id: t2.id, before: null, after: t2 as PageObject },
  {
    kind: 'device',
    id: k1.id,
    before: k1,
    after: { ...k1, properties: { remark: 'Bemerkung K1 prüfen', technicalData: '24 V' } },
  },
  {
    kind: 'page',
    id: page1.id,
    before: page1,
    after: { ...page1, title: 'Hauptstrom K1', fieldValues: { drawnBy: 'LK' } },
  },
  {
    kind: 'property',
    id: 'plantName',
    before: null,
    after: { key: 'plantName', value: 'Anlage K1' },
  },
]);

function q(
  textValue: string,
  scopes: readonly SearchScope[] = SearchScopes,
  o: Partial<ProjectSearchQuery> = {},
): ProjectSearchQuery {
  return { text: textValue, matchCase: false, wholeWord: false, scopes, ...o };
}
const keysOf = (query: ProjectSearchQuery): string[] =>
  searchProject(state, query).hits.map((h) => h.key);

describe('searchProject', () => {
  it('findet in allen Bereichen, sortiert, mit Lage des Treffers', () => {
    const r = searchProject(state, q('k1'));
    expect(r.truncated).toBe(false);
    const scopes = new Set(r.hits.map((h) => h.scope));
    for (const s of [
      'deviceDesignation',
      'deviceProperty',
      'pageTitle',
      'text',
      'projectProperty',
    ] as const)
      expect(scopes.has(s)).toBe(true);
    for (const h of r.hits) {
      expect(h.value.slice(h.matchStart, h.matchStart + h.matchLength).toLowerCase()).toBe('k1');
    }
    // Wiederholung → identisch (rein, deterministisch)
    expect(searchProject(state, q('k1'))).toEqual(r);
    // Seitenreihenfolge: Treffer ohne Seite zuletzt
    const ranks = r.hits.map((h) => h.pageId);
    const firstNull = ranks.indexOf(null);
    if (firstNull >= 0) expect(ranks.slice(firstNull).every((p) => p === null)).toBe(true);
  });

  it('Groß/Klein und Ganzes Wort', () => {
    expect(keysOf(q('K1', ['text'], { matchCase: true }))).toHaveLength(3);
    expect(keysOf(q('k1', ['text'], { matchCase: true }))).toHaveLength(0);
    // "K10 und K1": Wort K1 nur einmal; "-K1": Bindestrich ist Wortgrenze
    const words = searchProject(state, q('K1', ['text'], { wholeWord: true })).hits;
    expect(words.map((h) => h.value).sort()).toEqual(['K10 und K1', 'Schütz -K1 ein']);
    expect(words.every((h) => h.matchLength === 2)).toBe(true);
    const k10 = searchProject(state, q('K1', ['text'], { wholeWord: false })).hits;
    expect(k10).toHaveLength(3);
  });

  it('Seitenfilter: Seitenobjekte, Seiten und Darstellungen; Bereiche ohne Seite entfallen', () => {
    const on2 = searchProject(state, q('k1', SearchScopes, { pageIds: [page2.id] })).hits;
    expect(on2.length).toBeGreaterThan(0);
    expect(on2.every((h) => h.pageId === page2.id)).toBe(true);
    expect(on2.some((h) => h.scope === 'projectProperty')).toBe(false);
  });

  it('Bereiche: nur gewählte; ersetzbar laut Bereich', () => {
    const r = searchProject(state, q('k1'));
    for (const h of r.hits) {
      const expected = (
        [
          'deviceDescription',
          'deviceProperty',
          'pageTitle',
          'pageField',
          'text',
          'projectProperty',
        ] as string[]
      ).includes(h.scope);
      if (h.scope === 'stripEntry') continue;
      expect(h.replaceable).toBe(expected);
    }
    expect(searchProject(state, q('k1', ['wireNumber'])).hits).toHaveLength(0);
    // Klemmenbezeichnung nicht ersetzbar, Bemerkung ersetzbar
    const x = searchProject(state, q('1', ['stripEntry'])).hits;
    expect(x.some((h) => h.field === 'name' && !h.replaceable)).toBe(true);
  });

  it('Klemmen, Adern und Artikel sind findbar, aber nicht ersetzbar', () => {
    const core = [...state.cableCores.values()][0];
    const art = [...state.articles.values()][0];
    expect(core).toBeDefined();
    expect(art).toBeDefined();
    const c = searchProject(state, q(core?.designation ?? '', ['cableCore']));
    expect(c.hits.length).toBeGreaterThan(0);
    expect(c.hits.every((h) => !h.replaceable)).toBe(true);
    const a = searchProject(state, q(art?.orderNumber ?? '', ['article']));
    expect(a.hits.length).toBeGreaterThan(0);
    expect(a.hits.every((h) => !h.replaceable)).toBe(true);
  });

  it('ungültige Anfrage: leer oder zu lang → keine Treffer', () => {
    expect(searchProject(state, q('')).hits).toEqual([]);
    expect(searchProject(state, q('x'.repeat(SearchLimits.queryMaxLength + 1))).hits).toEqual([]);
  });

  it('Abbruch bei maxHits', () => {
    const many: EntityChange[] = [];
    for (let i = 0; i < SearchLimits.maxHits + 5; i++) {
      const o = text(page1.id, 'zzz');
      many.push({ kind: 'pageObject', id: o.id, before: null, after: o as PageObject });
    }
    const big = apply(base, many);
    const r = searchProject(big, q('zzz', ['text']));
    expect(r.hits).toHaveLength(SearchLimits.maxHits);
    expect(r.truncated).toBe(true);
  });
});

describe('createReplaceCommand', () => {
  const run = (query: ProjectSearchQuery, keys: readonly string[], rep: string) =>
    createReplaceCommand(query, keys, rep).prepare({ state, generateId: ids });

  it('ersetzt in freien Texten, ein ChangeSet, Undo stellt wieder her', () => {
    const query = q('K1', ['text', 'deviceProperty', 'pageTitle', 'projectProperty']);
    const hits = searchProject(state, query).hits.filter((h) => h.replaceable);
    const r = run(
      query,
      hits.map((h) => h.key),
      'K7',
    );
    const cs = must(r);
    const after = must(applyChangeSet(state, cs));
    expect((after.pageObjects.get(t1.id) as TextObject).content).toBe('Schütz -K7 ein');
    expect((after.pageObjects.get(t2.id) as TextObject).content).toBe('K70 und K7');
    expect(after.devices.get(k1.id)?.properties['remark']).toBe('Bemerkung K7 prüfen');
    expect(after.pages.get(page1.id)?.title).toBe('Hauptstrom K7');
    expect(after.properties.get('plantName')?.value).toBe('Anlage K7');
    // eine Entität je Änderung
    expect(new Set(cs.changes.map((c) => `${c.kind}|${c.id}`)).size).toBe(cs.changes.length);
    const back = must(applyChangeSet(after, invertChangeSet(cs)));
    expect((back.pageObjects.get(t2.id) as TextObject).content).toBe('K10 und K1');
    expect(back.devices.get(k1.id)).toEqual(state.devices.get(k1.id));
  });

  it('mehrere Felder derselben Entität (Gerät, Seite) in einer Änderung', () => {
    const query = q('K1', ['deviceProperty', 'pageTitle', 'pageField']);
    const dev = apply(state, [
      {
        kind: 'device',
        id: k1.id,
        before: state.devices.get(k1.id) ?? null,
        after: { ...k1, properties: { remark: 'K1 a', technicalData: 'K1 b' } },
      },
    ]);
    const hits = searchProject(dev, query).hits.filter((h) => h.scope === 'deviceProperty');
    expect(hits).toHaveLength(2);
    const cs = must(
      createReplaceCommand(
        query,
        hits.map((h) => h.key),
        'Q',
      ).prepare({ state: dev, generateId: ids }),
    );
    expect(cs.changes).toHaveLength(1);
    expect(must(applyChangeSet(dev, cs)).devices.get(k1.id)?.properties).toEqual({
      remark: 'Q a',
      technicalData: 'Q b',
    });
  });

  it('ersetzt nur gewählte Treffer; mehrere Treffer in einem Feld', () => {
    const o = text(page1.id, 'ab ab ab');
    const s2 = apply(state, [
      { kind: 'pageObject', id: o.id, before: null, after: o as PageObject },
    ]);
    const query = q('ab', ['text']);
    const hits = searchProject(s2, query).hits.filter((h) => h.entityId === o.id);
    expect(hits).toHaveLength(3);
    const cmd = (keys: string[], rep: string): ChangeSet =>
      must(createReplaceCommand(query, keys, rep).prepare({ state: s2, generateId: ids }));
    const one = must(applyChangeSet(s2, cmd([hits[1]?.key ?? ''], 'XYZ')));
    expect((one.pageObjects.get(o.id) as TextObject).content).toBe('ab XYZ ab');
    const all = must(
      applyChangeSet(
        s2,
        cmd(
          hits.map((h) => h.key),
          'c',
        ),
      ),
    );
    expect((all.pageObjects.get(o.id) as TextObject).content).toBe('c c c');
  });

  it('nicht ersetzbare Bereiche bleiben unverändert (Kennzeichen, Leitungsnummer, Klemme, Ader, Artikel)', () => {
    const query = q(
      '1',
      SearchScopes.filter(
        (s) =>
          !(
            [
              'text',
              'deviceDescription',
              'deviceProperty',
              'pageTitle',
              'pageField',
              'projectProperty',
            ] as string[]
          ).includes(s),
      ),
    );
    const hits = searchProject(state, query).hits.filter(
      (h) => !(h.scope === 'stripEntry' && h.field === 'description'),
    );
    expect(hits.length).toBeGreaterThan(0);
    const cs = must(
      run(
        query,
        hits.map((h) => h.key),
        'ZZ',
      ),
    );
    expect(cs.changes).toEqual([]);
  });

  it('Neuprüfung: geänderte Felder werden übersprungen', () => {
    const query = q('K1', ['text']);
    const hits = searchProject(state, query).hits;
    const changed = apply(state, [
      {
        kind: 'pageObject',
        id: t1.id,
        before: t1 as PageObject,
        after: { ...t1, content: 'anders' } as PageObject,
      },
    ]);
    const cs = must(
      createReplaceCommand(
        query,
        hits.map((h) => h.key),
        'K9',
      ).prepare({ state: changed, generateId: ids }),
    );
    expect(cs.changes.map((c) => c.id)).toEqual([t2.id]);
  });

  it('Grenzen: zu lang → tooLong, leerer Text → emptyValue', () => {
    const query = q('K1', ['text']);
    const keys = searchProject(state, query).hits.map((h) => h.key);
    const long = run(query, keys, 'x'.repeat(PageObjectLimits.maxTextLength));
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    if (!long.ok) expect(long.error.params).toMatchObject({ reason: 'tooLong' });
    const o = text(page1.id, 'K1');
    const s2 = apply(state, [
      { kind: 'pageObject', id: o.id, before: null, after: o as PageObject },
    ]);
    const hit = searchProject(s2, query).hits.find((h) => h.entityId === o.id);
    const empty = createReplaceCommand(query, [hit?.key ?? ''], '').prepare({
      state: s2,
      generateId: ids,
    });
    expect(empty.ok).toBe(false);
  });

  it('Text auf gesperrtem Layer ist nicht ersetzbar', () => {
    const locked = [...state.layers.values()].find((l) => l.locked);
    const target = locked ?? [...state.layers.values()][0];
    if (target === undefined) throw new Error('Layer');
    const s2 = apply(state, [
      { kind: 'layer', id: target.id, before: target, after: { ...target, locked: true } },
      ...(locked === undefined ? [] : []),
    ]);
    const o = text(page1.id, 'gesperrt K1', target.id);
    const s3 = apply(s2, [{ kind: 'pageObject', id: o.id, before: null, after: o as PageObject }]);
    const hit = searchProject(s3, q('gesperrt', ['text'])).hits[0];
    expect(hit?.replaceable).toBe(false);
  });
});

describe('Budget', () => {
  it(`Suche über 500 Seiten / 50 000 Objekte ≤ ${String(SearchLimits.searchBudgetMs)} ms (Median)`, () => {
    const gen = createSequentialIdGenerator('search-perf');
    const snap = buildEmptySnapshot();
    const pages: Page[] = [];
    const objects: PageObject[] = [];
    const layer = snap.layers[0]?.id ?? '';
    for (let i = 0; i < 500; i++) {
      const page: Page = {
        id: gen(),
        kind: 'schematic',
        functionNodeId: null,
        locationNodeId: null,
        number: i + 1,
        title: `Seite ${String(i)}`,
        format: 'A3',
        orientation: 'landscape',
        templateId: BuiltinIds.defaultTitleBlockTemplate,
        gridSize: null,
        fieldValues: {},
      };
      pages.push(page);
      for (let j = 0; j < 100; j++)
        objects.push(
          text(
            page.id,
            `Beschriftung ${String(i)}-${String(j)}${j % 50 === 0 ? ' Klemme' : ''}`,
            layer,
            gen(),
          ),
        );
    }
    const big = must(
      createDocumentState({
        ...snap,
        pages: [...snap.pages, ...pages],
        pageObjects: objects,
      }),
    );
    const query = q('klemme', SearchScopes);
    const first = searchProject(big, query);
    expect(first.hits).toHaveLength(500 * 2);
    const ms = bestMedianMs(5, () => void searchProject(big, query), {
      budget: SearchLimits.searchBudgetMs,
    });
    expect(ms).toBeLessThanOrEqual(SearchLimits.searchBudgetMs);
  });
});
