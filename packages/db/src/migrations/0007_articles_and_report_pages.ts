import type { Migration } from '@ecad/core';

/**
 * Migration 7 `articles_and_report_pages` (ADR 0038). NIE ändern: sie ist durch die Golden-Fixtures
 * `schema-v6.ecad` (Migration) und `schema-v7.ecad` (Endzustand) abgesichert.
 *
 * Additiv: Tabellen für Projektartikel, Artikelzuordnungen, Berichtsvorlagen und Berichtsdefinitionen;
 * Projekteinstellung `articles`. Bestehende Zeilen bleiben unverändert, keine neuen Layer. Der Seed-Wert
 * steht als eingefrorenes Literal hier und wird bewusst NICHT aus @ecad/core importiert. „Neu“ legt weder
 * Artikel noch Berichtsdefinitionen an.
 */

const ARTICLE_SETTINGS_V7 = {
  activeVariant: '',
  warnDevicesWithoutArticle: true,
};

export const articlesAndReportPages: Migration = {
  version: 7,
  name: 'articles_and_report_pages',
  up(ctx) {
    ctx.exec(`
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
    `);

    ctx.run(
      "UPDATE project_settings SET data = json_set(data, '$.articles', json(?)) WHERE id = 1",
      [JSON.stringify(ARTICLE_SETTINGS_V7)],
    );
  },
};
