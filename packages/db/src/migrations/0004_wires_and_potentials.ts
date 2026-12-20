import type { Migration } from '@ecad/core';

/**
 * Migration 4 `wires_and_potentials` (ADR 0018). NIE ändern: sie ist durch die Golden-Fixtures
 * `schema-v3.ecad` (Migration) und `schema-v4.ecad` (Endzustand) abgesichert.
 *
 * Alle Seed-Werte stehen als eingefrorene Literale hier und werden bewusst NICHT aus @ecad/core
 * importiert. Bestehende Daten bleiben unverändert (neue Spalten NULL). „Neu“ legt keine Potenziale an.
 */

const WIRE_SETTINGS_V4 = {
  numbering: {
    mode: 'perNet',
    template: '{counter}',
    counterStart: 1,
    counterDigits: 0,
    potentialNets: 'potentialName',
    numberOnDraw: false,
  },
  defaultCrossSection: null,
  defaultColor: null,
  junctionStyle: 'auto',
  defaultRouting: 'auto',
  showWireNumbers: true,
};

interface SeedLayer {
  readonly id: string;
  readonly builtinKey: string;
  readonly color: string;
  readonly lineWidth: number;
  readonly sortOrder: number;
}

const LAYERS_V4: readonly SeedLayer[] = [
  {
    id: '00000000-0000-4000-8000-000000000108',
    builtinKey: 'wires',
    color: '#000000',
    lineWidth: 25,
    sortOrder: 7,
  },
  {
    id: '00000000-0000-4000-8000-000000000109',
    builtinKey: 'wireLabels',
    color: '#000000',
    lineWidth: 25,
    sortOrder: 8,
  },
  {
    id: '00000000-0000-4000-8000-000000000110',
    builtinKey: 'connectors',
    color: '#000000',
    lineWidth: 25,
    sortOrder: 9,
  },
];

export const wiresAndPotentials: Migration = {
  version: 4,
  name: 'wires_and_potentials',
  up(ctx) {
    ctx.exec(`
      CREATE TABLE potential (
        id    TEXT PRIMARY KEY,
        name  TEXT NOT NULL,
        type  TEXT NOT NULL,
        data  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX potential_by_name ON potential (name);

      ALTER TABLE page_object ADD COLUMN from_object_id TEXT
        REFERENCES page_object (id) DEFERRABLE INITIALLY DEFERRED;
      ALTER TABLE page_object ADD COLUMN to_object_id TEXT
        REFERENCES page_object (id) DEFERRABLE INITIALLY DEFERRED;
      ALTER TABLE page_object ADD COLUMN potential_id TEXT
        REFERENCES potential (id) DEFERRABLE INITIALLY DEFERRED;
      CREATE INDEX page_object_by_from ON page_object (from_object_id) WHERE from_object_id IS NOT NULL;
      CREATE INDEX page_object_by_to ON page_object (to_object_id) WHERE to_object_id IS NOT NULL;
      CREATE INDEX page_object_by_potential ON page_object (potential_id) WHERE potential_id IS NOT NULL;
    `);

    for (const layer of LAYERS_V4) {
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
    ctx.run("UPDATE project_settings SET data = json_set(data, '$.wires', json(?)) WHERE id = 1", [
      JSON.stringify(WIRE_SETTINGS_V4),
    ]);
  },
};
