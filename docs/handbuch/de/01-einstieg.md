---
menu: file, file.new, file.saveAs, insert, insert.potentialConnector, insert.symbol, insert.wire, tools.checkProject, reports.createDefaults, file.export, file.export.projectPdf
features:
  - Zoom/Pan/Raster/Fang, Auswahl, Mehrfachauswahl
---

# Einstieg

ECAD Studio zeichnet Stromlaufpläne und baut daraus Kennzeichnung, Querverweise, Stücklisten und Klemmenpläne selbst auf. Dieses Kapitel führt Sie Schritt für Schritt durch ein kleines Beispiel: ein Schütz mit Ein-Taster, Aus-Taster und Selbsthaltung in 24 V.

## Die Oberfläche

![Das Arbeitsfenster mit Werkzeugleiste, linker Spalte, Zeichenfläche, Eigenschaften und Statuszeile](../bilder/einstieg-oberflaeche.png)

- Oben: die Menüs und darunter die Werkzeugleiste (Auswahl, Linie, Text, Leitung, Potenzial, Netz … und der Schalter `Automatisch verbinden`).
- Links: die Reiter `Seiten`, `Betriebsmittel`, `Symbole`, `Klemmen/Kabel` und `SPS`.
- Mitte: das Blatt, auf dem Sie zeichnen.
- Rechts: `Eigenschaften` des gewählten Objekts und darunter die `Layer`.
- Unten: die Statuszeile mit Projektname, Speicherstand, Mausposition in Millimetern, Raster, Fang und Zoom.

Mit dem Mausrad vergrößern und verkleinern Sie. Verschieben Sie den Ausschnitt mit gedrückter mittlerer Maustaste oder mit gedrückter `Leertaste` und linker Maustaste. `Strg+0` zeigt wieder die ganze Seite.

## Beispiel: Selbsthaltung

Die Koordinaten (X, Y in Millimetern) stehen unten in der Statuszeile, während Sie die Maus bewegen. Die Punkte rasten auf 4 mm ein. Kommt eine Angabe nicht genau hin, ist das nicht schlimm: Entscheidend ist, dass die Teile übereinander liegen.

### 1. Projekt anlegen

1. Wählen Sie `Datei › Neu` (`Strg+N`).
2. Erwartet: Ein neues Projekt „Neues Projekt“ mit Seite 1 ist offen. Unten steht „Noch nicht gespeichert“.
3. Wählen Sie `Datei › Speichern unter …` (`Strg+Umschalt+S`) und speichern Sie die Datei, zum Beispiel als `Beispiel.ecad`.

### 2. Potenziale 24V und 0V setzen

1. Wählen Sie `Einfügen › Potenzialverbinder …`.
2. Wählen Sie unter `Vorlagen` den Eintrag `24V (Gleichspannung +)` und bestätigen Sie mit `OK`.
3. Klicken Sie auf den Punkt X 100, Y 40. Drücken Sie `Esc`.
4. Wählen Sie den Befehl erneut, nehmen Sie `0V (Gleichspannung −)`, drücken Sie zweimal die `Leertaste` (der Verbinder zeigt dann nach oben) und klicken Sie auf X 100, Y 200. Drücken Sie `Esc`.

![Die Auswahl des Potenzials](../bilder/einstieg-potenzial.png)

### 3. Symbole setzen

1. Schalten Sie in der Werkzeugleiste den Schalter `Automatisch verbinden` ein (oder `Ansicht › Automatisch verbinden`). Ab Werk ist er aus. Er zeigt nun `Ein` und bleibt so, auch nach dem Beenden, bis Sie ihn wieder ausschalten.
2. Öffnen Sie den Reiter `Symbole` (oder `Einfügen › Symbol …`, `Strg+I`).
3. Geben Sie im Suchfeld den Namen ein und doppelklicken Sie das Symbol. Es hängt nun an der Maus. Liegt ein Anschluss genau in der Flucht eines freien Anschlusses, zeigt die Vorschau gestrichelt die Leitung, die entstehen wird.
4. Klicken Sie auf die angegebene Stelle und drücken Sie `Esc`.

Setzen Sie die Symbole in dieser Reihenfolge:

| Suchen nach                               | Stelle       | Kennzeichen  | Neue Leitungen       |
| ----------------------------------------- | ------------ | ------------ | -------------------- |
| `Sicherung, 1-polig`                      | X 100, Y 60  | -F1          | 1 (zu 24V)           |
| `Drucktaster, Öffner`                     | X 100, Y 92  | -S1          | 1 (zu -F1)           |
| `Drucktaster, Schließer`                  | X 100, Y 120 | -S2          | 1 (zu -S1)           |
| `Schützspule`                             | X 100, Y 160 | -K1          | 2 (zu -S2 und zu 0V) |
| `Schließer` (das erste, schlichte Symbol) | X 124, Y 120 | zunächst -K2 | 0                    |

