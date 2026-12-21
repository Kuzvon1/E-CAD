import {
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  closeSync,
  rmSync,
  statSync,
  constants,
} from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ArticleLibraryFile,
  ecadError,
  err,
  ok,
  type ArticleLibraryStore,
  type ArticleLibraryStoreOptions,
  type EcadResult,
  type Migration,
} from '@ecad/core';
import {
  MigrationError,
  applyMigrations,
  latestVersion,
  validateMigrations,
} from '../migrationRunner';
import { pragmaNumber, quickCheckOk, sqliteErrorCode, unexpectedSchemaObjects } from '../sqlite';
import { articleLibraryMigrations } from './migrations';
import { ArticleLibrarySessionImpl, sqliteFailure } from './session';
import { validateArticleDataLocal, type ArticleValidator } from './validateLocal';

const SQLITE_MAGIC = 'SQLite format 3\u0000';
const BUSY_TIMEOUT_MS = 5_000;

export interface ArticleLibraryStoreExtras {
  /** Für `library_info.created_with_app_version`. */
  readonly appVersion?: string;
}

/** Test-Hooks. Nicht Teil des Contracts. */
export interface ArticleLibraryInternals {
  readonly migrations?: readonly Migration[];
  readonly validate?: ArticleValidator;
}

function errnoOf(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const c = error.code;
    return typeof c === 'string' ? c : undefined;
  }
  return undefined;
}

function fsFailure(error: unknown, path: string) {
  const code = errnoOf(error);
  const detail = error instanceof Error ? error.message : String(error);
  if (code === 'ENOENT') return ecadError('FILE_NOT_FOUND', { path }, detail);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY' || code === 'EROFS') {
    return ecadError('FILE_ACCESS_DENIED', { path }, detail);
  }
  return ecadError('INTERNAL', { path }, detail);
}

function readHead(path: string, length: number): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

/** Sicherungsname `<datei>.bak-v<alt>`; existiert er schon, wird nummeriert (nie überschrieben). */
function backupPath(path: string, oldVersion: number): string {
  const base = `${path}.bak-v${String(oldVersion)}`;
  let candidate = base;
  for (let i = 1; existsSync(candidate); i++) candidate = `${base}.${String(i)}`;
  return candidate;
}

