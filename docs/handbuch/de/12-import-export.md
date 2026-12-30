---
menu: file.export.pages, file.print, file.export.labels, file.export.json, file.import, file.import.dxf, file.import.labels, file.import.json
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

## Drucken

`Datei › Drucken …` ist in dieser Fassung noch ausgegraut.

## Importieren

Artikeltabellen lesen Sie im Artikelfenster ein, siehe [unten](#artikel-mit-funktionen).

- `Datei › Importieren › DXF …`: Datei wählen, Einheit und Maßstab prüfen, Layer und Lage wählen. Es entstehen nur Linien und Texte, **keine Leitungen**.
- `Datei › Importieren › Beschriftungen (Excel) …`: die bearbeitete Excel-Datei einlesen. Ändern Sie nur Texte und löschen Sie keine ausgeblendeten Spalten. Bei Konflikten wählen Sie je Zeile.
- `Datei › Importieren › JSON-Ordner …`: öffnet den Ordner als neues, ungespeichertes Projekt. Bei sehr großen Projekten reagiert das Programm dabei einige Sekunden lang nicht.

![Die Vorschau beim DXF-Import](../bilder/import-dxf.png)

## Artikel mit Funktionen

`Extras › Artikel importieren …` liest auch die Kontakte Ihrer Artikel ein, wenn die Tabelle eine Spalte dafür hat. Den übrigen Ablauf beschreibt [Artikel und Stückliste](08-artikel-stueckliste.md#import).

1. Fügen Sie in Ihrer Tabelle eine Spalte `Funktionen` ein. Die Überschriften `Kontakte`, `Functions` und `Contacts` erkennt das Programm auch.
2. **Formatieren Sie die Spalte als Text**, bevor Sie sie füllen. Sonst hält das Tabellenprogramm eine Zelle mit `-` oder `@` am Anfang leicht für eine Formel.
3. Schreiben Sie die Funktionen in [Kurzschreibweise](08-artikel-stueckliste.md#kurzschreibweise) hinein.
4. Wählen Sie `Extras › Artikel importieren …` und die Datei. Prüfen Sie, dass bei `Funktionen` die richtige Spalte steht.
5. Stehen Artikel schon im Stamm, wählen Sie unter `Vorhandene Artikel` den Eintrag `Neue hinzufügen und vorhandene aktualisieren`.
6. Sehen Sie die fehlerhaften Zeilen an und klicken Sie auf `Importieren`.

| Hersteller | Bestellnummer | Funktionen |
| --- | --- | --- |
| Muster | K-100 | `Schützspule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22` |
| Muster | H-200 | `S 53/54 63/64` |
| Muster | R-300 | `Relaisspule A1/A2; W 11/12/14 21/22/24` |
| Muster | SCHILD-1 | `-` |

- **Leere Zelle** oder gar keine Spalte: keine Angabe. Funktionen, die im Stamm schon stehen, **bleiben erhalten**. Eine reine Preisliste löscht also keine Funktionen.
- **`-`** heißt: Der Artikel hat keine elektrische Funktion. Vorhandene Funktionen werden damit gelöscht.
- **Fehlerhafte Zeilen** nennt das Fenster mit Zeile und Stelle, zum Beispiel „Zeile 4, Funktionen: Stelle 12: …“. Die Stelle zählt die Zeichen in der Zelle. Eine fehlerhafte Zeile wird ganz ausgelassen, die übrigen werden übernommen.
- **Wechsler in ungewöhnlicher Reihenfolge**, etwa `W 11/14/12`, nennt die Vorschau als Hinweis. Übernommen werden sie trotzdem.
- **Fremde Anschlussnamen** bei Geräten ohne Kontakte, etwa `BN/BU/BK` am Sensor, nennt die Vorschau ebenfalls. Das Programm ordnet sie dem Schaltzeichen der Reihe nach zu. Prüfen Sie die Lage danach im Artikel.
- **Freier Text** wie „2S+2Ö“ in einer Spalte `Kontakte` lässt sich nicht lesen, alle diese Zeilen wären fehlerhaft. Stellen Sie `Funktionen` dann auf `– nicht importieren –`.
- In einer CSV-Datei mit Semikolon als Trennzeichen muss die Zelle in Anführungszeichen stehen. Tabellenprogramme machen das beim Speichern selbst.

Den Austausch der SPS-Belegung als CSV oder AutomationML beschreibt [SPS und Bus](10-sps-bus.md).

Ob ein bestimmtes CAD- oder Excel-Programm die Dateien fehlerfrei öffnet, ist nicht erprobt. Probieren Sie den Weg einmal mit Ihrem Programm.
