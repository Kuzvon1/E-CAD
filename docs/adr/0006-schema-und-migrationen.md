# ADR 0006 – Schema-Grundlage und Migrationen

Status: angenommen (M0, 2026-12-18)

## Kontext
CLAUDE.md: „Projektdatei muss versionierte Migrationen haben. Nie Daten verlieren beim Öffnen älterer Projekte.“ M0 legt die ersten Tabellen und das Framework fest; ab M1 wächst das Schema mit jedem Meilenstein.

## Entscheidung
**Identifikation und Version**
- `PRAGMA application_id = 0x45434144` ('ECAD') kennzeichnet jede `.ecad`. Ohne diese ID → `NOT_AN_ECAD_FILE`.
- `PRAGMA user_version` ist die **maßgebliche Schemaversion** (wird in derselben Transaktion wie die Migration gesetzt). Die Tabelle `schema_migrations` ist das Protokoll.
- Datei-Version > App-Version → `SCHEMA_TOO_NEW`, Datei wird nicht geöffnet.

**Tabellen in M0 (Migration 1 `initial_schema`)** – alle als `STRICT`-Tabellen, Zeitstempel als ISO-8601-UTC-Text:
```sql
CREATE TABLE schema_migrations (
  version      INTEGER PRIMARY KEY,
  name         TEXT NOT NULL,
  applied_at   TEXT NOT NULL,
  app_version  TEXT NOT NULL
) STRICT;

CREATE TABLE project (
  id                        INTEGER PRIMARY KEY CHECK (id = 1),  -- genau eine Zeile
  project_id                TEXT NOT NULL,                       -- UUID v4
  name                      TEXT NOT NULL,
  description               TEXT NOT NULL DEFAULT '',
  created_at                TEXT NOT NULL,
  modified_at               TEXT NOT NULL,
  created_with_app_version  TEXT NOT NULL
) STRICT;

CREATE TABLE file_meta (                                         -- technische Schlüssel/Werte
  key    TEXT PRIMARY KEY,                                       -- z. B. 'last_saved_with_app_version'
  value  TEXT NOT NULL
) STRICT;
```
Ab M1: Entitäten erhalten UUID-Text-Schlüssel (stabil über Kopieren/Zusammenführen und für das JSON-Diff-Format in M9).

**Migrationsregeln**
- `Migration { version, name, up(ctx) }` (Contract `migration.ts`), Dateien `packages/db/src/migrations/NNNN_<name>.ts`, Liste in `packages/db/src/migrations/index.ts`.
- Beim Start prüft db die Liste: Versionen 1..n lückenlos, eindeutig, Namen eindeutig – sonst Programmierfehler (Exception, Test schlägt fehl).
- Ausführung je Migration: `BEGIN IMMEDIATE` → `up(ctx)` → Eintrag in `schema_migrations` → `PRAGMA user_version = v` → `COMMIT`. Fehler → `ROLLBACK`, Arbeitskopie verwerfen, `MIGRATION_FAILED` (Originaldatei unverändert). Danach `PRAGMA foreign_key_check` und `quick_check`.
- Nur vorwärts, nur verlustfrei: Spalten/Tabellen werden umgebaut (neue Tabelle, Daten kopieren, umbenennen), nie ersatzlos gelöscht. Werte, die das neue Schema nicht abbildet, wandern in eine Ablage statt verworfen zu werden.
- Veröffentlichte Migrationen werden nie geändert.
- **Backup vor Migration**: Migriert wird nur die Arbeitskopie (ADR 0003). Bevor die Originaldatei erstmals überschrieben wird, legt db `<name>.v<alteVersion>-backup.ecad` an.

**Tests (Pflicht)**
- Golden-Fixtures: `packages/db/test/fixtures/schema-v<N>.ecad`, je eine pro veröffentlichter Schemaversion, erzeugt durch ein Skript in `packages/db/scripts/` mit festen Uhr-/ID-Werten und danach **eingefroren** (nie neu erzeugen). Test: jede Fixture öffnen → auf aktuelle Version migrieren → Inhalte erhalten → speichern → Backup vorhanden → erneut öffnen ohne Migration.
- Framework-Tests mit synthetischen Migrationslisten (v1..v3): Öffnen einer v1-Datei mit v3-Code, fehlschlagende Migration rollt zurück und lässt Original unverändert, Lücke/Duplikat in der Liste wird erkannt, `SCHEMA_TOO_NEW`.

## Folgen
- Jede Schemaänderung in späteren Meilensteinen = neue Migration + neue Fixture + Test. Das ist Teil der Definition of Done für core-engine.
- `STRICT`-Tabellen setzen SQLite ≥ 3.37 voraus (vorhanden: 3.54.1).
