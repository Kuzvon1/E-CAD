# ADR 0037 – Import aus CSV und XLSX (eigener Leser)

Status: angenommen (M6-Planung, 2026-12-21; „keine Fremdabhängigkeit“ vom Anwender zu bestätigen)

## Kontext
Artikeldaten kommen vom Anwender als CSV oder Excel-Datei (XLSX). Importdateien sind nicht vertrauenswürdig (Größe, Zip-Bomben, XML-Entitäten). `packages/io` ist rein (`types: []`, keine Node-APIs). Neue Abhängigkeiten müssen Apache-2.0-kompatibel und gut gepflegt sein. Für PDF wurde bereits ein eigener Writer gebaut (ADR 0033).

Geprüfte Optionen für XLSX:
1. **SheetJS (`xlsx`)**: Apache-2.0, aber die npm-Version ist seit Jahren auf 0.18.5 eingefroren und hat bekannte Sicherheitsmeldungen (Prototype Pollution, ReDoS); neuere Stände nur vom eigenen CDN des Projekts – schlecht in eine nachvollziehbare Lieferkette einzubinden.
2. **ExcelJS**: MIT, großer Funktionsumfang (Schreiben, Stile), viele transitive Abhängigkeiten (ZIP-, XML-, Archiv-Pakete), Pflege schwankend.
3. **Kleinere Leser** (z. B. `read-excel-file`): MIT, ziehen eigene ZIP-/XML-Abhängigkeiten nach; Verhalten bei feindlichen Dateien müsste ohnehin selbst abgesichert werden.
4. **Eigener minimaler Leser**: ZIP (zentrales Verzeichnis, Methoden stored/deflate, Entpacken über injiziertes `zlib.inflateRawSync` mit `maxOutputLength`) + eigener XML-Tokenizer für die SpreadsheetML-Teilmenge (Arbeitsmappe, Beziehungen, Shared Strings, Arbeitsblätter). Geschätzt 800–1200 Zeilen inklusive Grenzen.

## Entscheidung
Option 4, keine neue Abhängigkeit.
- Wir brauchen nur Lesen von Zellwerten (Text, Zahl, Wahrheitswert, zwischengespeicherte Formelergebnisse), keine Stile, Datumsformate oder Formeln. Die Teilmenge ist klein und in ECMA-376 öffentlich beschrieben.
- Sicherheit liegt vollständig in unserer Hand und ist testbar: Größen- und Verhältnisgrenzen je Eintrag und gesamt (`TabularImportLimits`), CRC-32-Prüfung, nur ASCII-Namen ohne `..`, kein ZIP64/keine Verschlüsselung, `<!DOCTYPE`/`<!ENTITY` → Fehler (keine Entitätsexpansion, keine externen Ressourcen), begrenzte Verschachtelungstiefe, Zeilen/Spalten/Zelllänge begrenzt. Formeln und Makros werden nie ausgeführt; `.xls` (binär) wird abgelehnt.
- Deterministisch und offline, gleiches Muster wie PDF (Kompression injiziert).
- **CSV**: eigener Parser (RFC 4180, Trennzeichen `;`/`,`/Tab automatisch), Kodierung: UTF-8 (mit/ohne BOM), sonst Windows-1252 mit Hinweis (übliche Ausgabe von Excel „CSV (Trennzeichen-getrennt)“); UTF-16 → Fehler mit Hinweis.
- **Zuordnung** der Spalten im Assistenten (`ArticleImportMapping`) mit Vorschlag aus eigenen Synonymen de/en; keine Nachbildung herstellerspezifischer Exportformate. Zahlen aus Textzellen nach gewähltem Dezimaltrennzeichen, XLSX-Zahlzellen immer mit Punkt.
- Ablauf: Datei bleibt in Main (Token), Renderer sieht nur Vorschauzeilen; Übernahme in einer Transaktion in den Stamm; fehlerhafte Zeilen werden mit Zeilennummer und Grund gemeldet und nicht übernommen.

## Folgen
- io bekommt `parseCsvFile`, `readXlsxFile`, `proposeArticleImportMapping`, `mapArticleRows` (Contract `tabularImport.ts`, `articleLibrary.ts`); Tests mit selbst erzeugten Dateien (auch feindlich: Bombe, Entitäten, kaputtes Verzeichnis, falsche CRC). Testdateien werden im Test aus Bytes gebaut, nicht mit Excel erstellt.
- XLSX-Export (Excel-Roundtrip) bleibt M9; der Leser ist dafür die Gegenprobe. Falls dort ein Writer nötig wird, neue Prüfung derselben Optionen.
