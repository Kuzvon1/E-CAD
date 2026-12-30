import {
  chmodSync,
  copyFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ArticleLibraryFile,
  ArticleLibraryLimits,
  type ArticleData,
  type ArticleLibrarySession,
  type Migration,
} from '@ecad/core';
import {
  createArticleLibraryStore,
  createArticleLibraryStoreWith,
} from '../src/articleLibrary/index';
import { articleLibraryMigrations } from '../src/articleLibrary/migrations';
import { fixedNow, makeTempDir, memoryLogger, removeDir } from './helpers';

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

function art(over: Partial<ArticleData> = {}): ArticleData {
  return {
    manufacturer: 'Beispielwerk Nord',
    orderNumber: 'BN-100',
    typeDesignation: 'HS 3x25A',
    description: 'Hauptschalter 3-polig 25 A',
    category: 'Schalter',
    unit: 'piece',
    price: { amount: 489_000, currency: 'EUR' },
    dimensions: { width: 4500, height: 9000, depth: 6800 },
    datasheetUrl: 'https://example.invalid/bn-100.pdf',
    eclassCode: '27-37-14-01',
    eclassVersion: '14.0',
    accessories: [],
    properties: { ratedCurrent: '25 A' },
    ...over,
  };
}

function store(extra: { now?: () => Date } = {}) {
  return createArticleLibraryStore({
    logger: memoryLogger(),
    now: extra.now ?? (() => fixedNow),
    appVersion: '0.0.0-test',
  });
}

function must<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(r.error.code);
  return r.value;
}

function openNew(path = join(root, 'a.ecadparts')): ArticleLibrarySession {
  return must(store().open(path, { createIfMissing: true }));
}

const q = (text: string, extra: object = {}) => ({ text, offset: 0, limit: 500, ...extra });
const bytes = (p: string) => readFileSync(p);

