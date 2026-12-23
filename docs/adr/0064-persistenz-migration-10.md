# ADR 0064 – Persistenz Qualität und Zusammenarbeit (Migration 10), Umsetzschritt für JSON

Status: angenommen (M10-Planung, 2026-12-23; Dateiformat vom Anwender zu bestätigen)

## Kontext
ADR 0058 bis 0063 führen fünf Entitäten, vier Einstellungsgruppen und abgelegte Stände ein. Es gelten die Regeln aus ADR 0006, 0010 und 0050. ADR 0054 verlangt ab jetzt zu jeder Migration einen Umsetzschritt für JSON.

## Entscheidung – Migration 10 `quality_and_collaboration`
| Tabelle | Spalten | Hinweise |
|---|---|---|
| `custom_rule` | `id` PK, `name` NOT NULL, `data` JSON | `UNIQUE(name)` |
| `rule_exception` | `id` PK, `key` NOT NULL, `data` JSON | `UNIQUE(key)` |
| `revision` | `id` PK, `label` NOT NULL, `sort_index` INTEGER NOT NULL, `state_checksum` NULL, `data` JSON | `UNIQUE(label)`, `UNIQUE(sort_index)` |
| `exchange_state` | `id` PK, `sort_index` INTEGER NOT NULL, `state_checksum` NOT NULL, `data` JSON | `UNIQUE(sort_index)` |
| `translation` | `id` PK, `scope` NOT NULL, `source` NOT NULL, `data` JSON | `UNIQUE(scope, source)` |
| `revision_state` | `checksum` PK, `document_version` INTEGER, `created_at`, `data` BLOB | keine Entität, nicht im Schnappschuss |

- Tabellen `STRICT`, `data` mit `CHECK (json_valid(data))` außer beim BLOB. Alle eindeutigen Spalten auch in `UNIQUE_COLUMNS`; dabei das fehlende `project_symbol_by_source` nachtragen (offener Punkt M9).
- `state_checksum` ohne Fremdschlüssel: Nach einem JSON-Import darf der Stand fehlen.
- `project_settings.data`: `$.ruleCheck`, `$.revisions`, `$.access`, `$.languages` als eingefrorene Literale. Laden ladetolerant je Feld; unbekannte Regelcodes werden mit Warnung entfernt.
- Bestehende Zeilen, Layer und Schriftfeldvorlagen bleiben unverändert.
- Fixtures `schema-v10.ecad` mit Schnappschuss; v9 → v10 und v1 → v10 getestet, Backup vor dem ersten Überschreiben.

## Umsetzschritt für JSON
- `ProjectJsonDocumentVersion` = 10. io liest 9 und 10 und schreibt 10; `jsonTooOld` gilt nur noch unter 9.
- `upgradeProjectContent` arbeitet auf rohem JSON vor der Prüfung durch core, ein eingefrorener Schritt je Version. 9 → 10 ergänzt fünf leere Listen und vier Einstellungsgruppen; genau diese Dateien dürfen in einem Ordner mit Stand 9 fehlen.
- Abgelegte Stände (`revision_state`) laufen durch dieselben Schritte. Ihre Bytes und Prüfsummen ändern sich nie.
- Nachweis: Die M9-Golden-Ordner bleiben als Fixtures liegen und ergeben nach dem Import dasselbe wie die migrierte `.ecad`.

## Folgen
- Ältere Programmstände lehnen v10 ab.
- Ändert eine spätere Version die mitgelieferte Schriftfeldvorlage, muss ihr Umsetzschritt sie in JSON und Ständen mit ersetzen; M10 ändert sie nicht.
