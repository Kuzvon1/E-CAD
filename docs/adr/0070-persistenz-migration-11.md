# ADR 0070 – Persistenz M11: Migration 11 ohne neue Tabellen

Status: angenommen (M11-Planung, 2026-12-23; vom Anwender zu bestätigen)

## Kontext
M11 speichert im Projekt nur neue Werte in vorhandenen Feldern: Seitenarten, Funktionsarten und Darstellungsarten in Symboldefinitionen. Makros, Plugins und Skripte liegen im Benutzerordner. Technisch ginge es ohne Migration: `page.kind` ist Text ohne `CHECK`, Symbole sind JSON.

Dann nähme ein Programmstand aus M10 die Datei aber zunächst an und meldete danach „Datei ungültig“. ADR 0023 setzt voraus, dass unbekannte Inhalte in Projektdateien nicht vorkommen, weil die Schemaversion vorher sperrt.

## Entscheidung
- **Migration 11 `page_disciplines`** ändert keine Tabelle und keine Zeile. Sie hebt nur den Stand, damit ältere Programme sauber „mit neuerer Version erstellt“ melden.
- **`ProjectJsonDocumentVersion` = 11**, eingefrorener Umsetzschritt 10 → 11 ohne neue Listen und Einstellungen. Er gilt auch für abgelegte Revisionsstände; deren Bytes und Prüfsummen bleiben.
- Backup vor dem ersten Überschreiben wie bei jeder Migration.
- Fixtures `schema-v11.ecad` mit je einer Seite `singleLine`, `fluid`, `process`; v10 → v11 und v1 → v11 getestet; Golden-Ordner Stand 9 und 10 bleiben lesbar.

## Folgen
- Projekte aus M11 lassen sich mit dem Stand von M10 nicht mehr öffnen, auch wenn sie keine neuen Seitenarten enthalten.
- Der JSON-Ordner zeigt nach dem ersten Export in Git eine geänderte Zeile (`documentVersion`).