describe('open', () => {
  it('legt fehlende Datei an (Kennung, Version, leer)', () => {
    const path = join(root, 'sub', 'a.ecadparts');
    const s = openNew(path);
    expect(must(s.info())).toEqual({ path, schemaVersion: 2, articleCount: 0 });
    s.close();
    const db = new DatabaseSync(path, { readOnly: true });
    expect(db.prepare('PRAGMA application_id').get()).toEqual({
      application_id: ArticleLibraryFile.applicationId,
    });
    db.close();
  });

  it('createIfMissing=false → FILE_NOT_FOUND', () => {
    const r = store().open(join(root, 'x.ecadparts'), { createIfMissing: false });
    expect(!r.ok && r.error.code).toBe('FILE_NOT_FOUND');
  });

  it('relativer Pfad → VALIDATION_FAILED', () => {
    const r = store().open('a.ecadparts', { createIfMissing: true });
    expect(!r.ok && r.error.code).toBe('VALIDATION_FAILED');
  });

  it('Daten bleiben nach Schließen/Öffnen erhalten', () => {
    const path = join(root, 'a.ecadparts');
    const s = openNew(path);
    must(s.upsert([art()], 'addNew'));
    s.close();
    const s2 = must(store().open(path, { createIfMissing: false }));
    expect(must(s2.info()).articleCount).toBe(1);
    s2.close();
  });

  it('Datei ohne SQLite-Kopf → NOT_AN_ECAD_FILE', () => {
    const path = join(root, 'junk.ecadparts');
    writeFileSync(path, 'das ist keine Datenbank, nur Text '.repeat(10));
    const r = store().open(path, { createIfMissing: true });
    expect(!r.ok && r.error.code).toBe('NOT_AN_ECAD_FILE');
  });

  it('beschädigte Datei → Fehler, Datei unverändert', () => {
    const path = join(root, 'a.ecadparts');
    const s = openNew(path);
    must(
      s.upsert(
        Array.from({ length: 300 }, (_, i) => art({ orderNumber: `X-${String(i)}` })),
        'addNew',
      ),
    );
    s.close();
    const broken = Buffer.from(bytes(path));
    for (let i = 4096; i < broken.length; i++) broken[i] = 0xab;
    writeFileSync(path, broken);
    const r = store().open(path, { createIfMissing: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(['FILE_CORRUPT', 'NOT_AN_ECAD_FILE']).toContain(r.error.code);
    expect(bytes(path).equals(broken)).toBe(true);
  });

  it('fremde application_id (z. B. Projektdatei) → FILE_CORRUPT, unverändert', () => {
    const path = join(root, 'foreign.ecadparts');
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE t (a); PRAGMA application_id = 1162035524; PRAGMA user_version = 1');
    db.close();
    const before = bytes(path);
    const r = store().open(path, { createIfMissing: true });
    expect(!r.ok && r.error.code).toBe('FILE_CORRUPT');
    expect(!r.ok && r.error.params?.['reason']).toBe('foreignApplicationId');
    expect(bytes(path).equals(before)).toBe(true);
  });

  it('SQLite-Datei ohne Kennung → FILE_CORRUPT', () => {
    const path = join(root, 'plain.sqlite');
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE t (a)');
    db.close();
    const r = store().open(path, { createIfMissing: true });
    expect(!r.ok && r.error.code).toBe('FILE_CORRUPT');
  });

  it('neuere Schemaversion → SCHEMA_TOO_NEW, unverändert, keine Sicherung', () => {
    const path = join(root, 'a.ecadparts');
    openNew(path).close();
    const db = new DatabaseSync(path);
    db.exec('PRAGMA user_version = 3');
    db.close();
    const before = bytes(path);
    const r = store().open(path, { createIfMissing: false });
    expect(!r.ok && r.error.code).toBe('SCHEMA_TOO_NEW');
    expect(!r.ok && r.error.params).toMatchObject({ fileVersion: 3, appVersion: 2 });
    expect(bytes(path).equals(before)).toBe(true);
    expect(readdirSync(root).filter((n) => n.includes('.bak-'))).toEqual([]);
  });

  it('fremde Schemaobjekte (Trigger) → UNEXPECTED_SCHEMA_OBJECT', () => {
    const path = join(root, 'a.ecadparts');
    openNew(path).close();
    const db = new DatabaseSync(path);
    db.exec('CREATE TRIGGER x AFTER INSERT ON article BEGIN SELECT 1; END');
    db.close();
    const r = store().open(path, { createIfMissing: false });
    expect(!r.ok && r.error.code).toBe('UNEXPECTED_SCHEMA_OBJECT');
  });

  it('Verzeichnis als Pfad → NOT_AN_ECAD_FILE', () => {
    const r = store().open(root, { createIfMissing: true });
    expect(!r.ok && r.error.code).toBe('NOT_AN_ECAD_FILE');
  });

  it('schreibgeschützte Datei: Lesen geht, Schreiben → FILE_ACCESS_DENIED', () => {
    const path = join(root, 'a.ecadparts');
    const s = openNew(path);
    must(s.upsert([art()], 'addNew'));
    s.close();
    chmodSync(path, 0o444);
    try {
      const r = store().open(path, { createIfMissing: false });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(must(r.value.search(q(''))).total).toBe(1);
      const w = r.value.upsert([art({ orderNumber: 'NEU' })], 'addNew');
      expect(!w.ok && w.error.code).toBe('FILE_ACCESS_DENIED');
      const d = r.value.deleteByKeys([
        { manufacturer: 'Beispielwerk Nord', orderNumber: 'BN-100' },
      ]);
      expect(!d.ok && d.error.code).toBe('FILE_ACCESS_DENIED');
      expect(must(r.value.info()).articleCount).toBe(1);
      r.value.close();
    } finally {
      chmodSync(path, 0o666);
    }
  });
});

describe('Migrationskette', () => {
  const next: Migration = {
    version: 3,
    name: 'add_note',
    up(ctx) {
      ctx.exec("ALTER TABLE library_info ADD COLUMN note TEXT NOT NULL DEFAULT ''");
    },
  };
  const broken: Migration = {
    version: 3,
    name: 'broken',
    up(ctx) {
      ctx.exec('CREATE TABLE half (a)');
      ctx.exec('SELECT * FROM does_not_exist');
    },
  };
  const opts = () => ({ logger: memoryLogger(), now: () => fixedNow, appVersion: 't' });

  it('v2 → v3: Sicherung <name>.bak-v2 vorher, Daten bleiben, Version 3', () => {
    const path = join(root, 'a.ecadparts');
    const s = openNew(path);
    must(s.upsert([art()], 'addNew'));
    s.close();
    const s2 = must(
      createArticleLibraryStoreWith(opts(), {
        migrations: [...articleLibraryMigrations, next],
      }).open(path, { createIfMissing: false }),
    );
    expect(must(s2.info())).toMatchObject({ schemaVersion: 3, articleCount: 1 });
    s2.close();
    const bak = `${path}.bak-v2`;
    expect(existsSync(bak)).toBe(true);
    const db = new DatabaseSync(bak, { readOnly: true });
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 2 });
    db.close();
  });

  it('vorhandene Sicherung wird nicht überschrieben (nummeriert)', () => {
    const path = join(root, 'a.ecadparts');
    openNew(path).close();
    copyFileSync(path, `${path}.bak-v2`);
    must(
      createArticleLibraryStoreWith(opts(), {
        migrations: [...articleLibraryMigrations, next],
      }).open(path, { createIfMissing: false }),
    ).close();
    expect(existsSync(`${path}.bak-v2.1`)).toBe(true);
  });

  it('fehlgeschlagene Migration → MIGRATION_FAILED, Datei wie vorher', () => {
    const path = join(root, 'a.ecadparts');
    const s = openNew(path);
    must(s.upsert([art()], 'addNew'));
    s.close();
    const r = createArticleLibraryStoreWith(opts(), {
      migrations: [...articleLibraryMigrations, broken],
    }).open(path, { createIfMissing: false });
    expect(!r.ok && r.error.code).toBe('MIGRATION_FAILED');
    const again = must(store().open(path, { createIfMissing: false }));
    expect(must(again.info())).toMatchObject({ schemaVersion: 2, articleCount: 1 });
    again.close();
  });

  it('Migrationsliste ohne Lücken wird verlangt', () => {
    expect(() =>
      createArticleLibraryStoreWith(opts(), {
        migrations: [...articleLibraryMigrations, { ...next, version: 4 }],
      }),
    ).toThrow();
  });
});

