# ADR 0054 – Projekt als JSON-Ordner für Git

Status: angenommen (M9-Planung, 2026-12-22; Ordnerform vom Anwender am 2026-12-22 bestätigt)

## Kontext

`.ecad` ist eine SQLite-Datei, Git zeigt davon keinen lesbaren Unterschied. ROADMAP verlangt ein git-freundliches, deterministisches JSON-Format. M10 will darauf Zusammenführen und Revisionen aufbauen.

## Entscheidung

- **Ordner `<Name>.ecadjson`** mit `project.json`, einer Datei je Entitätsart unter `data/` und **einer Datei je Seite** unter `pages/` (Contract `projectJson.ts`).
- **Nur Gespeichertes**, nichts Abgeleitetes. Jede Entitätsart aus `DocumentSnapshot` ist enthalten; fehlt später eine neue, bricht der Typcheck.
- **Weggelassen:** Projekt-ID, Zeitstempel, Programmversion. Ohne inhaltliche Änderung ändert sich kein Byte, und Export → Import → Export ist gleich.
- **Seitendateien** heißen lesbar (`A1_S1_003_5f3a1b2c.json`), maßgebend ist der Inhalt. Umnummerieren benennt Dateien um; Git erkennt das.
- **Import** öffnet den Ordner als neues, ungespeichertes Projekt: neues Projekt anlegen, `diffSnapshots`, `applyChanges`. Kein eigener Schreibweg in db, keine Migration. `.ecad` bleibt die Arbeitsdatei.
- **Ziel:** im gewählten Ordner entsteht `<Name>.ecadjson`. Endet der gewählte Ordner selbst auf `.ecadjson`, ist er das Ziel.
- **Export in einen vorhandenen Ordner:** nur, wenn er fehlt, leer ist, eine `project.json` dieses Formats enthält oder der Rest eines abgebrochenen ersten Exports ist (nur `data/` und `pages/`, darin nur Datendateien bekannter Namen und Seitendateien); sonst Fehler. Entfernt werden ausschließlich Dateien `pages/*.json`, die nach ihrem Inhalt Seitendateien dieses Formats sind (`page`, `objects`) und die der neue Export nicht mehr enthält. Andere `*.json` unter `data/` und `pages/` bleiben liegen.
- **Rückfrage** vor jeder Änderung an vorhandenen Dateien: Ordnername, Zahl der überschriebenen Dateien und getrennt Zahl der gelöschten Seitendateien; dazu liegenbleibende Fremddateien (der Import lehnt den Ordner mit ihnen ab) und ein Hinweis auf ein anderes Projekt (anderer Name oder keine gemeinsame Seite; eine Projekt-ID hat das Format nicht). Unveränderte Dateien werden nicht neu geschrieben. Verknüpfungen (Symlinks) werden weder gelesen noch verfolgt. Jede Datei wird einzeln atomar ersetzt, `project.json` zuletzt.
- **Stand:** `documentVersion` = Schemaversion (9). Der Leser nimmt nur diesen Stand. Jede künftige Migration bringt einen Umsetzschritt für JSON mit.

## Folgen

- JSON ist kein Archivformat; zum Aufbewahren dient `.ecad`.
- Bricht ein Export mitten im Schreiben ab, kann der Ordner alten und neuen Stand mischen. Ein erneuter Export behebt es, Git zeigt den Unterschied.
- Das Zusammenführen zweier Stände mit Git kann Verweise verletzen. Der Import prüft alles und lehnt ab; eine geführte Zusammenführung ist zurückgestellt (ADR 0061).
- Projekte mit mehr als 200 000 Entitäten lassen sich exportieren, aber nicht importieren (`ChangeSetLimits`).

Hinweis (M10): Ab Stand 10 liest der Import auch Stand 9 (Umsetzschritt, ADR 0064). Zusammenführen: ADR 0061. Abgelegte Revisionsstände sind nicht im Ordner (ADR 0060).

Hinweis (M15): Ab Stand 13 enthält der Ordner Bilder unter `images/` (ADR 0095).
