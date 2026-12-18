import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { MigrationContext, SqlParams, SqlValue } from '@ecad/core';

export function openDatabase(path: string, readOnly: boolean): DatabaseSync {
  return new DatabaseSync(path, { readOnly });
}

/** Maskiert einen String als SQL-Literal (für `VACUUM INTO`, das keine Parameter garantiert). */
export function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export function pragmaNumber(db: DatabaseSync, name: string): number {
  const row = db.prepare(`PRAGMA ${name}`).get();
  const value = row === undefined ? undefined : Object.values(row)[0];
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  throw new Error(`PRAGMA ${name} returned no number`);
}

export function pragmaText(db: DatabaseSync, name: string): string {
  const row = db.prepare(`PRAGMA ${name}`).get();
  const value = row === undefined ? undefined : Object.values(row)[0];
  if (typeof value === 'string') return value;
  throw new Error(`PRAGMA ${name} returned no text`);
}

/** `PRAGMA quick_check` liefert genau eine Zeile `ok`, sonst Fehlerbeschreibungen. */
export function quickCheckOk(db: DatabaseSync): boolean {
  const rows = db.prepare('PRAGMA quick_check').all();
  return rows.length === 1 && Object.values(rows[0] ?? {})[0] === 'ok';
}

function isPositional(params: SqlParams): params is readonly SqlValue[] {
  return Array.isArray(params);
}

function bind<T>(
  params: SqlParams | undefined,
  call: (positional: SQLInputValue[], named: Record<string, SQLInputValue> | null) => T,
): T {
  if (params === undefined) return call([], null);
  if (isPositional(params)) return call([...params], null);
  return call([], { ...params });
}

export function createMigrationContext(
  db: DatabaseSync,
  now: string,
  appVersion: string,
): MigrationContext {
  return {
    now,
    appVersion,
    exec(sql) {
      db.exec(sql);
    },
    run(sql, params) {
      const stmt = db.prepare(sql);
      const result = bind(params, (pos, named) =>
        named === null ? stmt.run(...pos) : stmt.run(named),
      );
      return { changes: Number(result.changes) };
    },
    all<Row extends Record<string, SqlValue>>(sql: string, params?: SqlParams): Row[] {
      const stmt = db.prepare(sql);
      return bind(params, (pos, named) =>
        named === null ? stmt.all(...pos) : stmt.all(named),
      ) as unknown as Row[];
    },
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- Signatur laut MigrationContext
    get<Row extends Record<string, SqlValue>>(sql: string, params?: SqlParams): Row | undefined {
      const stmt = db.prepare(sql);
      return bind(params, (pos, named) =>
        named === null ? stmt.get(...pos) : stmt.get(named),
      ) as unknown as Row | undefined;
    },
  };
}

/** Primärer SQLite-Ergebniscode (`errcode & 0xff`) eines Fehlers von node:sqlite, sonst `undefined`. */
export function sqliteErrorCode(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'errcode' in error) {
    const code = error.errcode;
    if (typeof code === 'number') return code & 0xff;
  }
  return undefined;
}

/**
 * Triggers, Views und virtuelle Tabellen (rootpage = 0, unabhängig von der SQL-Schreibweise, z. B. mit
 * Kommentar zwischen den Schlüsselwörtern) kennt kein ECAD-Schema (Stand: alle Versionen). Eine präparierte Datei
 * könnte darüber beim Schreiben Code ausführen; solche Objekte führen zur Ablehnung.
 * Pro Schemaversion erlaubte Objekte würden hier ergänzt.
 */
export function unexpectedSchemaObjects(db: DatabaseSync): string[] {
  return db
    .prepare(
      `SELECT type, name FROM sqlite_schema
       WHERE type IN ('trigger', 'view')
          OR (type = 'table' AND (rootpage = 0 OR ltrim(sql) LIKE 'CREATE VIRTUAL TABLE%'))
       ORDER BY name`,
    )
    .all()
    .map((r) => `${String(r['type'])} ${String(r['name'])}`);
}