describe('Suche', () => {
  let s: ArticleLibrarySession;
  beforeEach(() => {
    s = openNew();
    must(
      s.upsert(
        [
          art({ orderNumber: 'BN-10', description: 'Schütz 3-polig', category: 'Schütze' }),
          art({
            orderNumber: 'BN-2',
            description: 'Schütz 4-polig',
            category: 'Schütze',
            eclassCode: '27-37-14-02',
          }),
          art({
            orderNumber: 'BN-1',
            description: 'Taster rot',
            category: 'Taster',
            eclassCode: '27-37-12-01',
          }),
          art({
            manufacturer: 'Beispielwerk Süd',
            orderNumber: 'BS_100%',
            description: 'Relais 100%',
            category: 'Relais',
            eclassCode: '',
          }),
          art({
            manufacturer: 'Beispielwerk Süd',
            orderNumber: 'BSX100',
            description: 'Relais x',
            category: 'Relais',
            eclassCode: '',
          }),
        ],
        'addNew',
      ),
    );
  });
  afterEach(() => {
    s.close();
  });

  it('leerer Text liefert alle, natürlich sortiert', () => {
    const r = must(s.search(q('')));
    expect(r.total).toBe(5);
    expect(r.items.map((i) => i.orderNumber)).toEqual([
      'BN-1',
      'BN-2',
      'BN-10',
      'BSX100',
      'BS_100%',
    ]);
  });

  it('alle Wörter, ohne Groß-/Kleinschreibung, Teilwort', () => {
    expect(must(s.search(q('SCHÜTZ polig'))).total).toBe(2);
    expect(must(s.search(q('schütz 3-'))).items.map((i) => i.orderNumber)).toEqual(['BN-10']);
    expect(must(s.search(q('bn-2 beispielwerk'))).total).toBe(1);
    expect(must(s.search(q('schütz taster'))).total).toBe(0);
  });

  it('% und _ sind keine Platzhalter', () => {
    expect(must(s.search(q('100%'))).items.map((i) => i.orderNumber)).toEqual(['BS_100%']);
    expect(must(s.search(q('BS_100'))).total).toBe(1);
    expect(must(s.search(q('%'))).total).toBe(1);
    expect(must(s.search(q('_'))).total).toBe(1);
  });

  it('Filter Hersteller, Warengruppe, ECLASS-Präfix, kombiniert', () => {
    expect(must(s.search(q('', { manufacturer: 'Beispielwerk Süd' }))).total).toBe(2);
    expect(must(s.search(q('', { category: 'Schütze' }))).total).toBe(2);
    expect(must(s.search(q('', { eclassPrefix: '27-37' }))).total).toBe(3);
    expect(must(s.search(q('', { eclassPrefix: '27-37-14' }))).total).toBe(2);
    expect(must(s.search(q('', { eclassPrefix: '27-37-14-02' }))).total).toBe(1);
    expect(
      must(s.search(q('polig', { category: 'Schütze', eclassPrefix: '27-37-14-02' }))).items.map(
        (i) => i.orderNumber,
      ),
    ).toEqual(['BN-2']);
  });

  it('seitenweise: total bleibt', () => {
    const p = must(s.search({ text: '', offset: 1, limit: 2 }));
    expect(p.total).toBe(5);
    expect(p.items.map((i) => i.orderNumber)).toEqual(['BN-2', 'BN-10']);
    expect(must(s.search({ text: '', offset: 10, limit: 2 })).items).toEqual([]);
  });

  it('Datensatz enthält libraryId und modifiedAt', () => {
    const item = must(s.search(q('BN-1 taster'))).items[0];
    expect(item?.libraryId).toMatch(/^[0-9a-f-]{36}$/);
    expect(item?.modifiedAt).toBe(fixedNow.toISOString());
    expect(item).toMatchObject({ orderNumber: 'BN-1', description: 'Taster rot' });
  });

  it('ungültige Anfragen → VALIDATION_FAILED', () => {
    for (const bad of [
      { text: '', offset: 0, limit: 0 },
      { text: '', offset: 0, limit: ArticleLibraryLimits.maxSearchLimit + 1 },
      { text: '', offset: -1, limit: 5 },
      { text: '', offset: 0.5, limit: 5 },
      { text: 'x'.repeat(600), offset: 0, limit: 5 },
      { text: '', offset: 0, limit: 5, eclassPrefix: "27' OR 1=1" },
      { text: Array.from({ length: 20 }, () => 'a').join(' '), offset: 0, limit: 5 },
    ]) {
      const r = s.search(bad);
      expect(!r.ok && r.error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('SQL-Injektion im Suchtext ist wirkungslos', () => {
    expect(must(s.search(q("'; DROP TABLE article; --"))).total).toBe(0);
    expect(must(s.info()).articleCount).toBe(5);
  });

  it('listManufacturers/listCategories', () => {
    expect(must(s.listManufacturers())).toEqual(['Beispielwerk Nord', 'Beispielwerk Süd']);
    expect(must(s.listCategories())).toEqual(['Relais', 'Schütze', 'Taster']);
  });
});

describe('ungültige Datensätze in einer .ecadparts-Datei (M6 Review W1)', () => {
  const badKey = { manufacturer: 'Beispielwerk Nord', orderNumber: 'BN-100' };
  const others = ['BN-1', 'BN-2', 'BN-3'];

  /** Drei gültige Datensätze und BN-100, dessen Daten verfälscht werden. */
  function corrupted(sql: string, ...params: string[]): ArticleLibrarySession {
    const path = join(root, 'a.ecadparts');
    const first = openNew(path);
    must(first.upsert([art(), ...others.map((orderNumber) => art({ orderNumber }))], 'addNew'));
    first.close();
    const db = new DatabaseSync(path);
    db.prepare(
      `${sql} WHERE library_id = (SELECT library_id FROM article WHERE order_number = 'BN-100')`,
    ).run(...params);
    db.close();
    return must(store().open(path, { createIfMissing: false }));
  }

  const setData = (data: string) => corrupted('UPDATE article_data SET data = ?', data);

  it.each([
    ['kein JSON', '{'],
    ['null', 'null'],
    ['falsche Form', '{"manufacturer":1}'],
    ['Skript-Link', JSON.stringify(art({ datasheetUrl: 'javascript:alert(1)' }))],
    ['fremder Schlüssel', JSON.stringify(art({ orderNumber: 'ANDERS' }))],
  ])('%s: übersprungen und gezählt, gilt als nicht vorhanden', (_name, data) => {
    const s = setData(data);
    const found = must(s.search(q('')));
    expect(found.items.map((i) => i.orderNumber)).toEqual(others);
    expect(found).toMatchObject({ total: 4, skippedInvalid: 1 });
    expect(must(s.getByKeys([badKey]))).toEqual([]);
    s.close();
  });

  it.each(['addNew', 'addAndUpdate'] as const)('upsert (%s) repariert den Datensatz', (mode) => {
    const s = setData('{');
    expect(must(s.upsert([art()], mode))).toEqual({
      added: 1,
      updated: 0,
      unchanged: 0,
      skipped: 0,
    });
    expect(must(s.getByKeys([badKey]))).toHaveLength(1);
    expect(must(s.search(q('')))).toMatchObject({ total: 4, skippedInvalid: 0 });
    s.close();
  });

  it('fehlende Zeile in article_data: übersprungen, per upsert reparierbar', () => {
    const s = corrupted('DELETE FROM article_data');
    expect(must(s.search(q('')))).toMatchObject({ total: 4, skippedInvalid: 1 });
    expect(must(s.upsert([art()], 'addAndUpdate')).added).toBe(1);
    expect(must(s.getByKeys([badKey]))).toHaveLength(1);
    s.close();
  });

  it('deleteByKeys löscht den ungültigen Datensatz', () => {
    const s = setData('{');
    expect(must(s.deleteByKeys([badKey]))).toBe(1);
    expect(must(s.search(q('')))).toMatchObject({ total: 3, skippedInvalid: 0 });
    s.close();
  });
});

describe('getByKeys / deleteByKeys', () => {
  it('normalisiert Schlüssel, überspringt Unbekannte, dedupliziert', () => {
    const s = openNew();
    must(s.upsert([art(), art({ orderNumber: 'BN-200' })], 'addNew'));
    const r = must(
      s.getByKeys([
        { manufacturer: '  Beispielwerk   Nord ', orderNumber: ' BN-100' },
        { manufacturer: 'Beispielwerk Nord', orderNumber: 'BN-100' },
        { manufacturer: 'Beispielwerk Nord', orderNumber: 'bn-100' },
        { manufacturer: 'Nobody', orderNumber: 'BN-200' },
        { manufacturer: 'Beispielwerk Nord', orderNumber: 'BN-200' },
      ]),
    );
    expect(r.map((x) => x.orderNumber)).toEqual(['BN-100', 'BN-200']);
    const tooMany = s.getByKeys(
      Array.from({ length: ArticleLibraryLimits.maxKeysPerRequest + 1 }, () => ({
        manufacturer: 'a',
        orderNumber: 'b',
      })),
    );
    expect(!tooMany.ok && tooMany.error.code).toBe('VALIDATION_FAILED');
    s.close();
  });

  it('deleteByKeys zählt gelöschte, ignoriert Unbekannte', () => {
    const s = openNew();
    must(s.upsert([art(), art({ orderNumber: 'BN-200' })], 'addNew'));
    expect(
      must(
        s.deleteByKeys([
          { manufacturer: 'Beispielwerk Nord', orderNumber: 'BN-100' },
          { manufacturer: 'Beispielwerk Nord', orderNumber: 'NOPE' },
        ]),
      ),
    ).toBe(1);
    expect(must(s.info()).articleCount).toBe(1);
    expect(must(s.deleteByKeys([]))).toBe(0);
    s.close();
  });

  it('nach close() → NO_PROJECT_OPEN, close idempotent', () => {
    const s = openNew();
    s.close();
    s.close();
    const r = s.search(q(''));
    expect(!r.ok && r.error.code).toBe('NO_PROJECT_OPEN');
    const u = s.upsert([art()], 'addNew');
    expect(!u.ok && u.error.code).toBe('NO_PROJECT_OPEN');
  });
});

describe('upsert', () => {
  it('addNew: vorhandene bleiben unverändert; Zähler', () => {
    const s = openNew();
    expect(must(s.upsert([art(), art({ orderNumber: 'B' })], 'addNew'))).toEqual({
      added: 2,
      updated: 0,
      unchanged: 0,
      skipped: 0,
    });
    const r = must(s.upsert([art({ description: 'ANDERS' }), art({ orderNumber: 'C' })], 'addNew'));
    expect(r).toEqual({ added: 1, updated: 0, unchanged: 0, skipped: 1 });
    expect(must(s.search(q('anders'))).total).toBe(0);
    s.close();
  });

  it('addAndUpdate: überschreibt, Gleiches unverändert, modifiedAt nur bei Änderung, libraryId stabil', () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    const s = must(
      store({ now: () => clock }).open(join(root, 'a.ecadparts'), { createIfMissing: true }),
    );
    must(s.upsert([art()], 'addAndUpdate'));
    const first = must(s.search(q(''))).items[0];
    clock = new Date('2026-02-02T00:00:00.000Z');
    expect(must(s.upsert([art()], 'addAndUpdate'))).toEqual({
      added: 0,
      updated: 0,
      unchanged: 1,
      skipped: 0,
    });
    expect(must(s.search(q(''))).items[0]?.modifiedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(must(s.upsert([art({ description: 'Neu', category: 'Neu' })], 'addAndUpdate'))).toEqual({
      added: 0,
      updated: 1,
      unchanged: 0,
      skipped: 0,
    });
    const after = must(s.search(q('neu'))).items[0];
    expect(after?.libraryId).toBe(first?.libraryId);
    expect(after?.modifiedAt).toBe('2026-02-02T00:00:00.000Z');
    expect(must(s.search(q('', { category: 'Neu' }))).total).toBe(1);
    expect(must(s.search(q('', { category: 'Schalter' }))).total).toBe(0);
    s.close();
  });

  it('Schlüssel normalisiert; Groß/Klein bleibt unterscheidend', () => {
    const s = openNew();
    must(s.upsert([art({ orderNumber: '  AB   1 ' })], 'addNew'));
    must(s.upsert([art({ orderNumber: 'ab 1' })], 'addNew'));
    expect(
      must(s.search(q('')))
        .items.map((i) => i.orderNumber)
        .sort(),
    ).toEqual(['AB 1', 'ab 1']);
    s.close();
  });

  it('doppelte Schlüssel im Stapel: der letzte gilt', () => {
    const s = openNew();
    const r = must(
      s.upsert([art({ description: 'eins' }), art({ description: 'zwei' })], 'addNew'),
    );
    expect(r.added).toBe(1);
    expect(must(s.search(q(''))).items[0]?.description).toBe('zwei');
    s.close();
  });

  it('ein ungültiger Datensatz → nichts geschrieben, Index im Fehler', () => {
    const s = openNew();
    must(s.upsert([art()], 'addNew'));
    const r = s.upsert(
      [
        art({ orderNumber: 'N1' }),
        art({ orderNumber: 'N2' }),
        art({ orderNumber: 'N3', eclassCode: 'kaputt' }),
      ],
      'addAndUpdate',
    );
    expect(!r.ok && r.error.code).toBe('VALIDATION_FAILED');
    expect(!r.ok && r.error.params).toMatchObject({ index: 2, field: 'article.eclassCode' });
    expect(must(s.info()).articleCount).toBe(1);
    s.close();
  });

  it('DB-Fehler mitten im Schreiben → Rollback, nichts geschrieben', () => {
    const path = join(root, 'a.ecadparts');
    const s = openNew(path);
    must(s.upsert([art()], 'addNew'));
    const other = new DatabaseSync(path);
    other.exec('ALTER TABLE article RENAME COLUMN sort_key TO sort_key2');
    other.close();
    const r = s.upsert([art({ orderNumber: 'X1' }), art({ orderNumber: 'X2' })], 'addNew');
    expect(r.ok).toBe(false);
    const check = new DatabaseSync(path, { readOnly: true });
    expect(check.prepare('SELECT count(*) AS n FROM article').get()).toEqual({ n: 1 });
    check.close();
    s.close();
  });

  it('Eingabeprüfung lehnt ungültige Daten ab', () => {
    const s = openNew();
    const cases: [string, unknown][] = [
      ['datasheetUrl', art({ datasheetUrl: 'javascript:alert(1)' })],
      ['datasheetUrl', art({ datasheetUrl: 'https://user:pw@example.invalid/x' })],
      ['dimensions', art({ dimensions: { width: -1, height: null, depth: null } })],
      ['price', art({ price: { amount: 1.5, currency: 'EUR' } })],
      ['price', art({ price: { amount: 1, currency: 'eur' } })],
      [
        'accessories',
        art({
          accessories: [
            { manufacturer: 'Beispielwerk Nord', orderNumber: 'BN-100', quantity: 1000 },
          ],
        }),
      ],
      ['manufacturer', art({ manufacturer: '' })],
      ['orderNumber', art({ orderNumber: 'a\u0001b' })],
      ['description', art({ description: 'x'.repeat(501) })],
      ['unit', art({ unit: 'kg' as never })],
      ['properties', art({ properties: { '1bad': 'x' } })],
      ['extra', { ...art(), extra: 1 }],
    ];
    for (const [field, data] of cases) {
      const r = s.upsert([data as ArticleData], 'addNew');
      expect(r.ok, field).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('VALIDATION_FAILED');
        // core meldet Pfade (`article.<feld>…`); verglichen wird das oberste Feld.
        const reported = String(r.error.params?.['field'] ?? '')
          .replace(/^article\./, '')
          .split(/[.[]/)[0];
        expect(reported, field).toBe(field);
      }
    }
    expect(must(s.info()).articleCount).toBe(0);
    const tooMany = s.upsert(
      new Array<ArticleData>(ArticleLibraryLimits.maxRecordsPerUpsert + 1).fill(art()),
      'addNew',
    );
    expect(!tooMany.ok && tooMany.error.code).toBe('VALIDATION_FAILED');
    s.close();
  });

  it('Zubehör, Merkmale, Nullwerte überstehen den Rundlauf', () => {
    const s = openNew();
    const a = art({
      accessories: [
        { manufacturer: 'Beispielwerk Nord', orderNumber: 'ENDPLATTE', quantity: 2500 },
      ],
      properties: { b: '2', a: '1' },
      price: null,
      dimensions: { width: null, height: 100, depth: null },
      datasheetUrl: 'HTTPS://Example.invalid/x',
    });
    must(s.upsert([a], 'addNew'));
    const got = must(s.search(q(''))).items[0];
    expect(got?.accessories).toEqual(a.accessories);
    expect(got?.properties).toEqual({ a: '1', b: '2' });
    expect(got?.price).toBeNull();
    expect(got?.dimensions).toEqual({ width: null, height: 100, depth: null });
    expect(got?.datasheetUrl).toBe('https://Example.invalid/x');
    s.close();
  });
});

describe('zweite Sitzung auf derselben Datei', () => {
  it('sieht Schreibvorgänge der anderen Sitzung', () => {
    const path = join(root, 'a.ecadparts');
    const a = openNew(path);
    const b = must(store().open(path, { createIfMissing: false }));
    must(a.upsert([art()], 'addNew'));
    expect(must(b.search(q(''))).total).toBe(1);
    must(b.upsert([art({ orderNumber: 'B2' })], 'addNew'));
    expect(must(a.info()).articleCount).toBe(2);
    a.close();
    expect(must(b.info()).articleCount).toBe(2);
    b.close();
  });

  it('gesperrte Datei → FILE_ACCESS_DENIED nach busy_timeout, danach wieder nutzbar', () => {
    const path = join(root, 'a.ecadparts');
    const a = openNew(path);
    const blocker = new DatabaseSync(path);
    blocker.exec('BEGIN IMMEDIATE');
    const t0 = performance.now();
    const r = a.upsert([art()], 'addNew');
    expect(!r.ok && r.error.code).toBe('FILE_ACCESS_DENIED');
    expect(performance.now() - t0).toBeGreaterThan(1000);
    blocker.exec('ROLLBACK');
    blocker.close();
    expect(must(a.upsert([art()], 'addNew')).added).toBe(1);
    a.close();
  }, 20_000);
});
