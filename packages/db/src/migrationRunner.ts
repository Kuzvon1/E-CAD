import type { DatabaseSync } from 'node:sqlite';
import type { AppliedMigration, Logger, Migration, MigrationReport } from '@ecad/core';
import { createMigrationContext, pragmaNumber, quickCheckOk } from './sqlite';

export class MigrationError extends Error {
  readonly failedVersion: number;
  readonly migrationName: string;
  constructor(failedVersion: number, migrationName: string, cause: unknown) {
    super(
      `Migration ${String(failedVersion)} (${migrationName}) failed: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      { cause },
    );
    this.name = 'MigrationError';
    this.failedVersion = failedVersion;
    this.migrationName = migrationName;
  }
}

/** Prüft die Migrationsliste (ADR 0006). Wirft bei Programmierfehlern. */
export function validateMigrations(list: readonly Migration[]): void {
  if (list.length === 0) throw new Error('Migration list is empty');
  const names = new Set<string>();
  list.forEach((m, index) => {
    const expected = index + 1;
    if (m.version !== expected) {
      throw new Error(
        `Migration list must be contiguous from 1 without duplicates: expected version ${String(expected)}, got ${String(m.version)}`,
      );
    }
    if (names.has(m.name)) throw new Error(`Duplicate migration name: ${m.name}`);
    names.add(m.name);
  });
}

export function latestVersion(list: readonly Migration[]): number {
  return list.length;
}

export interface ApplyOptions {
  readonly now: string;
  readonly appVersion: string;
  readonly logger: Logger;
}

/**
 * Führt alle ausstehenden Migrationen auf `db` aus (je Migration eine Transaktion).
 * Liefert `null`, wenn nichts zu tun war. Wirft `MigrationError`.
 * `db` muss `foreign_keys = ON` gesetzt haben und darf in keiner Transaktion stehen.
 */
export function applyMigrations(
  db: DatabaseSync,
  list: readonly Migration[],
  options: ApplyOptions,
): MigrationReport | null {
  const from = pragmaNumber(db, 'user_version');
  const applied: AppliedMigration[] = [];
  const ctx = createMigrationContext(db, options.now, options.appVersion);

  for (const migration of list) {
    if (migration.version <= from) continue;
    options.logger.info('applying migration', {
      version: migration.version,
      name: migration.name,
    });
    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up(ctx);
      ctx.run(
        'INSERT INTO schema_migrations (version, name, applied_at, app_version) VALUES (?, ?, ?, ?)',
        [migration.version, migration.name, options.now, options.appVersion],
      );
      db.exec(`PRAGMA user_version = ${String(Math.trunc(migration.version))}`);
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Transaktion ist bereits beendet; nichts zu tun.
      }
      options.logger.error('migration failed', {
        version: migration.version,
        name: migration.name,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new MigrationError(migration.version, migration.name, error);
    }
    applied.push({ version: migration.version, name: migration.name });
  }

  if (applied.length === 0) return null;

  const last = applied[applied.length - 1];
  try {
    const violations = db.prepare('PRAGMA foreign_key_check').all();
    if (violations.length > 0) throw new Error('foreign_key_check reported violations');
    if (!quickCheckOk(db)) throw new Error('quick_check failed after migration');
  } catch (error) {
    throw new MigrationError(last?.version ?? from, last?.name ?? 'post_check', error);
  }

  return { fromVersion: from, toVersion: pragmaNumber(db, 'user_version'), applied };
}
