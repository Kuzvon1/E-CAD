// Erzeugt test/fixtures/schema-v8.ecad (Golden-Fixture, ADR 0044) aus test/fixtures/schema-v8.snapshot.json
// (einmalig aus buildGoldenPlcDocument() erzeugt, seitdem eingefroren).
// WICHTIG: Die Fixture ist EINGEFROREN. Dieses Skript nur ausführen, wenn sie nicht existiert.
// Absichtlich unabhängig vom Produktivcode: handgeschriebenes DDL von Schema v8 (v7 + SPS- und Bustabellen), eigene Zeilenabbildung;
// einzige Quelle ist die Snapshot-JSON-Datei (zugleich die Erwartung im Test).
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../test/fixtures');
const target = resolve(dir, 'schema-v8.ecad');
if (existsSync(target)) {
  process.stderr.write(`Fixture exists, refusing to overwrite: ${target}\n`);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
const snap = JSON.parse(readFileSync(resolve(dir, 'schema-v8.snapshot.json'), 'utf8'));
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

      CREATE TABLE article (
        id            TEXT PRIMARY KEY,
        manufacturer  TEXT NOT NULL,
        order_number  TEXT NOT NULL,
        data          TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX article_by_key ON article (manufacturer, order_number);

      CREATE TABLE article_assignment (
        id                  TEXT PRIMARY KEY,
        article_id          TEXT NOT NULL REFERENCES article (id) DEFERRABLE INITIALLY DEFERRED,
        owner_kind          TEXT NOT NULL
          CHECK (owner_kind IN ('device', 'stripEntry', 'terminalBridge', 'terminalType', 'cableType')),
        device_id           TEXT REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED,
        strip_entry_id      TEXT REFERENCES strip_entry (id) DEFERRABLE INITIALLY DEFERRED,
        terminal_bridge_id  TEXT REFERENCES terminal_bridge (id) DEFERRABLE INITIALLY DEFERRED,
        terminal_type_id    TEXT REFERENCES terminal_type (id) DEFERRABLE INITIALLY DEFERRED,
        cable_type_id       TEXT REFERENCES cable_type (id) DEFERRABLE INITIALLY DEFERRED,
        sort_index          INTEGER NOT NULL,
        data                TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
        CHECK (
          (device_id IS NOT NULL) + (strip_entry_id IS NOT NULL) + (terminal_bridge_id IS NOT NULL)
            + (terminal_type_id IS NOT NULL) + (cable_type_id IS NOT NULL) = 1
          AND CASE owner_kind
            WHEN 'device' THEN device_id IS NOT NULL
            WHEN 'stripEntry' THEN strip_entry_id IS NOT NULL
            WHEN 'terminalBridge' THEN terminal_bridge_id IS NOT NULL
            WHEN 'terminalType' THEN terminal_type_id IS NOT NULL
            WHEN 'cableType' THEN cable_type_id IS NOT NULL
            ELSE 0
          END
        )
      ) STRICT;
      CREATE INDEX article_assignment_by_article ON article_assignment (article_id);
      CREATE INDEX article_assignment_by_device ON article_assignment (device_id, sort_index) WHERE device_id IS NOT NULL;
      CREATE INDEX article_assignment_by_strip_entry ON article_assignment (strip_entry_id, sort_index) WHERE strip_entry_id IS NOT NULL;
      CREATE INDEX article_assignment_by_bridge ON article_assignment (terminal_bridge_id, sort_index) WHERE terminal_bridge_id IS NOT NULL;
      CREATE INDEX article_assignment_by_terminal_type ON article_assignment (terminal_type_id, sort_index) WHERE terminal_type_id IS NOT NULL;
      CREATE INDEX article_assignment_by_cable_type ON article_assignment (cable_type_id, sort_index) WHERE cable_type_id IS NOT NULL;

      CREATE TABLE report_template (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        report_kind  TEXT NOT NULL,
        data         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX report_template_by_name ON report_template (name);

      CREATE TABLE report_definition (
        id                 TEXT PRIMARY KEY,
        report_kind        TEXT NOT NULL,
        section            TEXT NOT NULL CHECK (section IN ('front', 'back')),
        sort_index         INTEGER NOT NULL,
        template_id        TEXT REFERENCES report_template (id) DEFERRABLE INITIALLY DEFERRED,
        frame_template_id  TEXT REFERENCES title_block_template (id) DEFERRABLE INITIALLY DEFERRED,
        data               TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE INDEX report_definition_by_section ON report_definition (section, sort_index);
      CREATE INDEX report_definition_by_template ON report_definition (template_id) WHERE template_id IS NOT NULL;
  CREATE TABLE plc_station (id TEXT PRIMARY KEY, name TEXT NOT NULL, controller_id TEXT REFERENCES plc_station (id) DEFERRABLE INITIALLY DEFERRED, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE UNIQUE INDEX plc_station_by_name ON plc_station (name);
  CREATE INDEX plc_station_by_controller ON plc_station (controller_id) WHERE controller_id IS NOT NULL;
  CREATE TABLE plc_module (id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED, station_id TEXT REFERENCES plc_station (id) DEFERRABLE INITIALLY DEFERRED, rack INTEGER NOT NULL, slot INTEGER NOT NULL, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE UNIQUE INDEX plc_module_by_device ON plc_module (device_id);
  CREATE INDEX plc_module_by_slot ON plc_module (station_id, rack, slot);
  CREATE TABLE plc_channel (id TEXT PRIMARY KEY, module_id TEXT NOT NULL REFERENCES plc_module (id) DEFERRABLE INITIALLY DEFERRED, sort_index INTEGER NOT NULL, name TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE UNIQUE INDEX plc_channel_by_name ON plc_channel (module_id, name);
  CREATE INDEX plc_channel_by_module ON plc_channel (module_id, sort_index);
  CREATE TABLE bus_network (id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE UNIQUE INDEX bus_network_by_name ON bus_network (name);
  CREATE TABLE bus_node (id TEXT PRIMARY KEY, network_id TEXT NOT NULL REFERENCES bus_network (id) DEFERRABLE INITIALLY DEFERRED, device_id TEXT NOT NULL REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED, data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))) STRICT;
  CREATE UNIQUE INDEX bus_node_by_member ON bus_node (network_id, device_id);
  CREATE INDEX bus_node_by_device ON bus_node (device_id);
  INSERT INTO schema_migrations VALUES (1, 'initial_schema', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (2, 'document_model', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (3, 'devices_and_symbols', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (4, 'wires_and_potentials', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (5, 'cross_references', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (6, 'terminals_and_cables', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (7, 'articles_and_report_pages', '${T}', '0.0.0');
  INSERT INTO schema_migrations VALUES (8, 'plc_and_bus', '${T}', '0.0.0');
  INSERT INTO project VALUES (1, '00000000-0000-4000-8000-000000000008', 'Fixture-Projekt v8', 'Golden-Fixture Schema v8', '${T}', '${T}', '0.0.0');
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
// Klemmen und Kabel (ADR 0038): Spalten wie im DDL, alles Übrige in data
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
// Artikel, Zuordnungen, Berichtsvorlagen und -definitionen (ADR 0038): Spalten wie im DDL, alles Übrige in data
for (const a of snap.articles)
  run(
    'INSERT INTO article VALUES (?, ?, ?, ?)',
    a.id,
    a.manufacturer,
    a.orderNumber,
    rest(a, ['id', 'manufacturer', 'orderNumber']),
  );
const ownerKinds = ['device', 'stripEntry', 'terminalBridge', 'terminalType', 'cableType'];
for (const a of snap.articleAssignments)
  run(
    'INSERT INTO article_assignment VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    a.id,
    a.articleId,
    a.owner.kind,
    ...ownerKinds.map((k) => (k === a.owner.kind ? a.owner.id : null)),
    a.sortIndex,
    rest(a, ['id', 'articleId', 'owner', 'sortIndex']),
  );
for (const t of snap.reportTemplates)
  run(
    'INSERT INTO report_template VALUES (?, ?, ?, ?)',
    t.id,
    t.name,
    t.reportKind,
    rest(t, ['id', 'name', 'reportKind']),
  );
for (const d of snap.reportDefinitions)
  run(
    'INSERT INTO report_definition VALUES (?, ?, ?, ?, ?, ?, ?)',
    d.id,
    d.reportKind,
    d.section,
    d.sortIndex,
    d.templateId,
    d.frameTemplateId,
    rest(d, ['id', 'reportKind', 'section', 'sortIndex', 'templateId', 'frameTemplateId']),
  );
// SPS und Bus (ADR 0044): Spalten wie im DDL, alles Übrige in data
for (const s of snap.plcStations)
  run(
    'INSERT INTO plc_station VALUES (?, ?, ?, ?)',
    s.id,
    s.name,
    s.controllerId,
    rest(s, ['id', 'name', 'controllerId']),
  );
for (const m of snap.plcModules)
  run(
    'INSERT INTO plc_module VALUES (?, ?, ?, ?, ?, ?)',
    m.id,
    m.deviceId,
    m.stationId,
    m.rack,
    m.slot,
    rest(m, ['id', 'deviceId', 'stationId', 'rack', 'slot']),
  );
for (const c of snap.plcChannels)
  run(
    'INSERT INTO plc_channel VALUES (?, ?, ?, ?, ?)',
    c.id,
    c.moduleId,
    c.sortIndex,
    c.name,
    rest(c, ['id', 'moduleId', 'sortIndex', 'name']),
  );
for (const n of snap.busNetworks)
  run('INSERT INTO bus_network VALUES (?, ?, ?)', n.id, n.name, rest(n, ['id', 'name']));
for (const n of snap.busNodes)
  run(
    'INSERT INTO bus_node VALUES (?, ?, ?, ?)',
    n.id,
    n.networkId,
    n.deviceId,
    rest(n, ['id', 'networkId', 'deviceId']),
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
db.exec('PRAGMA application_id = 1162035524; PRAGMA user_version = 8;');
db.close();
process.stdout.write(`Wrote ${target}\n`);
