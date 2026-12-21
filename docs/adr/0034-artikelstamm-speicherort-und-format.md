# ADR 0034 – Artikelstamm: Speicherort und Format

Status: angenommen (M6-Planung, 2026-12-21; Speicherort vom Anwender zu bestätigen)

## Kontext
M6 bringt Artikeldaten (Hersteller, Typ, Bestellnummer, Preis, Maße B/H/T, Datenblatt-Link, ECLASS-ID), Import aus CSV/XLSX und die Stückliste. M8 braucht die Maße für den Schaltschrankaufbau. Grundsätze aus CLAUDE.md: Offline-first, keine Herstellerdaten mitliefern, Projektdatei verlustfrei und versioniert. Symbole werden bereits als Kopie ins Projekt übernommen (ADR 0014), damit ein Projekt ohne Bibliothek vollständig ist.

Optionen:
1. **Globaler Stamm (eigene SQLite-Datei) + Kopie der verwendeten Artikel im Projekt** (wie Symbole).
2. Nur im Projekt (jedes Projekt importiert seine Artikel selbst).
3. Nur global, Projekt verweist per Schlüssel (Projekt ohne Stamm unvollständig, Weitergabe bricht).

## Entscheidung
Option 1.
- **Stamm**: eigene SQLite-Datei `articles.ecadparts` im Benutzerordner der App (`<userData>`), `PRAGMA application_id = 0x45434150` („ECAP“), eigene Schemaversion und Migrationskette (ADR 0038), Zugriff nur aus Main über `@ecad/db` `createArticleLibraryStore` (Contract `articleLibrary.ts`). Keine Arbeitskopie: Änderungen sind SQLite-Transaktionen direkt auf der Datei; vor Migrationen Sicherungskopie. Ein anderer Pfad (z. B. Netzlaufwerk für ein Team) ist über die App-Einstellung `articleLibraryPath` wählbar; gleichzeitiges Schreiben mehrerer Rechner ist nicht Ziel von M6 (SQLite-Sperren, `busy_timeout`; Mehrbenutzer M10).
- **Projekt**: Entität `article` mit vollständiger Kopie der Artikeldaten. Berichte nutzen ausschließlich die Projektkopien. Abgleich mit dem Stamm nur ausdrücklich („Artikel aus Stamm aktualisieren“ mit Vorschau der Abweichungen, `DiffProjectArticles`); der Stamm wird nie still aus einem Projekt geändert.
- **Identität**: (Hersteller, Bestellnummer) nach Normalisierung (Randleerzeichen weg, innere Leerzeichen zusammengefasst, Groß-/Kleinschreibung bleibt). Eindeutig im Stamm und je Projekt.
- **Felder** (`ArticleData`): Hersteller, Bestellnummer, Typbezeichnung, Bezeichnung, Warengruppe, Einheit (`piece`/`meter`), Preis (ganzzahlig in 1/10 000 der Währung + ISO-4217-Code), Maße B/H/T in 1/100 mm (wie alle Längen, ADR 0008), Datenblatt-Link, ECLASS-Code `NN-NN-NN-NN` + Version, Zubehörliste (Schlüssel + Menge), freie Merkmale.
- **Geld und Mengen ganzzahlig** (Menge in 1/1000 der Einheit), Zeilensumme mit BigInt und kaufmännischer Rundung auf 1/10 000; Rundung auf Cent erst in der Anzeige. Damit summiert die Stückliste exakt und Golden-Tests sind bytegleich.
- **ECLASS** nur als Kennungsfeld mit öffentlich dokumentierter Struktur (vier zweistellige Ebenen). Keine ECLASS-Inhalte (Klassennamen, Merkmalsdefinitionen) im Produkt.
- **Datenblatt-Link**: nur `http`/`https`, keine Benutzerdaten im Link, keine Steuerzeichen, ≤ 2048 Zeichen; Prüfung in core (`validateDatasheetUrl`) beim Speichern/Import und erneut in Main mit `new URL`. Geöffnet wird nur auf Klick, nach nativer Rückfrage mit Anzeige des Hosts, über `shell.openExternal`. Die App lädt nie selbst etwas aus dem Netz.
- **Keine Herstellerdaten**: Es wird kein Artikelinhalt mitgeliefert; Testartikel sind frei erfunden (Hersteller „Beispielwerk Nord/Süd“, Links auf `example.invalid`).

## Folgen
- Neue Datei im Benutzerordner, eigener Migrationspfad, eigene IPC-Gruppe `article-library:*` (articleIpc.ts).
- Projekte bleiben ohne Stamm vollständig (Weitergabe, Archiv); doppelte Datenhaltung ist gewollt und über den Abgleich beherrschbar.
- Später möglich ohne Formatbruch: mehrere Stämme, Stamm-Export/-Import als Datei (gleiches SQLite-Format), Übernahme von Projektartikeln in den Stamm.
