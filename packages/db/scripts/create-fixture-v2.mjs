// Erzeugt test/fixtures/schema-v2.ecad (Golden-Fixture, ADR 0006/0010) aus test/fixtures/schema-v2.snapshot.json.
// WICHTIG: Die Fixture ist EINGEFROREN. Dieses Skript nur ausführen, wenn sie nicht existiert.
// Es ist absichtlich unabhängig vom Produktivcode: handgeschriebenes DDL von Schema v2 und eigene
// Zeilenabbildung; einzige Quelle ist die Snapshot-JSON-Datei (zugleich die Erwartung im Test).
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../test/fixtures');
const target = resolve(dir, 'schema-v2.ecad');
if (existsSync(target)) {
  process.stderr.write(`Fixture exists, refusing to overwrite: ${target}\n`);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
const snap = JSON.parse(readFileSync(resolve(dir, 'schema-v2.snapshot.json'), 'utf8'));
const T = '2026-01-01T00:00:00.000Z';

const db = new DatabaseSync(target);
db.exec(`
  PRAGMA journal_mode = DELETE;
  CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL) STRICT;
  CREATE TABLE project (id INTEGER PRIMARY KEY CHECK (id = 1), project_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, modified_at TEXT NOT NULL, created_with_app_version TEXT NOT NULL) STRICT;
  CREATE TABLE file_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE project_settings (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL CHECK (json_valid(data))) STRICT;
  CREATE TABLE project_property (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE structure_node (id TEXT PRIMARY KEY, aspect TEXT NOT NULL CHECK (aspect IN ('function', 'location')), parent_id TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED, code TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL) STRICT;
  CREATE TABLE layer (id TEXT PRIMARY KEY, name TEXT NOT NULL, builtin_key TEXT UNIQUE, color TEXT NOT NULL, line_width INTEGER NOT NULL, line_type TEXT NOT NULL, visible INTEGER NOT NULL, locked INTEGER NOT NULL, printable INTEGER NOT NULL, sort_order INTEGER NOT NULL) STRICT;
  CREATE TABLE title_block_template (id TEXT PRIMARY KEY, name TEXT NOT NULL, builtin_key TEXT, definition TEXT NOT NULL CHECK (json_valid(definition))) STRICT;
  CREATE TABLE page (id TEXT PRIMARY KEY, kind TEXT NOT NULL, function_node_id TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED, location_node_id TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED, number INTEGER NOT NULL, title TEXT NOT NULL DEFAULT '', format TEXT NOT NULL, orientation TEXT NOT NULL, template_id TEXT REFERENCES title_block_template (id) DEFERRABLE INITIALLY DEFERRED, grid_size INTEGER, field_values TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(field_values))) STRICT;
  CREATE TABLE page_object (id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES page (id) DEFERRABLE INITIALLY DEFERRED, layer_id TEXT NOT NULL REFERENCES layer (id) DEFERRABLE INITIALLY DEFERRED, kind TEXT NOT NULL, z INTEGER NOT NULL, data TEXT NOT NULL CHECK (json_valid(data))) STRICT;
  CREATE INDEX page_object_by_page ON page_object (page_id, layer_id, z);
  CREATE INDEX page_by_structure ON page (function_node_id, location_node_id, number);
  INSERT INTO schema_migrations VALUES (1, 'initial_schema', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (2, 'document_model', '${T}', '0.0.0');
  INSERT INTO project VALUES (1, '00000000-0000-4000-8000-000000000002', 'Fixture-Projekt v2', 'Golden-Fixture Schema v2', '${T}', '${T}', '0.0.0');
  INSERT INTO file_meta VALUES ('last_saved_with_app_version', '0.0.0');
`);
const run = (sql, ...p) => db.prepare(sql).run(...p);
run('INSERT INTO project_settings VALUES (1, ?)', JSON.stringify(snap.settings));
for (const p of snap.properties) run('INSERT INTO project_property VALUES (?, ?)', p.key, p.value);
for (const n of snap.structureNodes)
  run(
    'INSERT INTO structure_node VALUES (?, ?, ?, ?, ?, ?)',
    n.id,
    n.aspect,
    n.parentId,
    n.code,
    n.description,
    n.sortOrder,
  );
for (const l of snap.layers)
  run(
    'INSERT INTO layer VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    l.id,
    l.name,
    l.builtinKey,
    l.color,
    l.lineWidth,
    l.lineType,
    +l.visible,
    +l.locked,
    +l.printable,
    l.sortOrder,
  );
for (const t of snap.titleBlockTemplates)
  run(
    'INSERT INTO title_block_template VALUES (?, ?, ?, ?)',
    t.id,
    t.name,
    t.builtinKey,
    JSON.stringify(t.definition),
  );
for (const p of snap.pages)
  run(
    'INSERT INTO page VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    p.id,
    p.kind,
    p.functionNodeId,
    p.locationNodeId,
    p.number,
    p.title,
    p.format,
    p.orientation,
    p.templateId,
    p.gridSize,
    JSON.stringify(p.fieldValues),
  );
for (const o of snap.pageObjects) {
  const { id, pageId, layerId, kind, z, ...data } = o;
  run(
    'INSERT INTO page_object VALUES (?, ?, ?, ?, ?, ?)',
    id,
    pageId,
    layerId,
    kind,
    z,
    JSON.stringify(data),
  );
}
db.exec('PRAGMA application_id = 1162035524; PRAGMA user_version = 2;');
db.close();
process.stdout.write(`Wrote ${target}\n`);
