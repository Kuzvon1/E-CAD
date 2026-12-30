/** M14 T1 Abnahme 4, 7, 8: Artikelstamm Stand 1 → 2, Funktionen und Vorauswahl (ADR 0090). */
import { copyFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  ArticleData,
  ArticleFunction,
  ArticleLibrarySession,
  ContactKind,
  EcadResult,
  Migration,
} from '@ecad/core';
import { sampleFunctions } from '@ecad/core/test-support';
import {
  articleLibraryMigrations,
  createArticleLibraryStore,
  createArticleLibraryStoreWith,
} from '../src/articleLibrary/index';
import { serializeArticle } from '../src/articleLibrary/articleCodec';
import { fixedNow, makeTempDir, memoryLogger, removeDir } from './helpers';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');

let root: string;
const opened: ArticleLibrarySession[] = [];
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  for (const s of opened.splice(0)) s.close();
  await removeDir(root);
});

function must<T>(r: EcadResult<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
const options = () => ({ logger: memoryLogger(), now: () => fixedNow, appVersion: 'test' });

function open(path: string): ArticleLibrarySession {
  const s = must(createArticleLibraryStore(options()).open(path, { createIfMissing: true }));
  opened.push(s);
  return s;
}

interface FixtureRow {
  readonly library_id: string;
  readonly order_number: string;
}
interface Fixture {
  readonly article: readonly FixtureRow[];
  readonly articleData: readonly { readonly library_id: string; readonly data: string }[];
  readonly libraryInfo: readonly unknown[];
}
const snapshot = JSON.parse(
  readFileSync(join(fixtures, 'articles-v1.snapshot.json'), 'utf8'),
) as Fixture;

function copyFixture(): string {
  const path = join(root, 'stamm.ecadparts');
  copyFileSync(join(fixtures, 'articles-v1.ecadparts'), path);
  return path;
}

function all(path: string, sql: string): Record<string, unknown>[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db
      .prepare(sql)
      .all()
      .map((r) => ({ ...r }));
  } finally {
    db.close();
  }
}
function edit(path: string, sql: string, ...params: string[]): void {
  const db = new DatabaseSync(path);
  db.prepare(sql).run(...params);
  db.close();
}

const art = (orderNumber: string, over: Partial<ArticleData> = {}): ArticleData => ({
  manufacturer: 'Beispielwerk Nord',
  orderNumber,
  typeDesignation: '',
  description: '',
  category: '',
  unit: 'piece',
  price: null,
  dimensions: { width: null, height: null, depth: null },
  datasheetUrl: '',
  eclassCode: '',
  eclassVersion: '',
  accessories: [],
  properties: {},
  ...over,
});
const contacts = (kind: ContactKind, n: number): ArticleFunction[] =>
  Array.from({ length: n }, (_, i) => ({
    kind: kind === 'NO' ? 'contactNO' : kind === 'NC' ? 'contactNC' : 'contactCO',
    contactKind: kind,
    circuit: 'auxiliary',
    poles: [[`${String(i)}1`, `${String(i)}2`, ...(kind === 'CO' ? [`${String(i)}4`] : [])]],
  }));
const with_ = (no: number, nc: number, co: number): Partial<ArticleData> => ({
  functions: [...contacts('NO', no), ...contacts('NC', nc), ...contacts('CO', co)],
});

