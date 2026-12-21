# ADR 0038 – Persistenz Artikel und Berichtsdefinitionen (Migration 7) und Schema des Artikelstamms

Status: angenommen (M6-Planung, 2026-12-21; Dateiformat vom Anwender zu bestätigen)

## Kontext
ADR 0034–0036 führen vier Entitäten im Projekt ein, eine Projekteinstellung und eine eigene Stammdatei. Regeln aus ADR 0006/0010/0031: eine Tabelle je Entität, additive Migrationen mit eingefrorenen Literalen, verlustfrei mit Backup, Fremdschlüssel `DEFERRABLE INITIALLY DEFERRED`, Integrität am Ende des ChangeSets.

## Entscheidung – Projektdatei, Migration 7 `articles_and_report_pages`
| Tabelle | Spalten | Hinweise |
|---|---|---|
| `article` | `id` PK, `manufacturer` NOT NULL, `order_number` NOT NULL, `data` JSON | `UNIQUE(manufacturer, order_number)` (normalisierte Werte) |
| `article_assignment` | `id` PK, `article_id` NOT NULL → `article(id)`, `owner_kind` NOT NULL, `device_id` → `device(id)`, `strip_entry_id` → `strip_entry(id)`, `terminal_bridge_id` → `terminal_bridge(id)`, `terminal_type_id` → `terminal_type(id)`, `cable_type_id` → `cable_type(id)`, `sort_index` INTEGER NOT NULL, `data` JSON (Menge, Mengenart, Zweck, Variante) | `CHECK`: genau die zu `owner_kind` passende Besitzerspalte ist gesetzt; Index je Besitzerspalte und `article_id` |
| `report_template` | `id` PK, `name` NOT NULL, `report_kind` NOT NULL, `data` JSON | `UNIQUE(name)` |
| `report_definition` | `id` PK, `report_kind` NOT NULL, `section` NOT NULL, `sort_index` INTEGER NOT NULL, `template_id` → `report_template(id)` NULL, `frame_template_id` → `title_block_template(id)` NULL, `data` JSON | Index `(section, sort_index)` |

- `project_settings.data`: `$.articles` = `{ activeVariant: '', warnDevicesWithoutArticle: true }` (Literal eingefroren).
- Keine neuen Layer, keine Änderung bestehender Zeilen. „Neu“ legt keine Artikel und keine Berichtsdefinitionen an (Befehl „Standardberichte anlegen“).
- Laden: `articles` ladetolerant (fehlend/unbekannt → Standard, Warnung); Entitäten streng (Artikeldaten über `validateArticleData`, Zuordnungsinvarianten, Definitionen/Vorlagen gegen Katalog). Ausnahme ADR 0023: unbekannte Spalten-/Filterschlüssel in `report_template.data` werden beim Laden mit Warnung entfernt (Vorlagen dürfen ältere/neuere Spalten nennen).
- Fixtures `schema-v7.ecad` + Snapshot; v6 → v7 und v1 → v7 getestet, Backup vor dem ersten Überschreiben.

## Entscheidung – Artikelstamm `*.ecadparts` (eigene Kette, Schemaversion 1)
- `PRAGMA application_id = 0x45434150`, `user_version` = 1, Tabelle `schema_migrations` wie im Projekt.
- `article`: `library_id` PK (UUID), `manufacturer`, `order_number`, `search_text` (kleingeschrieben, für die Suche), `data` JSON (`ArticleData`), `modified_at` TEXT; `UNIQUE(manufacturer, order_number)`, Index auf `search_text`. Suche über `LIKE` je Wort (FTS5 nur, wenn später nötig und in `node:sqlite` verfügbar – neue ADR).
- `library_info`: Schlüssel/Wert (Erstellt mit App-Version).
- Neuere Schemata → `SCHEMA_TOO_NEW`, fremde `application_id` → `FILE_CORRUPT`; vor Migration Kopie `<name>.bak-v<alt>`.

## Folgen
- Ältere Programmstände lehnen v7-Projekte ab (wie bei jeder Migration).
- Der Stamm wandert unabhängig vom Projektformat; das Projekt hängt nie vom Stamm ab.

## Nachtrag (M6-Umsetzung und Review, 2026-12-21): Schema des Stamms v1
- `article` trägt nur die Such- und Sortierspalten (`manufacturer`, `order_number`, `category`, `eclass_code`, `sort_key` für natürliche Sortierung, `search_text`, `modified_at`); das JSON liegt getrennt in `article_data` (Fremdschlüssel mit `ON DELETE CASCADE`), weil der Scan über große Zeilen sonst zu langsam war. Kein Index auf `search_text` (LIKE-Suche über die schmale Tabelle, 100 000 Artikel ≈ 35–105 ms).
- Datei ohne SQLite-Kopf → `NOT_AN_ECAD_FILE` (wie die Projektdatei); die Oberfläche behandelt ihn wie `FILE_CORRUPT`. Journalmodus DELETE (keine Begleitdateien).
- Gelesene Datensätze werden mit core `validateArticleData` geprüft. Ungültige Datensätze (z. B. nach späterer Verschärfung der Prüfung) werden bei der Suche übersprungen und als `skippedInvalid` gezählt, in `getByKeys` als nicht vorhanden behandelt und lassen sich per Import überschreiben oder löschen; `FILE_CORRUPT` nur bei strukturellen Fehlern (Review M6 W1).
