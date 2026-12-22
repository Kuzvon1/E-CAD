# ADR 0044 – Persistenz SPS und Bus (Migration 8)

Status: angenommen (M7-Planung, 2026-12-22; Dateiformat vom Anwender zu bestätigen)

## Kontext
ADR 0039–0043 führen fünf Entitäten, ein Feld an Symbolinstanzen und eine Projekteinstellung ein. Es gelten die Regeln aus ADR 0006, 0010, 0031 und 0038.

## Entscheidung – Migration 8 `plc_and_bus`
| Tabelle | Spalten | Hinweise |
|---|---|---|
| `plc_station` | `id` PK, `name` NOT NULL, `controller_id` → `plc_station(id)` NULL, `data` JSON | `UNIQUE(name)` |
| `plc_module` | `id` PK, `device_id` NOT NULL → `device(id)`, `station_id` → `plc_station(id)` NULL, `rack` INTEGER NOT NULL, `slot` INTEGER NOT NULL, `data` JSON | `UNIQUE(device_id)`, Index `(station_id, rack, slot)` nicht eindeutig |
| `plc_channel` | `id` PK, `module_id` NOT NULL → `plc_module(id)`, `sort_index` INTEGER NOT NULL, `name` NOT NULL, `data` JSON | `UNIQUE(module_id, name)`, Index `(module_id, sort_index)` |
| `bus_network` | `id` PK, `name` NOT NULL, `data` JSON | `UNIQUE(name)` |
| `bus_node` | `id` PK, `network_id` NOT NULL → `bus_network(id)`, `device_id` NOT NULL → `device(id)`, `data` JSON | `UNIQUE(network_id, device_id)`, Index `device_id` |

- Alle Tabellen `STRICT`, `data` mit `CHECK (json_valid(data))`, Fremdschlüssel `DEFERRABLE INITIALLY DEFERRED`. Übrige Felder (auch die Adresse als `byte`/`bit`) stehen in `data`.
- `page_object.data.channelAssignments` (optional), wie `stripAssignments` ohne Fremdschlüssel, geprüft in core.
- `project_settings.data`: `$.plc` = `{ "addressStyle": "german" }`, eingefrorenes Literal.
- Keine neuen Layer, keine Änderung bestehender Zeilen. „Neu“ legt nichts davon an.
- Laden: `plc` ladetolerant (fehlend oder ungültig → Standard mit Warnung), Entitäten und Zuordnungen streng.
- `report_definition` und `report_template` brauchen keine Schemaänderung (`report_kind` ohne CHECK).
- Fixtures `schema-v8.ecad` + Snapshot; v7 → v8 und v1 → v8 getestet, Backup vor dem ersten Überschreiben.

## Folgen
- Ältere Programmstände lehnen v8-Projekte ab.
- Doppelte Adressen und Steckplätze sind bewusst keine Datenbankzwänge, sondern Befunde der Regelprüfung.
