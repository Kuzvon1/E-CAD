# ADR 0050 – Persistenz Schaltschrankaufbau (Migration 9)

Status: angenommen (M8-Planung, 2026-12-22; Dateiformat vom Anwender zu bestätigen)

## Kontext
ADR 0045 und 0047 führen fünf Entitäten, ein Seitenobjekt, einen Layer, eine Seitenart und eine Projekteinstellung ein. Es gelten die Regeln aus ADR 0006, 0010, 0031, 0038 und 0044.

## Entscheidung – Migration 9 `cabinet_layout`
| Tabelle | Spalten | Hinweise |
|---|---|---|
| `cabinet` | `id` PK, `name` NOT NULL, `location_node_id` → `structure_node(id)` NULL, `data` JSON | `UNIQUE(name)`, eindeutiger Index auf `COALESCE(location_node_id, '')` |
| `cabinet_surface` | `id` PK, `cabinet_id` NOT NULL → `cabinet(id)`, `sort_index` INTEGER NOT NULL, `name` NOT NULL, `data` JSON | `UNIQUE(cabinet_id, name)` |
| `cabinet_rail` | `id` PK, `surface_id` NOT NULL → `cabinet_surface(id)`, `name` NOT NULL, `data` JSON | `UNIQUE(surface_id, name)` |
| `cabinet_duct` | wie `cabinet_rail` | `UNIQUE(surface_id, name)` |
| `cabinet_placement` | `id` PK, `device_id` NOT NULL → `device(id)`, `rail_id` → `cabinet_rail(id)` NULL, `surface_id` → `cabinet_surface(id)` NULL, `data` JSON | `UNIQUE(device_id)`, `CHECK (rail_id IS NULL OR surface_id IS NULL)`, Indizes auf `rail_id` und `surface_id`; beide NULL = `notMounted` |

- Tabellen `STRICT`, `data` mit `CHECK (json_valid(data))`, Fremdschlüssel `DEFERRABLE INITIALLY DEFERRED`. Maße und Lagen stehen in `data`.
- `page_object`: neue Spalte `cabinet_surface_id` → `cabinet_surface(id)` NULL mit Teilindex (Muster `cable_core_id`, Migration 6), nur für `cabinetView`.
- Layer `cabinet` mit fester ID `…0113`, Reihenfolge 12.
- `project_settings.data`: `$.cabinet` = `DefaultCabinetSettings` als eingefrorenes Literal.
- Bestehende Zeilen bleiben unverändert. „Neu“ legt den Layer an, aber keinen Schrank.
- Laden: `cabinet`-Einstellungen ladetolerant je Feld (ungültig → Standard mit Warnung), Entitäten und Ansichten streng.
- Die Seitenart `cabinetLayout` braucht keine Schemaänderung (`page.kind` ist Text ohne `CHECK`).
- Fixtures `schema-v9.ecad` + Snapshot; v8 → v9 und v1 → v9 getestet, Backup vor dem ersten Überschreiben.

## Folgen
- Ältere Programmstände lehnen v9-Projekte ab.
- Überlappungen und falsche Orte sind bewusst keine Datenbankzwänge, sondern Befunde.
