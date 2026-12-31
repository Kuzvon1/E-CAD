---
menu: file.export.pages, file.print, file.export.labels, file.export.json, file.import, file.import.dxf, file.import.labels, file.import.json
features:
  - PDF-Export (vektor, Bookmarks)
  - PDF mit anklickbaren Verweisen
  - Pläne drucken mit Vorschau
  - DXF Import/Export
  - AutomationML/CAEX
  - Excel-Roundtrip
  - JSON-Diff-Format (git-freundlich)
---
# Import und Export

## Exportieren

- `Datei › Exportieren › Projekt als PDF …`: alle Seiten samt Berichtsseiten in einer PDF-Datei mit Lesezeichen und [anklickbaren Verweisen](#pdf-mit-anklickbaren-verweisen).
- `Datei › Exportieren › Seiten als DXF/Bild …`: alle oder ausgewählte Seiten als PDF, DXF, SVG oder PNG (mit Auflösung). Zusätzlich die Montagefläche in wirklicher Größe (1:1).
- `Datei › Exportieren › Beschriftungen (Excel) …`: Texte wie Funktionstexte und Seitentitel als Excel-Datei.
- `Datei › Exportieren › JSON-Ordner …`: das Projekt als Ordner mit Textdateien, gut vergleichbar. Gespeicherte Revisionsstände sind nicht enthalten.

Ein Projekt-PDF fasst höchstens 20 000 Blätter, eine Excel-Datei 99 999 Zeilen je Blatt und 1 Million Zellen. Große Exporte dauern Minuten; das Fortschrittsfenster beim Export des Projekts und der Seiten hat `Abbrechen`.

## PDF mit anklickbaren Verweisen

Querverweise, Inhaltsverzeichnis und Pfadangaben in Listen sind im PDF anklickbar. Das gilt für:

- `Datei › Exportieren › Projekt als PDF …`: alle Sprünge,
- `Datei › Exportieren › Seiten als DXF/Bild …` mit Format PDF: nur Sprünge zu den gewählten Seiten,
- die Berichts-PDF (`Berichte › Bericht als PDF exportieren …`, `Berichtsseiten als PDF exportieren …`): nur Sprünge zu Blättern derselben Datei, also nicht in den Schaltplan.

Welche Stellen springen, steht unter [Springen im PDF](06-querverweise.md#springen-im-pdf). DXF, SVG, PNG und der Ausdruck auf Papier haben keine Sprünge.

**Bilder** stehen in PDF, SVG, PNG und im Ausdruck. Im DXF fehlen sie; die Fertigmeldung nennt die Zahl („Bilder, die im DXF fehlen: …“). Der JSON-Ordner legt sie im Unterordner `images` ab.

## Drucken

`Datei › Drucken …` (`Strg+P`) druckt die Pläne. Dazu muss eine Seite offen sein. Drucken geht auch bei einer freigegebenen Revision und ändert nichts. Hat das Projekt Übersetzungen, wählen Sie zuerst die Ausgabesprache.

![Der Druckdialog mit Vorschau](../bilder/druckdialog.png)

1. **Blätter:** `Aktuelle Seite`, `Ausgewählte Seiten` (ankreuzen) oder `Alle Seiten`. `Alle Seiten` enthält auch die Berichtsseiten. Einzelne Berichtsseiten lassen sich nicht wählen; nutzen Sie dafür die Berichts-PDF.
2. **Maßstab:** `Wirkliche Größe` ist voreingestellt. `An das Papier anpassen (nur verkleinern)` verkleinert auf das gewählte `Papier`, zum Beispiel A3 auf A4. Vergrößert wird nie.
3. **Ausgabe:** `Drucker` oder `In eine PDF-Datei ausgeben`.
4. Beim Drucker: `Drucker`, `Exemplare`, `Seitendruck` (einseitig oder doppelseitig) und `Farbe`.
5. Unter der Vorschau steht bei `Papier im Drucker`, welches Format Sie einlegen müssen und wie viele Bogen es werden, bei `Maßstab`, ob verkleinert wird. Blättern Sie mit den Pfeilen.
6. `Drucken` bzw. `Datei speichern …`.

Der Dialog merkt sich keine Einstellungen. Welche Papierformate ein Drucker führt, weiß das Programm nicht. Fehlt ein Format, verkleinert oder beschneidet der Druckertreiber das Blatt.

Haben Sie keinen Drucker eingerichtet, steht das im Dialog, und die Ausgabe geht in eine PDF-Datei. Höchstens 1 000 Blätter je Druck; für mehr nehmen Sie `Projekt als PDF`. `Abbrechen` beendet den Druck jederzeit; was schon beim Drucker ist, druckt er zu Ende. Das Programm nennt die Zahl der schon übergebenen Blätter. Lässt sich ein Bild nicht lesen, steht an seiner Stelle ein Rahmen mit Kreuz, und die Fertigmeldung nennt die Zahl.

## Maßstab prüfen

Prüfen Sie einmal je Drucker, ob er in wirklicher Größe druckt. Ein falscher Maßstab sieht auf dem Papier richtig aus.

Wichtig: „Wirkliche Größe“ meint das **Blatt**. Auf einer Aufbauplan-Seite im Maßstab 1 : 5 sind 100 mm auf dem Papier 500 mm im Schrank.

### 1. Prüfstrecken zeichnen

1. Öffnen Sie die Aufbauplan-Seite, die Sie drucken wollen.
2. Wählen Sie das Werkzeug `Linie`. Klicken Sie auf X 48, Y 40 und dann auf X 148, Y 40. Die Koordinaten stehen unten in der Statuszeile.
3. Klicken Sie auf X 48, Y 40 und dann auf X 48, Y 140. Drücken Sie `Esc`.

Damit haben Sie 100 mm waagerecht und 100 mm senkrecht. Liegen dort schon Teile des Plans, zeichnen Sie die Strecken an einer freien Stelle.

### 2. Drucken und messen

1. Drücken Sie `Strg+P`. Lassen Sie `Aktuelle Seite` und `Wirkliche Größe` gewählt.
2. Legen Sie das Papier ein, das bei `Papier im Drucker` steht, zum Beispiel A3.
3. Klicken Sie auf `Drucken`.
4. Messen Sie beide Strecken mit einem Stahllineal. Sie müssen 100 mm lang sein, höchstens 1 mm Abweichung.
5. Nehmen Sie die Prüfstrecken mit zweimal `Strg+Z` wieder heraus.

### 3. Wenn es nicht stimmt

1. **Falsches Papier:** Liegt wirklich das genannte Format im Drucker, und zwar im richtigen Fach? Liegt A4 statt A3 darin, passt der Treiber das Blatt an.
2. **Druckertreiber skaliert:** Öffnen Sie in den Windows-Einstellungen bei Ihrem Drucker die Druckeinstellungen. Schalten Sie Optionen wie „An Seite anpassen“, „Randlos“ oder eine Verkleinerung in Prozent aus. Drucken und messen Sie erneut.
3. **Ausweg über eine Datei:** Wählen Sie im Druckdialog `In eine PDF-Datei ausgeben` und `Datei speichern …`. Öffnen Sie die Datei in einem PDF-Programm und drucken Sie dort mit „Tatsächliche Größe“ oder 100 %. Messen Sie nach.

Stimmt auch das nicht, liegt es am Drucker. Verwenden Sie die Maße im Plan, nicht den Ausdruck als Schablone.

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