describe('Migration Stand 1 → 2', () => {
  it('Kopie .bak-v1 bytegleich, alle Datensätze gleich, auch der ungültige', () => {
    const path = copyFixture();
    const original = readFileSync(path);
    const s = open(path);
    expect(must(s.info())).toMatchObject({ schemaVersion: 2, articleCount: 12 });
    expect(must(s.search({ text: '', offset: 0, limit: 500 }))).toMatchObject({
      total: 12,
      skippedInvalid: 1,
    });
    s.close();
    expect(readFileSync(`${path}.bak-v1`)).toEqual(original);
    const order = 'ORDER BY a.sort_key, a.library_id';
    expect(
      all(path, `SELECT d.* FROM article_data d JOIN article a USING (library_id) ${order}`),
    ).toEqual(snapshot.articleData);
    expect(all(path, `SELECT a.* FROM article a ${order}`)).toEqual(
      snapshot.article.map((row) => ({
        ...row,
        has_functions: 0,
        contacts_no: 0,
        contacts_nc: 0,
        contacts_co: 0,
        has_accessories: ['BN-2', 'BN-30'].includes(row.order_number) ? 1 : 0,
      })),
    );
    expect(all(path, 'SELECT * FROM library_info ORDER BY key')).toEqual(snapshot.libraryInfo);
    // Zweites Öffnen: nichts mehr zu tun, keine weitere Kopie.
    open(path);
    expect(readdirSync(root).filter((n) => n.includes('.bak-'))).toHaveLength(1);
  });

  it('gültige Artikel ohne Angabe schreiben sich bytegleich (Abnahme 8)', () => {
    const s = open(copyFixture());
    const { items } = must(s.search({ text: '', offset: 0, limit: 500 }));
    expect(items).toHaveLength(11);
    for (const { libraryId, modifiedAt: _m, ...data } of items) {
      expect('functions' in data).toBe(false);
      const stored = snapshot.articleData.find((d) => d.library_id === libraryId)?.data;
      expect(serializeArticle(data)).toBe(stored);
      expect(must(s.upsert([data], 'addAndUpdate')).unchanged).toBe(1);
    }
  });

  it.each([
    ['kein JSON', '{'],
    ['leer', ''],
    ['JSON5', "{accessories:['x']}"],
    ['Zahl', '7'],
    ['Zubehör ist kein Feld', '{"accessories":{"a":1}}'],
    ['Zubehör ist Text', '{"accessories":"[1]"}'],
  ])('beschädigter Datensatz (%s) hält die Migration nicht auf', (_name, data) => {
    const path = copyFixture();
    edit(
      path,
      "UPDATE article_data SET data = ? WHERE library_id = (SELECT library_id FROM article WHERE order_number = 'BN-2')",
      data,
    );
    expect(must(open(path).info()).schemaVersion).toBe(2);
    expect(all(path, "SELECT has_accessories FROM article WHERE order_number = 'BN-2'")).toEqual([
      { has_accessories: 0 },
    ]);
    expect(all(path, 'SELECT data FROM article_data').some((r) => r['data'] === data)).toBe(true);
  });

  it('Fehler mitten in der Migration: Datei bytegleich wiederhergestellt, danach weiter nutzbar', () => {
    const [first, second] = articleLibraryMigrations;
    if (first === undefined || second === undefined) throw new Error('migrations');
    const failing: Migration = {
      ...second,
      up(ctx) {
        second.up(ctx);
        ctx.exec('DELETE FROM article');
        throw new Error('Strom weg');
      },
    };
    const path = copyFixture();
    const original = readFileSync(path);
    const r = createArticleLibraryStoreWith(options(), { migrations: [first, failing] }).open(
      path,
      { createIfMissing: false },
    );
    expect(!r.ok && r.error.code).toBe('MIGRATION_FAILED');
    expect(readFileSync(path)).toEqual(original);
    expect(readFileSync(`${path}.bak-v1`)).toEqual(original);
    expect(must(open(path).info())).toMatchObject({ schemaVersion: 2, articleCount: 12 });
  });

  it('neuere Datei: Meldung mit beiden Zahlen, Datei unverändert, keine Kopie', () => {
    const path = copyFixture();
    edit(path, 'PRAGMA user_version = 3');
    const bytes = readFileSync(path);
    const r = createArticleLibraryStore(options()).open(path, { createIfMissing: true });
    expect(!r.ok && r.error).toMatchObject({
      code: 'SCHEMA_TOO_NEW',
      params: { fileVersion: 3, appVersion: 2 },
    });
    expect(readFileSync(path)).toEqual(bytes);
    expect(existsSync(`${path}.bak-v3`)).toBe(false);
  });
});

describe('Funktionen im Stamm (Abnahme 7)', () => {
  const key = { manufacturer: 'Beispielwerk Nord', orderNumber: 'FN-1' };
  const forms: readonly (readonly ArticleFunction[] | undefined)[] = [
    undefined,
    [],
    sampleFunctions,
  ];

  it('fehlend, leer und gefüllt überstehen Schreiben, Schließen und Öffnen; jeder Wechsel zählt', () => {
    const path = join(root, 'a.ecadparts');
    for (const [i, functions] of [...forms, undefined].entries()) {
      const s = open(path);
      const report = must(s.upsert([art('FN-1', { functions })], 'addAndUpdate'));
      expect(report).toMatchObject(i === 0 ? { added: 1 } : { updated: 1 });
      s.close();
      const [record] = must(open(path).getByKeys([key]));
      expect(record?.functions).toEqual(functions);
      expect('functions' in (record ?? {})).toBe(functions !== undefined);
    }
  });

  it('Zählspalten folgen jedem Schreiben', () => {
    const path = join(root, 'a.ecadparts');
    const s = open(path);
    const counts = () =>
      Object.values(
        all(
          path,
          'SELECT has_functions, contacts_no, contacts_nc, contacts_co, has_accessories FROM article',
        )[0] ?? {},
      );
    const accessories = [{ manufacturer: '', orderNumber: 'Z', quantity: 1000 }];
    // Drei Hauptkontakte und ein Hilfskontakt sind vier Schließer.
    must(s.upsert([art('FN-1', { functions: sampleFunctions, accessories })], 'addNew'));
    expect(counts()).toEqual([1, 4, 0, 1, 1]);
    must(s.upsert([art('FN-1', with_(0, 2, 0))], 'addAndUpdate'));
    expect(counts()).toEqual([1, 0, 2, 0, 0]);
    must(s.upsert([art('FN-1', { functions: [] })], 'addAndUpdate'));
    expect(counts()).toEqual([0, 0, 0, 0, 0]);
  });

  it('ungültige Funktionen: nichts wird geschrieben', () => {
    const s = open(join(root, 'a.ecadparts'));
    const bad = art('B', { functions: contacts('NO', 65) });
    const r = s.upsert([art('A'), bad], 'addNew');
    expect(!r.ok && r.error.params).toMatchObject({ index: 1, field: 'article.functions' });
    expect(must(s.info()).articleCount).toBe(0);
  });
});

