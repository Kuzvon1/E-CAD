// Erzeugt test/fixtures/schema-v1.ecad (Golden-Fixture, ADR 0006).
// WICHTIG: Die Fixture ist EINGEFROREN. Dieses Skript nur ausführen, wenn sie nicht existiert.
// Es ist absichtlich unabhängig vom Produktivcode (handgeschriebenes DDL von Schema v1).
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const target = resolve(dirname(fileURLToPath(import.meta.url)), '../test/fixtures/schema-v1.ecad');
if (existsSync(target)) {
  process.stderr.write(`Fixture exists, refusing to overwrite: ${target}\n`);
  process.exit(1);
}
mkdirSync(dirname(target), { recursive: true });

const db = new DatabaseSync(target);
db.exec(`
  PRAGMA journal_mode = DELETE;
  CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL) STRICT;
  CREATE TABLE project (id INTEGER PRIMARY KEY CHECK (id = 1), project_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, modified_at TEXT NOT NULL, created_with_app_version TEXT NOT NULL) STRICT;
  CREATE TABLE file_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  INSERT INTO schema_migrations VALUES (1, 'initial_schema', '2026-01-01T00:00:00.000Z', '0.0.0');
  INSERT INTO project VALUES (1, '00000000-0000-4000-8000-000000000001', 'Fixture-Projekt', 'Golden-Fixture Schema v1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '0.0.0');
  INSERT INTO file_meta VALUES ('last_saved_with_app_version', '0.0.0');
  PRAGMA application_id = 1162035524;
  PRAGMA user_version = 1;
`);
db.close();
process.stdout.write(`Wrote ${target}\n`);
