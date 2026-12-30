import type { Migration } from '@ecad/core';

/**
 * Migrationskette des Artikelstamms (`*.ecadparts`), getrennt von der Projektkette (ADR 0034/0038).
 * Migration 1 NIE ändern: Dateien im Feld hängen daran. Neue Schritte nur anhängen.
 *
 * `article` nach ADR 0038, ergänzt um die abgeleiteten Spalten `category`, `eclass_code` (Filter) und
 * `sort_key` (natürliche Sortierung, siehe `naturalSortKey`), damit Filter und Sortierung im Index laufen.
 */
export const articleLibraryMigrations: readonly Migration[] = [
  {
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

        CREATE TABLE article (
          library_id    TEXT PRIMARY KEY,
          manufacturer  TEXT NOT NULL,
          order_number  TEXT NOT NULL,
          category      TEXT NOT NULL,
          eclass_code   TEXT NOT NULL,
          search_text   TEXT NOT NULL,
          sort_key      TEXT NOT NULL,
          modified_at   TEXT NOT NULL,
          UNIQUE (manufacturer, order_number)
        ) STRICT;

        CREATE INDEX article_sort_key ON article (sort_key, library_id);
        -- JSON getrennt, damit der Scan der Suchspalten nicht über große Zeilen läuft.
        CREATE TABLE article_data (
          library_id  TEXT PRIMARY KEY REFERENCES article (library_id) ON DELETE CASCADE,
          data        TEXT NOT NULL
        ) STRICT;

        CREATE TABLE library_info (
          key    TEXT PRIMARY KEY,
          value  TEXT NOT NULL
        ) STRICT;
      `);
      ctx.run('INSERT INTO library_info (key, value) VALUES (?, ?)', [
        'created_with_app_version',
        ctx.appVersion,
      ]);
      // 0x45434150 = 'ECAP'
      ctx.exec('PRAGMA application_id = 1162035536');
    },
  },
  /**
   * M14 (ADR 0090), NIE ändern (Fixture `articles-v1.ecadparts`): Zählspalten für die Vorauswahl beim Vorschlag,
   * abgeleitet beim Schreiben. Alte Datensätze haben keine Funktionen, nur Zubehör. Die Datensätze selbst bleiben
   * unverändert, auch ungültige: `json_valid` steht vor jedem Zugriff, sonst bräche ein beschädigter die Migration ab.
   */
  {
    version: 2,
    name: 'article_functions',
    up(ctx) {
      ctx.exec(`
        ALTER TABLE article ADD COLUMN has_functions   INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE article ADD COLUMN contacts_no     INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE article ADD COLUMN contacts_nc     INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE article ADD COLUMN contacts_co     INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE article ADD COLUMN has_accessories INTEGER NOT NULL DEFAULT 0;

        UPDATE article SET has_accessories = 1 WHERE library_id IN (
          SELECT library_id FROM article_data
          WHERE CASE WHEN json_valid(data)
                     THEN coalesce(json_array_length(data, '$.accessories'), 0) > 0
                     ELSE 0 END
        );

        CREATE INDEX article_candidates ON article (sort_key, library_id)
          WHERE has_functions = 1 OR has_accessories = 1;
      `);
    },
  },
];
