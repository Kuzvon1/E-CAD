import type { Migration } from '@ecad/core';

/**
 * Migration 10 `quality_and_collaboration` (ADR 0064). NIE ändern: sie ist durch die Golden-Fixtures
 * `schema-v9.ecad` (Migration) und `schema-v10.ecad` (Endzustand) abgesichert.
 *
 * Additiv: Tabellen für eigene Regeln, Ausnahmen, Revisionen, Wörterbuch und abgelegte Stände;
 * Projekteinstellungen `ruleCheck`, `revisions`, `languages`. Bestehende Zeilen bleiben unverändert.
 * Alle Seed-Werte sind eingefrorene Literale und werden bewusst NICHT aus @ecad/core importiert.
 * `state_checksum` hat keinen Fremdschlüssel: nach einem JSON-Import darf der Stand fehlen.
 */

const SETTINGS_V10 = {
  ruleCheck: { rules: {}, minTextHeight: 250 },
  revisions: { labelScheme: 'letters', requireCheck: false },
  languages: { source: 'de', targets: [] },
};

export const qualityAndCollaboration: Migration = {
  version: 10,
  name: 'quality_and_collaboration',
  up(ctx) {
    ctx.exec(`
      CREATE TABLE custom_rule (
        id    TEXT PRIMARY KEY,
        name  TEXT NOT NULL,
        data  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX custom_rule_by_name ON custom_rule (name);

      CREATE TABLE rule_exception (
        id    TEXT PRIMARY KEY,
        key   TEXT NOT NULL,
        data  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX rule_exception_by_key ON rule_exception (key);

      CREATE TABLE revision (
        id              TEXT PRIMARY KEY,
        label           TEXT NOT NULL,
        sort_index      INTEGER NOT NULL,
        state_checksum  TEXT,
        data            TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX revision_by_label ON revision (label);
      CREATE UNIQUE INDEX revision_by_sort_index ON revision (sort_index);

      CREATE TABLE translation (
        id      TEXT PRIMARY KEY,
        scope   TEXT NOT NULL,
        source  TEXT NOT NULL,
        data    TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
      ) STRICT;
      CREATE UNIQUE INDEX translation_by_source ON translation (scope, source);

      CREATE TABLE revision_state (
        checksum          TEXT PRIMARY KEY,
        document_version  INTEGER NOT NULL,
        created_at        TEXT NOT NULL,
        data              BLOB NOT NULL
      ) STRICT;
    `);

    for (const [key, value] of Object.entries(SETTINGS_V10)) {
      ctx.run(
        `UPDATE project_settings SET data = json_set(data, '$.${key}', json(?)) WHERE id = 1`,
        [JSON.stringify(value)],
      );
    }
  },
};
