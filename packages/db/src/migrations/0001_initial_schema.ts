import type { Migration } from '@ecad/core';

/**
 * Migration 1 (ADR 0006). NIE ändern: sie ist durch die Golden-Fixture `schema-v1.ecad` abgesichert.
 * Der Wert 1162035524 ist 0x45434144 ('ECAD') und bewusst fest eincodiert.
 */
export const initialSchema: Migration = {
  version: 1,
  name: 'initial_schema',
  up(ctx) {
    ctx.exec(`
      CREATE TABLE schema_migrations (
        version      INTEGER PRIMARY KEY,
        name         TEXT NOT NULL,
        applied_at   TEXT NOT NULL,
        app_version  TEXT NOT NULL
      ) STRICT;

      CREATE TABLE project (
        id                        INTEGER PRIMARY KEY CHECK (id = 1),
        project_id                TEXT NOT NULL,
        name                      TEXT NOT NULL,
        description               TEXT NOT NULL DEFAULT '',
        created_at                TEXT NOT NULL,
        modified_at               TEXT NOT NULL,
        created_with_app_version  TEXT NOT NULL
      ) STRICT;

      CREATE TABLE file_meta (
        key    TEXT PRIMARY KEY,
        value  TEXT NOT NULL
      ) STRICT;

      PRAGMA application_id = 1162035524;
    `);
  },
};
