import type { Migration } from '@ecad/core';

/**
 * Migration 6 `terminals_and_cables` (ADR 0031). NIE ändern: sie ist durch die Golden-Fixtures
 * `schema-v5.ecad` (Migration) und `schema-v6.ecad` (Endzustand) abgesichert.
 *
 * Additiv: Tabellen für Klemmentypen, Klemmenleisten/Steckverbinder, Einträge, Brücken, Kabeltypen,
 * Kabel und Adern; Spalte `page_object.cable_core_id` (nur Leitungen); Layer `cables`;
 * Projekteinstellungen `terminals` und `reports`. Bestehende Daten bleiben unverändert (neue Spalte
 * NULL). Alle Seed-Werte stehen als eingefrorene Literale hier und werden bewusst NICHT aus
 * @ecad/core importiert. „Neu“ legt keine Typen, Leisten oder Kabel an.
 */

const TERMINAL_SETTINGS_V6 = {
  entryNumbering: 'fillGaps',
  labelMode: 'name',
  insertEndBrackets: true,
};

const REPORT_SETTINGS_V6 = {
  pageFormat: 'A3',
  orientation: 'landscape',
  templateId: null,
};

const LAYER_V6 = {
  id: '00000000-0000-4000-8000-000000000112',
  builtinKey: 'cables',
  color: '#000000',
  lineWidth: 25,
  sortOrder: 11,
} as const;

export const terminalsAndCables: Migration = {
  version: 6,
  name: 'terminals_and_cables',
  up(ctx) {
    ctx.exec(`
      CREATE TABLE terminal_type (
        id    TEXT PRIMARY KEY,
        name  TEXT NOT NULL,
        data  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX terminal_type_by_name ON terminal_type (name);

      CREATE TABLE terminal_strip (
        id         TEXT PRIMARY KEY,
        device_id  TEXT NOT NULL REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED,
        kind       TEXT NOT NULL,
        data       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX terminal_strip_by_device ON terminal_strip (device_id);

      CREATE TABLE strip_entry (
        id                TEXT PRIMARY KEY,
        strip_id          TEXT NOT NULL REFERENCES terminal_strip (id) DEFERRABLE INITIALLY DEFERRED,
        sort_index        INTEGER NOT NULL,
        kind              TEXT NOT NULL,
        terminal_type_id  TEXT REFERENCES terminal_type (id) DEFERRABLE INITIALLY DEFERRED,
        data              TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE INDEX strip_entry_by_strip ON strip_entry (strip_id, sort_index);
      CREATE INDEX strip_entry_by_type ON strip_entry (terminal_type_id) WHERE terminal_type_id IS NOT NULL;

      CREATE TABLE terminal_bridge (
        id        TEXT PRIMARY KEY,
        strip_id  TEXT NOT NULL REFERENCES terminal_strip (id) DEFERRABLE INITIALLY DEFERRED,
        data      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE INDEX terminal_bridge_by_strip ON terminal_bridge (strip_id);

      CREATE TABLE cable_type (
        id    TEXT PRIMARY KEY,
        name  TEXT NOT NULL,
        data  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX cable_type_by_name ON cable_type (name);

      CREATE TABLE cable (
        id             TEXT PRIMARY KEY,
        device_id      TEXT NOT NULL REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED,
        cable_type_id  TEXT REFERENCES cable_type (id) DEFERRABLE INITIALLY DEFERRED,
        data           TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX cable_by_device ON cable (device_id);
      CREATE INDEX cable_by_type ON cable (cable_type_id) WHERE cable_type_id IS NOT NULL;

      CREATE TABLE cable_core (
        id          TEXT PRIMARY KEY,
        cable_id    TEXT NOT NULL REFERENCES cable (id) DEFERRABLE INITIALLY DEFERRED,
        sort_index  INTEGER NOT NULL,
        data        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE INDEX cable_core_by_cable ON cable_core (cable_id, sort_index);

      ALTER TABLE page_object ADD COLUMN cable_core_id TEXT
        REFERENCES cable_core (id) DEFERRABLE INITIALLY DEFERRED;
      CREATE INDEX page_object_by_cable_core ON page_object (cable_core_id) WHERE cable_core_id IS NOT NULL;
    `);

    ctx.run(
      'INSERT INTO layer (id, name, builtin_key, color, line_width, line_type, visible, locked, printable, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        LAYER_V6.id,
        '',
        LAYER_V6.builtinKey,
        LAYER_V6.color,
        LAYER_V6.lineWidth,
        'solid',
        1,
        0,
        1,
        LAYER_V6.sortOrder,
      ],
    );
    ctx.run(
      "UPDATE project_settings SET data = json_set(data, '$.terminals', json(?), '$.reports', json(?)) WHERE id = 1",
      [JSON.stringify(TERMINAL_SETTINGS_V6), JSON.stringify(REPORT_SETTINGS_V6)],
    );
  },
};
