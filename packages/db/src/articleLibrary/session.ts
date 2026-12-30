import { randomUUID } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  ArticleLibraryLimits,
  ArticleSuggestLimits,
  ecadError,
  err,
  ok,
  type ArticleCandidateFilter,
  type ArticleCandidateList,
  type ArticleData,
  type ArticleImportMode,
  type ArticleKey,
  type ArticleLibraryInfo,
  type ArticleLibraryRecord,
  type ArticleLibrarySession,
  type ArticleSearchQuery,
  type ArticleSearchResult,
  type ArticleUpsertReport,
  type EcadError,
  type EcadResult,
  type Logger,
} from '@ecad/core';
import { pragmaNumber, sqliteErrorCode } from '../sqlite';
import {
  CountColumns,
  countsFor,
  normalizeKey,
  parseArticleJson,
  searchTextFor,
  serializeArticle,
  sortKeyFor,
} from './articleCodec';
import type { ArticleValidator } from './validateLocal';

const MAX_WORDS = 16;
const MAX_TEXT = 512;
const eclassPrefixRe = /^\d{2}(?:-\d{2}){0,3}$/;

export interface SessionDeps {
  readonly db: DatabaseSync;
  readonly path: string;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly validate: ArticleValidator;
}

/** Fehler von `node:sqlite` beim Lesen/Schreiben in `EcadError` übersetzen. */
export function sqliteFailure(error: unknown, path: string, writing: boolean): EcadError {
  const code = sqliteErrorCode(error);
  const detail = error instanceof Error ? error.message : String(error);
  if (code === 3 || code === 5 || code === 6 || code === 8 || code === 14 || code === 23) {
    return ecadError('FILE_ACCESS_DENIED', { path }, detail);
  }
  if (code === 11 || code === 26) return ecadError('FILE_CORRUPT', { path }, detail);
  if (writing) return ecadError('SAVE_FAILED', { path }, detail);
  return ecadError('INTERNAL', { path }, detail);
}

function validation(
  field: string,
  reason: string,
  extra?: Record<string, string | number>,
): EcadError {
  return ecadError('VALIDATION_FAILED', { field, reason, ...extra }, `${field}: ${reason}`);
}

interface Row {
  library_id: string;
  modified_at: string;
  manufacturer: string;
  order_number: string;
  /** `null`, wenn die Zeile in `article_data` fehlt. */
  data: string | null;
}

export class ArticleLibrarySessionImpl implements ArticleLibrarySession {
  private db: DatabaseSync | null;
  private readonly cache = new Map<string, StatementSync>();
  private invalidLogged = false;

  constructor(private readonly deps: SessionDeps) {
    this.db = deps.db;
  }

  private open(): DatabaseSync | EcadError {
    return this.db ?? ecadError('NO_PROJECT_OPEN', { path: this.deps.path }, 'Session is closed');
  }

