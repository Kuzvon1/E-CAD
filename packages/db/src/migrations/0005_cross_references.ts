import type { Migration } from '@ecad/core';

/**
 * Migration 5 `cross_references` (ADR 0026). NIE ändern: sie ist durch die Golden-Fixtures
 * `schema-v4.ecad` (Migration) und `schema-v5.ecad` (Endzustand) abgesichert.
 *
 * Additiv: neuer mitgelieferter Layer `crossReferences` und Projekteinstellungen `crossReferences`.
 * Querverweise selbst werden nie gespeichert (abgeleitet). Alle Seed-Werte stehen als eingefrorene
 * Literale hier und werden bewusst NICHT aus @ecad/core importiert.
 */

const CROSS_REFERENCE_SETTINGS_V5 = {
  contactMirror: 'table',
  contactMirrorConnectionNames: true,
  showMainOnSecondary: true,
  continuations: 'all',
  potentialConnectors: 'adjacent',
  maxTargetsPerText: 4,
};

const LAYER_V5 = {
  id: '00000000-0000-4000-8000-000000000111',
  builtinKey: 'crossReferences',
  color: '#555555',
  lineWidth: 18,
  sortOrder: 10,
} as const;

export const crossReferences: Migration = {
  version: 5,
  name: 'cross_references',
  up(ctx) {
    ctx.run(
      'INSERT INTO layer (id, name, builtin_key, color, line_width, line_type, visible, locked, printable, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        LAYER_V5.id,
        '',
        LAYER_V5.builtinKey,
        LAYER_V5.color,
        LAYER_V5.lineWidth,
        'solid',
        1,
        0,
        1,
        LAYER_V5.sortOrder,
      ],
    );
    ctx.run(
      "UPDATE project_settings SET data = json_set(data, '$.crossReferences', json(?)) WHERE id = 1",
      [JSON.stringify(CROSS_REFERENCE_SETTINGS_V5)],
    );
  },
};
