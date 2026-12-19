# ADR 0010 – Persistenz des Dokumentmodells (Migration 2)

Status: angenommen (M1, 2026-12-18)

## Kontext
M1 bringt Struktur, Seiten, Layer, Schriftfeldvorlagen und Grafikobjekte in die `.ecad`. ADR 0006 verlangt „Tabellen pro Entität“, UUID-Schlüssel ab M1, verlustfreie Vorwärtsmigrationen und eingefrorene Fixtures. Frage: Spalten je Attribut oder JSON-Spalten?

## Entscheidung
**Hybrid**: Eine Tabelle je Entitätsart; **Spalten** für Identität, Beziehungen (Fremdschlüssel) und alles, wonach sortiert/gefiltert wird; **JSON-Spalte** (`CHECK (json_valid(...))`) nur für variantenreiche Geometrie der Seitenobjekte und für Vorlagendefinitionen (eigenes versioniertes Format, ADR 0012).

Begründung: Fremdschlüssel schützen die Datei auch gegen fehlerhafte Programmstände; Seitenobjekte haben je Art andere Felder, sieben (bald mehr) Tabellen wären Ballast ohne Abfragenutzen. Fachobjekte, nach denen später gesucht/ausgewertet wird (Betriebsmittel, Leitungen, Klemmen ab M2/M3/M5), bekommen eigene Tabellen mit Spalten.

**Migration 2 `document_model`** (core-engine, `packages/db/src/migrations/0002_document_model.ts`), alle `STRICT`:
```sql
CREATE TABLE project_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL CHECK (json_valid(data))              -- ProjectSettings (kleines, festes Objekt)
) STRICT;
CREATE TABLE project_property (
  key TEXT PRIMARY KEY, value TEXT NOT NULL
) STRICT;
CREATE TABLE structure_node (
  id TEXT PRIMARY KEY,
  aspect TEXT NOT NULL CHECK (aspect IN ('function','location')),
  parent_id TEXT REFERENCES structure_node(id) DEFERRABLE INITIALLY DEFERRED,
  code TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL
) STRICT;
CREATE TABLE layer (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, builtin_key TEXT UNIQUE,
  color TEXT NOT NULL, line_width INTEGER NOT NULL, line_type TEXT NOT NULL,
  visible INTEGER NOT NULL, locked INTEGER NOT NULL, printable INTEGER NOT NULL,
  sort_order INTEGER NOT NULL
) STRICT;
CREATE TABLE title_block_template (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, builtin_key TEXT,
  definition TEXT NOT NULL CHECK (json_valid(definition))
) STRICT;
CREATE TABLE page (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  function_node_id TEXT REFERENCES structure_node(id) DEFERRABLE INITIALLY DEFERRED,
  location_node_id TEXT REFERENCES structure_node(id) DEFERRABLE INITIALLY DEFERRED,
  number INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL, orientation TEXT NOT NULL,
  template_id TEXT REFERENCES title_block_template(id) DEFERRABLE INITIALLY DEFERRED,
  grid_size INTEGER,
  field_values TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(field_values))
) STRICT;
CREATE TABLE page_object (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES page(id) DEFERRABLE INITIALLY DEFERRED,
  layer_id TEXT NOT NULL REFERENCES layer(id) DEFERRABLE INITIALLY DEFERRED,
  kind TEXT NOT NULL,
  z INTEGER NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data))             -- art-spezifische Felder (ohne id/pageId/layerId/z/kind)
) STRICT;
CREATE INDEX page_object_by_page ON page_object(page_id, layer_id, z);
CREATE INDEX page_by_structure ON page(function_node_id, location_node_id, number);
```
- Eindeutigkeit (Strukturcode je Elternknoten und Aspekt, Seitennummer je =/+-Kombination) prüft core (`validateChangeSet` mit Dokument), weil SQLite-UNIQUE mit NULL-Spalten nicht greift.
- **Inhalt der Migration**: Tabellen anlegen, `project_settings` mit Standardwerten, die vier mitgelieferten Layer und die Standard-Schriftfeldvorlage mit festen IDs (`BuiltinIds`). Die Vorlagendefinition steht als **eingefrorenes Literal in der Migration** (nicht aus core importiert), weil veröffentlichte Migrationen sich nie ändern dürfen. v1-Dateien bekommen keine Seite (der Anwender legt sie an).
- **Neu** (`createNew`) legt zusätzlich eine leere Schaltplanseite 1 an (A3 quer, Standardvorlage) und kopiert die **aktuelle** Standardvorlage aus core (darf sich in späteren Versionen weiterentwickeln, ohne alte Projekte zu verändern).
- **JSON-Spalten**: Schlüssel englisch wie im Contract, Zahlen ganzzahlig; core-Validatoren prüfen beim Schreiben (`applyChanges`) und beim Laden (`loadDocument`; Verstoß → `FILE_CORRUPT` mit Detail). Unbekannte zusätzliche Schlüssel aus späteren Versionen können nicht vorkommen (`SCHEMA_TOO_NEW` blockiert vorher).
- **Revision**: nur im Speicher der Sitzung (startet bei 0), nicht in der Datei.
- **Schreiben**: `applyChanges` in **einer** Transaktion mit `PRAGMA defer_foreign_keys = ON`; Reihenfolge der Änderungen beliebig, Prüfung am Ende. `before` wird gegen die gespeicherte Zeile verglichen (kanonisches JSON), Abweichung → `REVISION_CONFLICT`.
- **Lesen**: `loadDocument` liefert alle Entitäten sortiert nach ID (deterministischer Schnappschuss). 10 000 Objekte < 200 ms (Messung im db-Perf-Test).
- **Fixture**: Nach Fertigstellung `packages/db/test/fixtures/schema-v2.ecad` mit Inhalt (Struktur, 3 Seiten, alle Objektarten, eigener Layer, eigene Vorlage) deterministisch erzeugen und einfrieren. Test: v1-Fixture → v2 verlustfrei (ProjectInfo gleich, Standardinhalte vorhanden), v2-Fixture öffnet ohne Migration und liefert erwartetes Snapshot-JSON.

## Folgen
- Datei bleibt mit SQLite-Werkzeugen lesbar; Seitenobjekte sind per `json_extract` auswertbar.
- Neue Objektarten (M2/M3) brauchen keine Migration, solange sie in `page_object` passen; Fachobjekte mit eigener Tabelle brauchen eine.
- Das JSON-Format der `data`-Spalte ist Teil des Dateiformats: Feldnamen nie umbenennen, nur ergänzen (mit Migration, die Standardwerte einträgt).

## Nachtrag M1-Review (2026-12-19)
- Validierungen gelten auch beim Laden (`createDocumentState`). Eine spätere Verschärfung darf früher gültige Dateien nicht als FILE_CORRUPT aussperren: Verschärfungen nur zusammen mit einer Migration, die alte Daten in den gültigen Bereich bringt, oder mit einer ladetoleranten Prüfung (Warnung statt Ablehnung).
- Die Randbegrenzung für Schriftfeldvorlagen (M1) ist davon ausgenommen, weil vor M1 keine Dateien weitergegeben wurden.
