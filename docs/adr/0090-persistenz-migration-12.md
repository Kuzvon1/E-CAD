# ADR 0090 – Persistenz M14: Migration 12, Artikelstamm Stand 2, Makros Version 2

Status: angenommen (M14-Planung, 2026-12-30; Dateistand 12 dem Anwender vorgelegt)

## Kontext
Ein Programm aus M13 lehnt unbekannte Felder in Artikeln ab. Im Projekt hieße das „Datei ungültig“. Im Stamm wäre es schlimmer: Datensätze mit `functions` gälten als ungültig, fehlten ohne Fehlermeldung in der Suche, und ein Import überschriebe sie. Makros haben keinen Dateistand, nur `formatVersion` 1 mit genauem Vergleich.

## Entscheidung
**Projekt, Migration 12 `article_functions`**
- Keine Tabelle, keine Änderung an Artikeln. Ergänzt nur `crossReferences.contactMirrorFreeContacts` = `false` als eingefrorenes Literal.
- `ProjectJsonDocumentVersion` = 12, eingefrorener Umsetzschritt 11 → 12 für JSON-Ordner und abgelegte Stände. Der Schritt ergänzt ein Feld in einer vorhandenen Gruppe; das kann `Step` bisher nicht und wird dort erweitert. Bytes und Prüfsummen der Stände bleiben.
- Sicherungskopie wie immer.

**Artikelstamm Stand 2 `article_functions`**
- Spalten an `article`: `has_functions`, `contacts_no`, `contacts_nc`, `contacts_co`, `has_accessories` (alle `INTEGER NOT NULL DEFAULT 0`), abgeleitet beim Schreiben; nur Vorauswahl für den Vorschlag. Die Migration füllt `has_accessories` aus dem JSON, die übrigen bleiben 0. Teilindex auf `has_functions = 1 OR has_accessories = 1`.
- Sicherungskopie `<name>.bak-v1` und Ablehnung neuerer Dateien gibt es schon.
- **Meldung:** Heute steht beim Stamm „Das Projekt wurde mit einer neueren Programmversion erstellt (Dateiversion {{fileVersion}} …“ mit leeren Platzhaltern, weil `toLibraryError` die Werte verwirft. Der Stamm bekommt einen eigenen Text mit beiden Zahlen. Die schon gebaute Fassung 0.13.0 zeigt weiter den alten Text; sie öffnet die Datei aber nicht und ändert nichts.

**Makros**
- `MacroFormat.version` = 2, gelesen werden 1 und 2. Umsetzschritt 1 → 2 ohne inhaltliche Änderung, an einer Stelle vor der Prüfung. Geschrieben wird immer 2, damit M13 „aus einer neueren Programmversion“ meldet statt „ungültig“.
- `ClipboardFormat.version` bleibt 1: Die Nutzlast ändert sich nur additiv, und ihr Rahmen (Makro) trägt den Stand.

**Schon jetzt im Format, für 14.7**
- `TerminalType.levelFunctions?` und `SymbolDefinition.pathContactKinds?` nimmt Migration 12 mit auf: Prüfung, Speichern, JSON, Makro, Revisionsvergleich. Ausgewertet werden sie erst mit Aufgabe T7. Entfällt T7, schreibt sie niemand, und eine spätere Fassung braucht dafür keine neue Migration. Würden sie später unter Stand 12 ergänzt, nennte die erste M14-Fassung solche Dateien ungültig.
- **Lage der Anschlussbezeichnungen** je Symbol (Vorgabe 13.2 „bei Bedarf“) kommt nicht hinein: Bedarf ist nicht gemeldet, und M15 hebt den Stand ohnehin.

**Was sonst geprüft ist**
| Stelle | Befund | Folge |
|---|---|---|
| Zwischenablage | überträgt ganze Artikel; `sameArticleData` vergleicht kanonisch | nur Test |
| Abgleich mit dem Stamm | vergleicht über `ArticleDataKeys` | Schlüssel ergänzen, Feldname in der Anzeige |
| `toArticleData` (Desktop) | legt jeden Schlüssel an, auch mit `undefined` | Prüfung behandelt `undefined` wie fehlend |
| `serializeArticle` (Stamm) | schreibt eine feste Feldliste, ließe `functions` stillschweigend weg | ergänzen, Test |
| Revisionsvergleich | unbekannte Objektlisten erscheinen als „geändert“ | Kurzschreibweise als Wert, Feldname de/en |
| Übersetzung | nur `description` | keine Änderung |
| Plugins | sehen Schlüssel, Bezeichnung, Menge | keine Änderung, Schnittstelle bleibt; Funktionen bei Bedarf additiv |
| Suchen/Ersetzen | feste Felder | keine Änderung |

## Folgen
- M13 öffnet Projekte, JSON-Ordner, Makros und Stamm aus M14 nicht mehr.
- Vor der ersten Änderung werden JSON-Ordner Stand 11, ein abgelegter Stand 11, Makro Version 1 und Stamm Stand 1 eingefroren. `schema-v11.ecad` liegt schon vor und enthält 19 Artikel.
- Der JSON-Ordner zeigt nach dem ersten Export zwei geänderte Zeilen.

## Nachtrag aus der Umsetzung (2026-12-30)
`levelFunctions` und `pathContactKinds` werden seit M14 ausgewertet und sind im Klemmentypfenster und im Symbol-Editor einstellbar. Eine geänderte Ebenenzahl passt die Liste an, statt abgelehnt zu werden.