describe('listCandidates', () => {
  const filter = (changeovers: number, normallyOpen: number, normallyClosed: number) => ({
    changeovers,
    normallyOpen,
    normallyClosed,
  });
  const seed = (s: ArticleLibrarySession) =>
    must(
      s.upsert(
        [
          art('A10', with_(2, 0, 0)),
          art('A2', with_(1, 1, 0)),
          art('A3', with_(0, 0, 2)),
          art('ohne'),
          art('leer', { functions: [] }),
          art('Zubehör', {
            functions: [],
            accessories: [{ manufacturer: '', orderNumber: 'A10', quantity: 1000 }],
          }),
          // Ohne Angabe nie im Vorschlag, also auch nicht in der Vorauswahl: Er nähme anderen den Platz weg.
          art('Zubehör ohne Angabe', {
            accessories: [{ manufacturer: '', orderNumber: 'A10', quantity: 1000 }],
          }),
        ],
        'addNew',
      ),
    );

  it.each<[string, ReturnType<typeof filter>, string[]]>([
    ['kein Kontakt nötig: alle mit Funktionen', filter(0, 0, 0), ['A2', 'A3', 'A10']],
    ['ein Schließer, auch aus Wechsler', filter(0, 1, 0), ['A2', 'A3', 'A10']],
    ['zwei Schließer', filter(0, 2, 0), ['A3', 'A10']],
    ['ein Öffner', filter(0, 0, 1), ['A2', 'A3']],
    ['ein Wechsler', filter(1, 0, 0), ['A3']],
    ['ein Wechsler und ein Schließer', filter(1, 1, 0), ['A3']],
    ['zwei Wechsler und ein Schließer', filter(2, 1, 0), []],
  ])('%s', (_name, f, expected) => {
    const s = open(join(root, 'a.ecadparts'));
    seed(s);
    const r = must(s.listCandidates(f));
    expect(r.truncated).toBe(false);
    // Natürlich sortiert; Artikel mit Zubehör stehen immer dabei, solche ohne Angabe nie.
    expect(r.articles.map((a) => a.orderNumber)).toEqual([...expected, 'Zubehör']);
  });

  it('liefert reine Artikeldaten; ungültige fehlen; Teilindex wird benutzt', () => {
    const path = join(root, 'a.ecadparts');
    const s = open(path);
    seed(s);
    s.close();
    edit(
      path,
      "UPDATE article_data SET data = '{' WHERE library_id = (SELECT library_id FROM article WHERE order_number = 'A3')",
    );
    const again = open(path);
    const { articles } = must(again.listCandidates(filter(0, 0, 0)));
    expect(articles.map((a) => a.orderNumber)).toEqual(['A2', 'A10', 'Zubehör']);
    expect(articles[1]).toEqual(art('A10', with_(2, 0, 0)));
    const plan = all(
      path,
      `EXPLAIN QUERY PLAN SELECT a.library_id FROM article a
       WHERE (a.has_functions = 1 OR a.has_accessories = 1) ORDER BY a.sort_key, a.library_id`,
    );
    expect(JSON.stringify(plan)).toContain('article_candidates');
  });

  it.each([-1, 0.5, Number.NaN, '1; DROP TABLE article'])('Filterwert %s → Fehler', (value) => {
    const s = open(join(root, 'a.ecadparts'));
    const r = s.listCandidates({ ...filter(0, 0, 0), normallyOpen: value as number });
    expect(!r.ok && r.error.code).toBe('VALIDATION_FAILED');
  });
});
