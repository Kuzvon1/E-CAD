// Erzeugt test/fixtures/schema-v6.ecad (Golden-Fixture, ADR 0031) aus test/fixtures/schema-v6.snapshot.json
// (einmalig aus buildGoldenTerminalCableDocument() erzeugt, seitdem eingefroren).
// WICHTIG: Die Fixture ist EINGEFROREN. Dieses Skript nur ausführen, wenn sie nicht existiert.
// Absichtlich unabhängig vom Produktivcode: handgeschriebenes DDL von Schema v6 (v5 + Klemmen-/Kabeltabellen, Spalte cable_core_id), eigene Zeilenabbildung;
// einzige Quelle ist die Snapshot-JSON-Datei (zugleich die Erwartung im Test).
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../test/fixtures');
const target = resolve(dir, 'schema-v6.ecad');
if (existsSync(target)) {
  process.stderr.write(`Fixture exists, refusing to overwrite: ${target}\n`);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
const snap = JSON.parse(readFileSync(resolve(dir, 'schema-v6.snapshot.json'), 'utf8'));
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
  CREATE TABLE project_symbol (id TEXT PRIMARY KEY, library_id TEXT NOT NULL, symbol_key TEXT NOT NULL, library_version TEXT NOT NULL DEFAULT '', connection_grid INTEGER NOT NULL, definition TEXT NOT NULL CHECK (json_valid(definition))) STRICT;
  CREATE UNIQUE INDEX project_symbol_by_source ON project_symbol (library_id, symbol_key);
  CREATE TABLE device (id TEXT PRIMARY KEY, function_node_id TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED, location_node_id TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED, product_code TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', properties TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(properties))) STRICT;
  CREATE INDEX device_by_designation ON device (function_node_id, location_node_id, product_code);
  CREATE TABLE page_object (id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES page (id) DEFERRABLE INITIALLY DEFERRED, layer_id TEXT NOT NULL REFERENCES layer (id) DEFERRABLE INITIALLY DEFERRED, kind TEXT NOT NULL, z INTEGER NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)), symbol_id TEXT REFERENCES project_symbol (id) DEFERRABLE INITIALLY DEFERRED, device_id TEXT REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED, from_object_id TEXT REFERENCES page_object (id) DEFERRABLE INITIALLY DEFERRED, to_object_id TEXT REFERENCES page_object (id) DEFERRABLE INITIALLY DEFERRED, potential_id TEXT REFERENCES potential (id) DEFERRABLE INITIALLY DEFERRED, cable_core_id TEXT REFERENCES cable_core (id) DEFERRABLE INITIALLY DEFERRED) STRICT;
  CREATE TABLE potential (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE UNIQUE INDEX potential_by_name ON potential (name);
  CREATE INDEX page_object_by_from ON page_object (from_object_id) WHERE from_object_id IS NOT NULL;
  CREATE INDEX page_object_by_to ON page_object (to_object_id) WHERE to_object_id IS NOT NULL;
  CREATE INDEX page_object_by_potential ON page_object (potential_id) WHERE potential_id IS NOT NULL;
  CREATE INDEX page_object_by_page ON page_object (page_id, layer_id, z);
  CREATE INDEX page_by_structure ON page (function_node_id, location_node_id, number);
  CREATE INDEX page_object_by_device ON page_object (device_id) WHERE device_id IS NOT NULL;
  CREATE INDEX page_object_by_symbol ON page_object (symbol_id) WHERE symbol_id IS NOT NULL;
  CREATE TABLE terminal_type (id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE UNIQUE INDEX terminal_type_by_name ON terminal_type (name);
  CREATE TABLE terminal_strip (id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED, kind TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE UNIQUE INDEX terminal_strip_by_device ON terminal_strip (device_id);
  CREATE TABLE strip_entry (id TEXT PRIMARY KEY, strip_id TEXT NOT NULL REFERENCES terminal_strip (id) DEFERRABLE INITIALLY DEFERRED, sort_index INTEGER NOT NULL, kind TEXT NOT NULL, terminal_type_id TEXT REFERENCES terminal_type (id) DEFERRABLE INITIALLY DEFERRED, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE INDEX strip_entry_by_strip ON strip_entry (strip_id, sort_index);
  CREATE INDEX strip_entry_by_type ON strip_entry (terminal_type_id) WHERE terminal_type_id IS NOT NULL;
  CREATE TABLE terminal_bridge (id TEXT PRIMARY KEY, strip_id TEXT NOT NULL REFERENCES terminal_strip (id) DEFERRABLE INITIALLY DEFERRED, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE INDEX terminal_bridge_by_strip ON terminal_bridge (strip_id);
  CREATE TABLE cable_type (id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE UNIQUE INDEX cable_type_by_name ON cable_type (name);
  CREATE TABLE cable (id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED, cable_type_id TEXT REFERENCES cable_type (id) DEFERRABLE INITIALLY DEFERRED, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE UNIQUE INDEX cable_by_device ON cable (device_id);
  CREATE INDEX cable_by_type ON cable (cable_type_id) WHERE cable_type_id IS NOT NULL;
  CREATE TABLE cable_core (id TEXT PRIMARY KEY, cable_id TEXT NOT NULL REFERENCES cable (id) DEFERRABLE INITIALLY DEFERRED, sort_index INTEGER NOT NULL, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE INDEX cable_core_by_cable ON cable_core (cable_id, sort_index);
  CREATE INDEX page_object_by_cable_core ON page_object (cable_core_id) WHERE cable_core_id IS NOT NULL;
  INSERT INTO schema_migrations VALUES (1, 'initial_schema', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (2, 'document_model', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (3, 'devices_and_symbols', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (4, 'wires_and_potentials', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (5, 'cross_references', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (6, 'terminals_and_cables', '${T}', '0.0.0');
  INSERT INTO project VALUES (1, '00000000-0000-4000-8000-000000000006', 'Fixture-Projekt v6', 'Golden-Fixture Schema v6', '${T}', '${T}', '0.0.0');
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
for (const s of snap.projectSymbols)
  run(
    'INSERT INTO project_symbol VALUES (?, ?, ?, ?, ?, ?)',
    s.id,
    s.libraryId,
    s.definition.key,
    s.libraryVersion,
    s.connectionGrid,
    JSON.stringify(s.definition),
  );
for (const d of snap.devices)
  run(
    'INSERT INTO device VALUES (?, ?, ?, ?, ?, ?)',
    d.id,
    d.functionNodeId,
    d.locationNodeId,
    d.productCode,
    d.description,
    JSON.stringify(d.properties),
  );
for (const p of snap.potentials) {
  const { id, name, type, ...data } = p;
  run('INSERT INTO potential VALUES (?, ?, ?, ?)', id, name, type, JSON.stringify(data));
}
// Klemmen und Kabel (ADR 0031): Spalten wie im DDL, alles Übrige in data
const rest = (o, keys) =>
  JSON.stringify(Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))));
for (const t of snap.terminalTypes)
  run('INSERT INTO terminal_type VALUES (?, ?, ?)', t.id, t.name, rest(t, ['id', 'name']));
for (const s of snap.terminalStrips)
  run(
    'INSERT INTO terminal_strip VALUES (?, ?, ?, ?)',
    s.id,
    s.deviceId,
    s.kind,
    rest(s, ['id', 'deviceId', 'kind']),
  );
for (const e of snap.stripEntries)
  run(
    'INSERT INTO strip_entry VALUES (?, ?, ?, ?, ?, ?)',
    e.id,
    e.stripId,
    e.sortIndex,
    e.kind,
    e.kind === 'terminal' ? e.terminalTypeId : null,
    rest(e, ['id', 'stripId', 'sortIndex', 'kind', 'terminalTypeId']),
  );
for (const b of snap.terminalBridges)
  run('INSERT INTO terminal_bridge VALUES (?, ?, ?)', b.id, b.stripId, rest(b, ['id', 'stripId']));
for (const t of snap.cableTypes)
  run('INSERT INTO cable_type VALUES (?, ?, ?)', t.id, t.name, rest(t, ['id', 'name']));
for (const c of snap.cables)
  run(
    'INSERT INTO cable VALUES (?, ?, ?, ?)',
    c.id,
    c.deviceId,
    c.cableTypeId,
    rest(c, ['id', 'deviceId', 'cableTypeId']),
  );
for (const c of snap.cableCores)
  run(
    'INSERT INTO cable_core VALUES (?, ?, ?, ?)',
    c.id,
    c.cableId,
    c.sortIndex,
    rest(c, ['id', 'cableId', 'sortIndex']),
  );
// Anker-Ziele, Potenzial und Ader nur als Spalten, nicht in data (ADR 0018, 0031)
const target_ = (end) => (end.type === 'free' ? null : end.objectId);
const strip = (end) => {
  if (end.type === 'free') return end;
  const { objectId: _objectId, ...rest } = end;
  return rest;
};
db.exec('PRAGMA defer_foreign_keys = ON; BEGIN');
for (const o of snap.pageObjects) {
  const { id, pageId, layerId, kind, z, symbolId, deviceId, potentialId, cableCoreId, ...data } = o;
  if (kind === 'wire') {
    data.from = strip(o.from);
    data.to = strip(o.to);
  }
  run(
    'INSERT INTO page_object VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    pageId,
    layerId,
    kind,
    z,
    JSON.stringify(data),
    kind === 'symbol' ? symbolId : null,
    kind === 'symbol' || kind === 'cableDefinition' ? deviceId : null,
    kind === 'wire' ? target_(o.from) : null,
    kind === 'wire' ? target_(o.to) : null,
    kind === 'potentialConnector' ? potentialId : null,
    kind === 'wire' ? (cableCoreId ?? null) : null,
  );
}
db.exec('COMMIT');
db.exec('PRAGMA application_id = 1162035524; PRAGMA user_version = 6;');
db.close();
process.stdout.write(`Wrote ${target}\n`);
