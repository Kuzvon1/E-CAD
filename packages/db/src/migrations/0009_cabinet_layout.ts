import type { Migration } from '@ecad/core';

/**
 * Migration 9 `cabinet_layout` (ADR 0050). NIE ändern: sie ist durch die Golden-Fixtures `schema-v8.ecad`
 * (Migration) und `schema-v9.ecad` (Endzustand) abgesichert.
 *
 * Additiv: Tabellen für Schränke, Montageflächen, Schienen, Kanäle und Platzierungen; Spalte
 * `page_object.cabinet_surface_id` (nur Ansichten); Layer `cabinet`; Projekteinstellung `cabinet`. Bestehende
 * Zeilen bleiben unverändert (neue Spalte NULL). Alle Seed-Werte sind eingefrorene Literale und werden bewusst
 * NICHT aus @ecad/core importiert. „Neu“ legt den Layer an, aber keinen Schrank.
 */

const CABINET_SETTINGS_V9 = {
  fallbackWidth: 4_500,
  fallbackHeight: 8_000,
  fallbackTerminalWidth: 600,
  fallbackAccessoryWidth: 200,
  defaultClearance: { top: 1_000, right: 0, bottom: 1_000, left: 0 },
  collisionTolerance: 10,
  ductMaxFillPercent: 40,
  wireDiameters: [
    { crossSection: 250, diameter: 160 },
    { crossSection: 340, diameter: 180 },
    { crossSection: 500, diameter: 230 },
    { crossSection: 750, diameter: 250 },
    { crossSection: 1_000, diameter: 270 },
    { crossSection: 1_500, diameter: 320 },
    { crossSection: 2_500, diameter: 380 },
    { crossSection: 4_000, diameter: 440 },
    { crossSection: 6_000, diameter: 500 },
    { crossSection: 10_000, diameter: 650 },
    { crossSection: 16_000, diameter: 760 },
    { crossSection: 25_000, diameter: 950 },
    { crossSection: 35_000, diameter: 1_100 },
  ],
  lengthEndAllowance: 10_000,
  lengthTransitionAllowance: 50_000,
  lengthReservePercent: 10,
  potentialWiring: 'chain',
};

const LAYER_V9 = {
  id: '00000000-0000-4000-8000-000000000113',
  builtinKey: 'cabinet',
  color: '#000000',
  lineWidth: 25,
  sortOrder: 12,
} as const;

export const cabinetLayout: Migration = {
  version: 9,
  name: 'cabinet_layout',
  up(ctx) {
    ctx.exec(`
      CREATE TABLE cabinet (
        id                TEXT PRIMARY KEY,
        name              TEXT NOT NULL,
        location_node_id  TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED,
        data              TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX cabinet_by_name ON cabinet (name);
      CREATE UNIQUE INDEX cabinet_by_location ON cabinet (COALESCE(location_node_id, ''));

      CREATE TABLE cabinet_surface (
        id          TEXT PRIMARY KEY,
        cabinet_id  TEXT NOT NULL REFERENCES cabinet (id) DEFERRABLE INITIALLY DEFERRED,
        sort_index  INTEGER NOT NULL,
        name        TEXT NOT NULL,
        data        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX cabinet_surface_by_name ON cabinet_surface (cabinet_id, name);

      CREATE TABLE cabinet_rail (
        id          TEXT PRIMARY KEY,
        surface_id  TEXT NOT NULL REFERENCES cabinet_surface (id) DEFERRABLE INITIALLY DEFERRED,
        name        TEXT NOT NULL,
        data        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX cabinet_rail_by_name ON cabinet_rail (surface_id, name);

      CREATE TABLE cabinet_duct (
        id          TEXT PRIMARY KEY,
        surface_id  TEXT NOT NULL REFERENCES cabinet_surface (id) DEFERRABLE INITIALLY DEFERRED,
        name        TEXT NOT NULL,
        data        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX cabinet_duct_by_name ON cabinet_duct (surface_id, name);

      CREATE TABLE cabinet_placement (
        id          TEXT PRIMARY KEY,
        device_id   TEXT NOT NULL REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED,
        rail_id     TEXT REFERENCES cabinet_rail (id) DEFERRABLE INITIALLY DEFERRED,
        surface_id  TEXT REFERENCES cabinet_surface (id) DEFERRABLE INITIALLY DEFERRED,
        data        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
        CHECK (rail_id IS NULL OR surface_id IS NULL)
      ) STRICT;
      CREATE UNIQUE INDEX cabinet_placement_by_device ON cabinet_placement (device_id);
      CREATE INDEX cabinet_placement_by_rail ON cabinet_placement (rail_id) WHERE rail_id IS NOT NULL;
      CREATE INDEX cabinet_placement_by_surface ON cabinet_placement (surface_id) WHERE surface_id IS NOT NULL;

      ALTER TABLE page_object ADD COLUMN cabinet_surface_id TEXT
        REFERENCES cabinet_surface (id) DEFERRABLE INITIALLY DEFERRED;
      CREATE INDEX page_object_by_cabinet_surface ON page_object (cabinet_surface_id) WHERE cabinet_surface_id IS NOT NULL;
    `);

    ctx.run(
      'INSERT INTO layer (id, name, builtin_key, color, line_width, line_type, visible, locked, printable, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        LAYER_V9.id,
        '',
        LAYER_V9.builtinKey,
        LAYER_V9.color,
        LAYER_V9.lineWidth,
        'solid',
        1,
        0,
        1,
        LAYER_V9.sortOrder,
      ],
    );
    ctx.run(
      "UPDATE project_settings SET data = json_set(data, '$.cabinet', json(?)) WHERE id = 1",
      [JSON.stringify(CABINET_SETTINGS_V9)],
    );
  },
};