  private stmt(db: DatabaseSync, sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (s === undefined) {
      s = db.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  info(): EcadResult<ArticleLibraryInfo> {
    const db = this.open();
    if (!('prepare' in db)) return err(db);
    try {
      const row = this.stmt(db, 'SELECT count(*) AS n FROM article').get();
      return ok({
        path: this.deps.path,
        schemaVersion: pragmaNumber(db, 'user_version'),
        articleCount: Number(row?.['n'] ?? 0),
      });
    } catch (error) {
      return err(sqliteFailure(error, this.deps.path, false));
    }
  }

  search(query: ArticleSearchQuery): EcadResult<ArticleSearchResult> {
    const db = this.open();
    if (!('prepare' in db)) return err(db);
    if (typeof query.text !== 'string' || query.text.length > MAX_TEXT) {
      return err(validation('text', 'invalid'));
    }
    if (
      !Number.isSafeInteger(query.limit) ||
      query.limit < 1 ||
      query.limit > ArticleLibraryLimits.maxSearchLimit
    ) {
      return err(validation('limit', 'outOfRange'));
    }
    if (!Number.isSafeInteger(query.offset) || query.offset < 0) {
      return err(validation('offset', 'outOfRange'));
    }
    const words = query.text
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w !== '');
    if (words.length > MAX_WORDS) return err(validation('text', 'tooManyWords'));
    for (const [field, value] of [
      ['manufacturer', query.manufacturer],
      ['category', query.category],
      ['eclassPrefix', query.eclassPrefix],
    ] as const) {
      if (value !== undefined && typeof value !== 'string')
        return err(validation(field, 'invalid'));
    }
    if (
      query.eclassPrefix !== undefined &&
      query.eclassPrefix !== '' &&
      !eclassPrefixRe.test(query.eclassPrefix)
    ) {
      return err(validation('eclassPrefix', 'invalid'));
    }

    const where: string[] = [];
    const params: (string | number)[] = [];
    for (const w of words) {
      where.push('instr(search_text, ?) > 0');
      params.push(w);
    }
    if (query.manufacturer !== undefined && query.manufacturer !== '') {
      where.push('manufacturer = ?');
      params.push(query.manufacturer);
    }
    if (query.category !== undefined && query.category !== '') {
      where.push('category = ?');
      params.push(query.category);
    }
    if (query.eclassPrefix !== undefined && query.eclassPrefix !== '') {
      where.push('substr(eclass_code, 1, ?) = ?');
      params.push(query.eclassPrefix.length, query.eclassPrefix);
    }
    const clause = where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`;
    const bindParams = (extra: (string | number)[] = []): (string | number)[] => [
      ...params,
      ...extra,
    ];
    try {
      // `+sort_key`: kein Indexlauf (zufällige Zugriffe), stattdessen Tabellenscan + Top-N-Sortierung.
      const rows = this.stmt(
        db,
        `SELECT library_id, modified_at, manufacturer, order_number, count(*) OVER () AS total
         FROM article${clause} ORDER BY +sort_key, library_id LIMIT ? OFFSET ?`,
      ).all(...bindParams([query.limit, query.offset])) as unknown as (Omit<Row, 'data'> & {
        total: number;
      })[];
      let total = rows[0]?.total ?? 0;
      if (rows.length === 0 && query.offset > 0) {
        total = Number(
          this.stmt(db, `SELECT count(*) AS n FROM article${clause}`).get(...bindParams())?.['n'] ??
            0,
        );
      }
      const dataStmt = this.stmt(db, 'SELECT data FROM article_data WHERE library_id = ?');
      const items: ArticleLibraryRecord[] = [];
      for (const r of rows) {
        const d = dataStmt.get(r.library_id) as unknown as { data: string } | undefined;
        const record = this.readRecord({ ...r, data: d?.data ?? null });
        if (record !== null) items.push(record);
      }
      return ok({ total, items, skippedInvalid: rows.length - items.length });
    } catch (error) {
      return err(sqliteFailure(error, this.deps.path, false));
    }
  }

  /**
   * Datei ist fremder Inhalt: jeden Datensatz beim Lesen prüfen. Ein ungültiger Datensatz (auch: Schlüssel in
   * `data` passt nicht zu den Spalten) liefert `null` und macht den übrigen Stamm nicht unbrauchbar.
   */
  private readRecord(row: Row): ArticleLibraryRecord | null {
    const data = this.parseRecord(row.data);
    if (data?.manufacturer === row.manufacturer && data.orderNumber === row.order_number) {
      return { ...data, libraryId: row.library_id, modifiedAt: row.modified_at };
    }
    if (!this.invalidLogged) {
      this.invalidLogged = true;
      this.deps.logger.warn('article library contains invalid records; they are skipped', {
        libraryId: row.library_id,
      });
    }
    return null;
  }

  private parseRecord(json: string | null): ArticleData | null {
    if (json === null) return null;
    try {
      const checked = this.deps.validate(parseArticleJson(json));
      return checked.ok ? checked.value : null;
    } catch {
      return null;
    }
  }

  getByKeys(keys: readonly ArticleKey[]): EcadResult<readonly ArticleLibraryRecord[]> {
    const db = this.open();
    if (!('prepare' in db)) return err(db);
    if (!Array.isArray(keys) || keys.length > ArticleLibraryLimits.maxKeysPerRequest) {
      return err(validation('keys', 'tooMany'));
    }
    try {
      const select = this.stmt(
        db,
        `SELECT a.library_id, a.modified_at, a.manufacturer, a.order_number, d.data
         FROM article a JOIN article_data d USING (library_id)
         WHERE a.manufacturer = ? AND a.order_number = ?`,
      );
      const seen = new Set<string>();
      const out: ArticleLibraryRecord[] = [];
      for (const raw of keys) {
        if (!isKey(raw)) return err(validation('keys', 'invalid'));
        const k = normalizeKey(raw);
        const id = `${k.manufacturer}\u0000${k.orderNumber}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const row = select.get(k.manufacturer, k.orderNumber) as unknown as Row | undefined;
        const record = row === undefined ? null : this.readRecord(row);
        if (record !== null) out.push(record);
      }
      return ok(out);
    } catch (error) {
      return err(sqliteFailure(error, this.deps.path, false));
    }
  }

  upsert(
    records: readonly ArticleData[],
    mode: ArticleImportMode,
  ): EcadResult<ArticleUpsertReport> {
    const db = this.open();
    if (!('prepare' in db)) return err(db);
    if ((mode as string) !== 'addNew' && (mode as string) !== 'addAndUpdate')
      return err(validation('mode', 'invalid'));
    if (!Array.isArray(records) || records.length > ArticleLibraryLimits.maxRecordsPerUpsert) {
      return err(validation('records', 'tooMany'));
    }

    // Erst alles prüfen, dann schreiben: ein ungültiger Datensatz bricht ab, bevor die Datei berührt wird.
    // Doppelte Schlüssel im Stapel: der letzte gilt.
    const unique = new Map<string, ArticleData>();
    let skipped = 0;
    for (let i = 0; i < records.length; i++) {
      const checked = this.deps.validate(records[i]);
      if (!checked.ok) {
        const params = { ...(checked.error.params ?? {}), index: i };
        return err({ ...checked.error, params });
      }
      const id = `${checked.value.manufacturer}\u0000${checked.value.orderNumber}`;
      if (unique.has(id)) skipped++;
      unique.set(id, checked.value);
    }

    const modifiedAt = this.deps.now().toISOString();
    let added = 0;
    let inserted = 0;
    let updated = 0;
    let unchanged = 0;
    try {
      db.exec('BEGIN IMMEDIATE');
    } catch (error) {
      return err(sqliteFailure(error, this.deps.path, true));
    }
    try {
      const select = this.stmt(
        db,
        `SELECT a.library_id, a.modified_at, a.manufacturer, a.order_number, d.data
         FROM article a LEFT JOIN article_data d USING (library_id)
         WHERE a.manufacturer = ? AND a.order_number = ?`,
      );
      const insert = this.stmt(
        db,
        `INSERT INTO article (library_id, manufacturer, order_number, category, eclass_code, search_text, sort_key, modified_at, ${CountColumns.join(', ')})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertData = this.stmt(db, 'INSERT INTO article_data (library_id, data) VALUES (?, ?)');
      const updateData = this.stmt(
        db,
        `INSERT INTO article_data (library_id, data) VALUES (?, ?)
         ON CONFLICT (library_id) DO UPDATE SET data = excluded.data`,
      );
      const update = this.stmt(
        db,
        `UPDATE article SET category = ?, eclass_code = ?, search_text = ?, sort_key = ?, modified_at = ?,
           ${CountColumns.map((c) => `${c} = ?`).join(', ')}
         WHERE library_id = ?`,
      );
      const count = Number(this.stmt(db, 'SELECT count(*) AS n FROM article').get()?.['n'] ?? 0);
      for (const data of unique.values()) {
        const json = serializeArticle(data);
        const existing = select.get(data.manufacturer, data.orderNumber) as unknown as
          Row | undefined;
        if (existing === undefined) {
          if (count + inserted + 1 > ArticleLibraryLimits.maxArticles) {
            throw new LimitExceeded();
          }
          const libraryId = randomUUID();
          insert.run(
            libraryId,
            data.manufacturer,
            data.orderNumber,
            data.category,
            data.eclassCode,
            searchTextFor(data),
            sortKeyFor(data),
            modifiedAt,
            ...countsFor(data),
          );
          insertData.run(libraryId, json);
          inserted++;
          added++;
        } else if (existing.data === json) {
          if (mode === 'addNew') skipped++;
          else unchanged++;
        } else {
          // Ein ungültiger Datensatz gilt als nicht vorhanden und wird auch bei `addNew` überschrieben.
          const invalid = this.readRecord(existing) === null;
          if (mode === 'addNew' && !invalid) {
            skipped++;
            continue;
          }
          update.run(
            data.category,
            data.eclassCode,
            searchTextFor(data),
            sortKeyFor(data),
            modifiedAt,
            ...countsFor(data),
            existing.library_id,
          );
          updateData.run(existing.library_id, json);
          if (invalid) added++;
          else updated++;
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      this.rollback(db);
      if (error instanceof LimitExceeded) return err(validation('records', 'libraryFull'));
      this.deps.logger.error('article upsert failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      return err(sqliteFailure(error, this.deps.path, true));
    }
    return ok({ added, updated, unchanged, skipped });
  }

  deleteByKeys(keys: readonly ArticleKey[]): EcadResult<number> {
    const db = this.open();
    if (!('prepare' in db)) return err(db);
    if (!Array.isArray(keys) || keys.length > ArticleLibraryLimits.maxKeysPerRequest) {
      return err(validation('keys', 'tooMany'));
    }
    if (!keys.every(isKey)) return err(validation('keys', 'invalid'));
    try {
      db.exec('BEGIN IMMEDIATE');
    } catch (error) {
      return err(sqliteFailure(error, this.deps.path, true));
    }
    try {
      const del = this.stmt(db, 'DELETE FROM article WHERE manufacturer = ? AND order_number = ?');
      let deleted = 0;
      for (const raw of keys) {
        const k = normalizeKey(raw);
        deleted += Number(del.run(k.manufacturer, k.orderNumber).changes);
      }
      db.exec('COMMIT');
      return ok(deleted);
    } catch (error) {
      this.rollback(db);
      return err(sqliteFailure(error, this.deps.path, true));
    }
  }

  listManufacturers(): EcadResult<readonly string[]> {
    return this.distinct('manufacturer');
  }

  listCategories(): EcadResult<readonly string[]> {
    return this.distinct('category');
  }

  /**
   * Vorauswahl für den Vorschlag. Die Bedingungen sind notwendig, nicht hinreichend: Wechsler zuerst gegen Wechsler,
   * Schließer und Öffner je für sich gegen gleichartige Kontakte und die übrigen Wechsler. Ob ein Wechsler beide
   * zugleich deckt, entscheidet core `SuggestArticles`. Ungültige Datensätze fehlen im Ergebnis. Artikel mit Zubehör, aber
   * ohne Angabe zu Funktionen fallen schon hier weg, sonst verbrauchten sie die Obergrenze; die leere Liste bleibt.
   */
  listCandidates(filter: ArticleCandidateFilter): EcadResult<ArticleCandidateList> {
    const db = this.open();
    if (!('prepare' in db)) return err(db);
    const { changeovers, normallyOpen, normallyClosed } = filter;
    for (const [field, value] of Object.entries({ changeovers, normallyOpen, normallyClosed })) {
      if (!Number.isSafeInteger(value) || value < 0) return err(validation(field, 'outOfRange'));
    }
    try {
      // Die erste Bedingung steht wörtlich im Teilindex; nur so benutzt SQLite ihn.
      const rows = this.stmt(
        db,
        `SELECT a.library_id, a.modified_at, a.manufacturer, a.order_number, d.data
         FROM article a LEFT JOIN article_data d USING (library_id)
         WHERE (a.has_functions = 1 OR a.has_accessories = 1)
           AND (a.has_accessories = 1
             OR (a.contacts_co >= ?1
               AND a.contacts_no + a.contacts_co - ?1 >= ?2
               AND a.contacts_nc + a.contacts_co - ?1 >= ?3))
           AND (a.has_functions = 1
             OR CASE WHEN json_valid(d.data) THEN json_type(d.data, '$.functions') = 'array' END)
         ORDER BY a.sort_key, a.library_id LIMIT ?4`,
      ).all(
        changeovers,
        normallyOpen,
        normallyClosed,
        ArticleSuggestLimits.maxCandidates + 1,
      ) as unknown as Row[];
      const articles: ArticleData[] = [];
      for (const row of rows.slice(0, ArticleSuggestLimits.maxCandidates)) {
        const record = this.readRecord(row);
        if (record === null) continue;
        const { libraryId: _id, modifiedAt: _at, ...data } = record;
        articles.push(data);
      }
      return ok({ articles, truncated: rows.length > ArticleSuggestLimits.maxCandidates });
    } catch (error) {
      return err(sqliteFailure(error, this.deps.path, false));
    }
  }

  private distinct(column: 'manufacturer' | 'category'): EcadResult<readonly string[]> {
    const db = this.open();
    if (!('prepare' in db)) return err(db);
    try {
      const rows = this.stmt(
        db,
        `SELECT DISTINCT ${column} AS v FROM article WHERE ${column} <> '' ORDER BY v`,
      ).all();
      return ok(rows.map((r) => String(r['v'])));
    } catch (error) {
      return err(sqliteFailure(error, this.deps.path, false));
    }
  }

  private rollback(db: DatabaseSync): void {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Transaktion ist bereits beendet.
    }
  }

  close(): void {
    const db = this.db;
    if (db === null) return;
    this.db = null;
    this.cache.clear();
    try {
      db.close();
    } catch (error) {
      this.deps.logger.warn('closing article library failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

function isKey(k: unknown): k is ArticleKey {
  return (
    typeof k === 'object' &&
    k !== null &&
    typeof (k as Record<string, unknown>)['manufacturer'] === 'string' &&
    typeof (k as Record<string, unknown>)['orderNumber'] === 'string'
  );
}

class LimitExceeded extends Error {}
