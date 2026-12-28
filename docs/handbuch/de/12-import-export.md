---
menu: file.export.pages, file.export.labels, file.export.json, file.import, file.import.dxf, file.import.labels, file.import.json
features:
  - PDF-Export (vektor, Bookmarks)
  - DXF Import/Export
  - AutomationML/CAEX
  - Excel-Roundtrip
  - JSON-Diff-Format (git-freundlich)
---
# Import und Export

## Exportieren

- `Datei › Exportieren › Projekt als PDF …`: alle Seiten samt Berichtsseiten in einer PDF-Datei mit Lesezeichen.
- `Datei › Exportieren › Seiten als DXF/Bild …`: alle oder ausgewählte Seiten als PDF, DXF, SVG oder PNG (mit Auflösung). Zusätzlich die Montagefläche in wirklicher Größe (1:1).
- `Datei › Exportieren › Beschriftungen (Excel) …`: Texte wie Funktionstexte und Seitentitel als Excel-Datei.
- `Datei › Exportieren › JSON-Ordner …`: das Projekt als Ordner mit Textdateien, gut vergleichbar. Gespeicherte Revisionsstände sind nicht enthalten.

Ein Projekt-PDF fasst höchstens 20 000 Blätter, eine Excel-Datei 99 999 Zeilen je Blatt und 1 Million Zellen. Große Exporte dauern Minuten; das Fortschrittsfenster beim Export des Projekts und der Seiten hat `Abbrechen`.

## Importieren

- `Datei › Importieren › DXF …`: Datei wählen, Einheit und Maßstab prüfen, Layer und Lage wählen. Es entstehen nur Linien und Texte, **keine Leitungen**.
- `Datei › Importieren › Beschriftungen (Excel) …`: die bearbeitete Excel-Datei einlesen. Ändern Sie nur Texte und löschen Sie keine ausgeblendeten Spalten. Bei Konflikten wählen Sie je Zeile.
- `Datei › Importieren › JSON-Ordner …`: öffnet den Ordner als neues, ungespeichertes Projekt. Bei sehr großen Projekten reagiert das Programm dabei einige Sekunden lang nicht.

![Die Vorschau beim DXF-Import](../bilder/import-dxf.png)

Den Austausch der SPS-Belegung als CSV oder AutomationML beschreibt [SPS und Bus](10-sps-bus.md).

Ob ein bestimmtes CAD- oder Excel-Programm die Dateien fehlerfrei öffnet, ist nicht erprobt. Probieren Sie den Weg einmal mit Ihrem Programm.