So entsteht der ganze Strang von 24V bis 0V ohne das Leitungswerkzeug. 24V und 0V werden nie von selbst verbunden, weil es verschiedene Potenziale sind. Näheres steht unter [Automatisch verbinden](05-leitungen-potenziale.md#automatisch-verbinden).

![Nach dem Setzen der Symbole: fünf Leitungen verbinden 24V mit 0V](../bilder/einstieg-verbunden.png)

Die Kennzeichen vergibt das Programm selbst. Mit `R` oder `Leertaste` drehen Sie ein Symbol vor dem Absetzen, mit `M` spiegeln Sie es.

### 4. Den Kontakt dem Schütz zuordnen

Der Schließer neben dem Ein-Taster soll der Hilfskontakt von -K1 sein.

1. Wählen Sie oben `Auswahl` und klicken Sie den Schließer an.
2. Ändern Sie rechts das Feld `Kennzeichen` in `-K1` und drücken Sie `Eingabe`.
3. Erwartet: Die Frage „Betriebsmittel zuordnen“ erscheint. Wählen Sie `Zuordnen`.

Jetzt stehen Spule und Kontakt unter demselben Kennzeichen. Das Programm zeigt unter der Spule den Kontaktspiegel und am Kontakt, wo die Spule liegt.

Der Kontaktspiegel liegt hier auf der Leitung unter der Spule. Ziehen Sie ihn zur Seite:

1. Fassen Sie mit dem Werkzeug `Auswahl` die Schrift des Kontaktspiegels unter der Spule an (etwa bei X 92, Y 178).
2. Halten Sie die Maustaste gedrückt, ziehen Sie nach rechts bis etwa X 112, Y 178 und lassen Sie los.
3. Erwartet: Der Kontaktspiegel steht rechts neben der Leitung, die Spule ist an ihrem Platz geblieben. Die Statuszeile meldet „Text gewählt“. Mit `Esc` heben Sie die Wahl auf.

So verschieben Sie auch andere [Texte](06-querverweise.md#texte-verschieben).

### 5. Die Selbsthaltung zeichnen

Nur die Leitungen zum Kontakt fehlen noch. Wählen Sie `Einfügen › Leitung` (Taste `L`). Ein Anschluss wird beim Nähern gefangen; unten steht dann „Fangpunkt: Anschluss“. Klicken Sie nacheinander auf die beiden Enden und drücken Sie nach jeder Leitung `Esc`.

1. Selbsthaltung oben: Klicken Sie auf die Leitung bei (100, 112), dann auf den oberen Anschluss des Kontakts (124, 120). An der Leitung entsteht ein Knoten.
2. Selbsthaltung unten: Klicken Sie auf den unteren Anschluss des Kontakts (124, 132), dann auf die Leitung bei (100, 148).

Die Führung der Leitungen mit rechten Winkeln übernimmt das Programm.

![Die fertige Selbsthaltung](../bilder/einstieg-selbsthaltung.png)

Typische Fehler:

- Beim Setzen entsteht keine Leitung: Der Schalter steht auf `Aus`, oder das Symbol liegt nicht genau in der Flucht. Nehmen Sie mit `Esc` und `Strg+Z` zurück und setzen Sie neu.
- Eine gezeichnete Leitung endet daneben und hat ein offenes Ende. Löschen Sie sie (`Entf`) und zeichnen Sie neu, mit „Fangpunkt: Anschluss“ unten in der Statuszeile.
- Zwei Leitungen kreuzen sich nur. Ohne Knoten sind sie nicht verbunden.
- Etwas ist falsch gelaufen: `Strg+Z` nimmt den letzten Schritt zurück. Beenden Sie zuerst das Leitungswerkzeug mit `Esc`, sonst wird zusätzlich der vorige Befehl zurückgenommen.

### 6. Prüfen

Wählen Sie `Extras › Projekt prüfen` (`F8`). Unten öffnet sich das Fenster `Meldungen`. Erwartet bei diesem Beispiel: keine Fehler und keine Warnungen, aber Hinweise, dass -F1, -S1, -S2 und -K1 keinen Artikel haben und die Seite keinen Titel hat. Ein Doppelklick auf eine Meldung springt zur Stelle.

![Das Meldungsfenster nach der Prüfung](../bilder/einstieg-pruefung.png)

Den Seitentitel tragen Sie rechts unter `Titel` ein, wenn kein Objekt gewählt ist (etwa „Steuerung Schütz“).

### 7. Listen und PDF

1. Wählen Sie `Berichte › Standardberichte anlegen`. Öffnen Sie links den Reiter `Seiten`: Unten unter `BERICHTE` erscheinen unter anderem Deckblatt, Inhaltsverzeichnis, Betriebsmittelliste, Stückliste, Klemmenplan, Kabelplan und Verbindungsliste. Ein Klick öffnet die berechnete Seite.
2. Wählen Sie `Datei › Exportieren › Projekt als PDF …` und geben Sie einen Dateinamen an. Unten erscheint „Export fertig.“
3. Speichern Sie mit `Strg+S`.

Die Stückliste bleibt leer, solange keine Artikel zugeordnet sind. Wie das geht, steht in [Artikel und Stückliste](08-artikel-stueckliste.md).

## Weiter

- [Projekt, Struktur, Seiten](02-projekt-struktur-seiten.md)
- [Einstellungen, Kürzel, Bedienhilfen](19-einstellungen-kuerzel.md)
- [Grenzen und Annahmen](21-grenzen-annahmen.md)
