# ADR 0031 – Persistenz Klemmen, Stecker, Kabel (Migration 6)

Status: angenommen (M5-Planung, 2026-12-20; Dateiformat vom Anwender zu bestätigen)

## Kontext
ADR 0028/0029 führen neue Entitäten, zwei Felder an Seitenobjekten, eine Seitenobjektart, einen Layer und Projekteinstellungen ein. Regeln aus ADR 0006/0010: eine Tabelle je Entität, additive Migrationen mit eingefrorenen Literalen, ältere Dateien öffnen verlustfrei mit Backup, Referenzen als Fremdschlüssel (`DEFERRABLE INITIALLY DEFERRED`), Integrität am Ende eines ChangeSets.

## Entscheidung
Migration 6 `terminals_and_cables` (additiv, bestehende Zeilen unverändert):

| Tabelle | Spalten | Hinweise |
|---|---|---|
| `terminal_type` | `id` PK, `name` NOT NULL, `data` JSON | `UNIQUE(name)` |
| `terminal_strip` | `id` PK, `device_id` NOT NULL → `device(id)`, `kind` NOT NULL, `data` JSON | `UNIQUE(device_id)` |
| `strip_entry` | `id` PK, `strip_id` NOT NULL → `terminal_strip(id)`, `sort_index` INTEGER NOT NULL, `kind` NOT NULL, `terminal_type_id` → `terminal_type(id)` NULL, `data` JSON | Index `(strip_id, sort_index)`; Name-Eindeutigkeit je Leiste prüft core (Name steht in `data`) |
| `terminal_bridge` | `id` PK, `strip_id` NOT NULL → `terminal_strip(id)`, `data` JSON (`level`, `kind`, `entryIds`) | Klemmen-IDs in JSON, Integrität durch core |
| `cable_type` | `id` PK, `name` NOT NULL, `data` JSON (Aufbau) | `UNIQUE(name)` |
| `cable` | `id` PK, `device_id` NOT NULL → `device(id)`, `cable_type_id` → `cable_type(id)` NULL, `data` JSON | `UNIQUE(device_id)` |
| `cable_core` | `id` PK, `cable_id` NOT NULL → `cable(id)`, `sort_index` INTEGER NOT NULL, `data` JSON | Index `(cable_id, sort_index)` |

- `page_object`: neue Spalte `cable_core_id` → `cable_core(id)` (Index, nur Leitungen). `stripAssignments` steht in `page_object.data` (mehrwertig, Integrität durch core beim Schreiben und Laden – wie die Anschluss-ID eines Leitungsankers). Kabeldefinitionslinien nutzen die vorhandene Spalte `device_id`.
- Layer `cables` (ID `…0112`, Farbe `#000000`, Breite 25, `sort_order` 11).
- `project_settings.data`: `$.terminals` = `{ entryNumbering: 'fillGaps', labelMode: 'name', insertEndBrackets: true }`, `$.reports` = `{ pageFormat: 'A3', orientation: 'landscape', templateId: null }` (Literale eingefroren in der Migration, nicht aus core importiert).
- „Neu“ legt 12 Layer und die Standardeinstellungen an, keine Typen, Leisten oder Kabel.
- Laden: `terminals`/`reports` ladetolerant wie `crossReferences` (fehlend/unbekannt → Standard, Warnung im Log); alle Entitäten und Zuordnungen streng (Verletzung = Datei ungültig, wie bisher bei Leitungsankern). Begründung: Zuordnungen sind Struktur, keine Einstellung; ein stilles Reparieren würde Klemmenpläne verfälschen.
- Fixtures: `schema-v6.ecad` + Snapshot-JSON (Endzustand); v5 → v6 und v1 → v6 getestet, Backup vor dem ersten Überschreiben.

## Folgen
- Ältere Programmstände lehnen v6-Dateien ab (Schemaversion zu neu) – wie bei jeder Migration.
- Berichte werden nicht gespeichert (ADR 0032); Berichtsseiten im Seitenbaum brächten in M6 eine eigene Migration (Seitenart `report`, Berichtsdefinition).
- Artikelreferenzen an Klemmentyp, Zubehör, Kabeltyp folgen in M6 additiv (Spalte oder `data`-Feld).
