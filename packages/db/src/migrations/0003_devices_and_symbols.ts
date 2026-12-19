import type { Migration } from '@ecad/core';

/**
 * Migration 3 `devices_and_symbols` (ADR 0015). NIE ändern: sie ist durch die Golden-Fixtures
 * `schema-v2.ecad` (Migration) und `schema-v3.ecad` (Endzustand) abgesichert.
 *
 * Alle Seed-Werte stehen als eingefrorene Literale hier und werden bewusst NICHT aus @ecad/core
 * importiert. Bestehende Daten bleiben unverändert (neue Spalten NULL).
 */

const DESIGNATION_SETTINGS_V3 = {
  letterCodeScheme: 'singleLetter',
  numbering: 'fillGaps',
  numberingScope: 'structure',
  displayMode: 'differing',
  autoAssignOnPlace: true,
  renumberOnPaste: true,
};

interface SeedLayer {
  readonly id: string;
  readonly builtinKey: string;
  readonly color: string;
  readonly lineWidth: number;
  readonly sortOrder: number;
}

const LAYERS_V3: readonly SeedLayer[] = [
  {
    id: '00000000-0000-4000-8000-000000000105',
    builtinKey: 'symbols',
    color: '#000000',
    lineWidth: 25,
    sortOrder: 4,
  },
  {
    id: '00000000-0000-4000-8000-000000000106',
    builtinKey: 'deviceTexts',
    color: '#000000',
    lineWidth: 25,
    sortOrder: 5,
  },
  {
    id: '00000000-0000-4000-8000-000000000107',
    builtinKey: 'connectionNames',
    color: '#555555',
    lineWidth: 25,
    sortOrder: 6,
  },
];

export const devicesAndSymbols: Migration = {
  version: 3,
  name: 'devices_and_symbols',
  up(ctx) {
    ctx.exec(`
      CREATE TABLE project_symbol (
        id               TEXT PRIMARY KEY,
        library_id       TEXT NOT NULL,
        symbol_key       TEXT NOT NULL,
        library_version  TEXT NOT NULL DEFAULT '',
        connection_grid  INTEGER NOT NULL,
        definition       TEXT NOT NULL CHECK (json_valid(definition))
      ) STRICT;
      CREATE UNIQUE INDEX project_symbol_by_source ON project_symbol (library_id, symbol_key);

      CREATE TABLE device (
        id                TEXT PRIMARY KEY,
        function_node_id  TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED,
        location_node_id  TEXT REFERENCES structure_node (id) DEFERRABLE INITIALLY DEFERRED,
        product_code      TEXT NOT NULL DEFAULT '',
        description       TEXT NOT NULL DEFAULT '',
        properties        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(properties))
      ) STRICT;
      CREATE INDEX device_by_designation ON device (function_node_id, location_node_id, product_code);

      ALTER TABLE page_object ADD COLUMN symbol_id TEXT
        REFERENCES project_symbol (id) DEFERRABLE INITIALLY DEFERRED;
      ALTER TABLE page_object ADD COLUMN device_id TEXT
        REFERENCES device (id) DEFERRABLE INITIALLY DEFERRED;
      CREATE INDEX page_object_by_device ON page_object (device_id) WHERE device_id IS NOT NULL;
      CREATE INDEX page_object_by_symbol ON page_object (symbol_id) WHERE symbol_id IS NOT NULL;
    `);

    for (const layer of LAYERS_V3) {
      ctx.run(
        'INSERT INTO layer (id, name, builtin_key, color, line_width, line_type, visible, locked, printable, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          layer.id,
          '',
          layer.builtinKey,
          layer.color,
          layer.lineWidth,
          'solid',
          1,
          0,
          1,
          layer.sortOrder,
        ],
      );
    }
    ctx.run(
      "UPDATE project_settings SET data = json_set(data, '$.designation', json(?)) WHERE id = 1",
      [JSON.stringify(DESIGNATION_SETTINGS_V3)],
    );
  },
};