export function createArticleLibraryStoreWith(
  options: ArticleLibraryStoreOptions & ArticleLibraryStoreExtras,
  internals: ArticleLibraryInternals = {},
): ArticleLibraryStore {
  const list = internals.migrations ?? articleLibraryMigrations;
  validateMigrations(list);
  const current = latestVersion(list);
  const validate = internals.validate ?? validateArticleDataLocal;
  const appVersion = options.appVersion ?? 'unknown';
  const logger = options.logger.child('db.articleLibrary');

  function configure(db: DatabaseSync): void {
    db.exec(`PRAGMA busy_timeout = ${String(BUSY_TIMEOUT_MS)}`);
    db.exec('PRAGMA trusted_schema = OFF');
    db.exec('PRAGMA foreign_keys = ON');
  }

  function migrate(db: DatabaseSync, path: string): EcadResult<null> {
    try {
      applyMigrations(db, list, { now: options.now().toISOString(), appVersion, logger });
      return ok(null);
    } catch (error) {
      if (error instanceof MigrationError) {
        const cause = sqliteFailure(error.cause, path, true);
        if (cause.code === 'FILE_ACCESS_DENIED') return err(cause);
        return err(
          ecadError(
            'MIGRATION_FAILED',
            { path, version: error.failedVersion, name: error.migrationName },
            error.message,
          ),
        );
      }
      return err(sqliteFailure(error, path, true));
    }
  }

  return {
    open(path, openOptions) {
      if (typeof path !== 'string' || !isAbsolute(path)) {
        return err(ecadError('VALIDATION_FAILED', { field: 'path' }, 'Path must be absolute'));
      }
      const file = resolve(path);
      let db: DatabaseSync | undefined;
      let created = false;
      const closeQuietly = (): void => {
        try {
          db?.close();
        } catch {
          // ignore
        }
      };
      try {
        let size: number | null = null;
        try {
          const s = statSync(file);
          if (s.isDirectory()) {
            return err(
              ecadError(
                'NOT_AN_ECAD_FILE',
                { path: file, reason: 'directory' },
                'Path is a directory',
              ),
            );
          }
          size = s.size;
        } catch (error) {
          if (errnoOf(error) !== 'ENOENT') return err(fsFailure(error, file));
        }

        if (size === null) {
          if (!openOptions.createIfMissing) return err(ecadError('FILE_NOT_FOUND', { path: file }));
          mkdirSync(dirname(file), { recursive: true });
          created = true;
          db = new DatabaseSync(file);
          configure(db);
          const migrated = migrate(db, file);
          if (!migrated.ok) {
            closeQuietly();
            rmSync(file, { force: true });
            return migrated;
          }
          created = false;
          logger.info('article library created', { path: file });
          return ok(
            new ArticleLibrarySessionImpl({ db, path: file, logger, now: options.now, validate }),
          );
        }

        if (readHead(file, SQLITE_MAGIC.length).toString('latin1') !== SQLITE_MAGIC) {
          return err(
            ecadError(
              'NOT_AN_ECAD_FILE',
              { path: file, reason: 'notSqlite' },
              'Not a SQLite header',
            ),
          );
        }

        db = new DatabaseSync(file);
        configure(db);
        const appId = pragmaNumber(db, 'application_id');
        if (appId !== ArticleLibraryFile.applicationId) {
          closeQuietly();
          return err(
            ecadError(
              'FILE_CORRUPT',
              { path: file, reason: 'foreignApplicationId' },
              `application_id ${String(appId)}`,
            ),
          );
        }
        const fileVersion = pragmaNumber(db, 'user_version');
        if (fileVersion > current) {
          closeQuietly();
          return err(
            ecadError(
              'SCHEMA_TOO_NEW',
              { fileVersion, appVersion: current, path: file },
              'File schema is newer than this app supports',
            ),
          );
        }
        if (fileVersion < 1) {
          closeQuietly();
          return err(
            ecadError('FILE_CORRUPT', { path: file, reason: 'noVersion' }, 'user_version is 0'),
          );
        }
        if (!quickCheckOk(db)) {
          closeQuietly();
          return err(
            ecadError('FILE_CORRUPT', { path: file, reason: 'quickCheck' }, 'quick_check failed'),
          );
        }
        const foreign = unexpectedSchemaObjects(db);
        if (foreign.length > 0) {
          closeQuietly();
          return err(
            ecadError(
              'UNEXPECTED_SCHEMA_OBJECT',
              { path: file },
              `Unexpected schema objects: ${foreign.join(', ')}`,
            ),
          );
        }

        if (fileVersion < current) {
          const backup = backupPath(file, fileVersion);
          copyFileSync(file, backup, constants.COPYFILE_EXCL);
          logger.info('article library backup created before migration', {
            backup,
            fromVersion: fileVersion,
            toVersion: current,
          });
          const migrated = migrate(db, file);
          if (!migrated.ok) {
            closeQuietly();
            // Teilweise migrierte Datei durch die Sicherung ersetzen.
            try {
              copyFileSync(backup, file);
            } catch (restoreError) {
              logger.error('restoring article library backup failed', {
                error: restoreError instanceof Error ? restoreError.message : String(restoreError),
              });
            }
            return migrated;
          }
        }
        return ok(
          new ArticleLibrarySessionImpl({ db, path: file, logger, now: options.now, validate }),
        );
      } catch (error) {
        closeQuietly();
        if (created) rmSync(file, { force: true });
        logger.error('opening article library failed', {
          path: file,
          error: error instanceof Error ? error.message : String(error),
        });
        if (sqliteErrorCode(error) === undefined && errnoOf(error) !== undefined) {
          return err(fsFailure(error, file));
        }
        const failure = sqliteFailure(error, file, false);
        if (failure.code === 'INTERNAL') {
          return err(ecadError('FILE_CORRUPT', { path: file }, failure.detail));
        }
        return err(failure);
        return err(sqliteFailure(error, file, false));
      }
    },
  };
}

/** Contract `ArticleLibraryStoreFactory`: Stamm-Datei `*.ecadparts` (ADR 0034/0038). */
export function createArticleLibraryStore(
  options: ArticleLibraryStoreOptions & ArticleLibraryStoreExtras,
): ArticleLibraryStore {
  return createArticleLibraryStoreWith(options);
}
