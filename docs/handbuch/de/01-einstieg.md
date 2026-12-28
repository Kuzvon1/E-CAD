---
menu: file, file.new, file.saveAs, insert, insert.potentialConnector, insert.symbol, insert.wire, tools.checkProject, reports.createDefaults, file.export, file.export.projectPdf
features:
  - Zoom/Pan/Raster/Fang, Auswahl, Mehrfachauswahl
---
# Einstieg

ECAD Studio zeichnet Stromlaufpläne und baut daraus Kennzeichnung, Querverweise, Stücklisten und Klemmenpläne selbst auf. Dieses Kapitel führt Sie Schritt für Schritt durch ein kleines Beispiel: ein Schütz mit Ein-Taster, Aus-Taster und Selbsthaltung in 24 V.

## Die Oberfläche

![Das Arbeitsfenster mit Werkzeugleiste, linker Spalte, Zeichenfläche, Eigenschaften und Statuszeile](../bilder/einstieg-oberflaeche.png)

- Oben: die Menüs und darunter die Werkzeugleiste (Auswahl, Linie, Text, Leitung, Potenzial, Netz …).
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

1. Öffnen Sie den Reiter `Symbole` (oder `Einfügen › Symbol …`, `Strg+I`).
2. Geben Sie im Suchfeld den Namen ein und doppelklicken Sie das Symbol. Es hängt nun an der Maus.
3. Klicken Sie auf die angegebene Stelle und drücken Sie `Esc`.

| Suchen nach | Stelle | Kennzeichen |
| --- | --- | --- |
| `Sicherung, 1-polig` | X 100, Y 60 | -F1 |
| `Drucktaster, Öffner` | X 100, Y 92 | -S1 |
| `Drucktaster, Schließer` | X 100, Y 120 | -S2 |
| `Schützspule` | X 100, Y 160 | -K1 |
| `Schließer` (das erste, schlichte Symbol) | X 124, Y 120 | zunächst -K2 |

Die Kennzeichen vergibt das Programm selbst. Mit `R` oder `Leertaste` drehen Sie ein Symbol vor dem Absetzen, mit `M` spiegeln Sie es.

### 4. Den Kontakt dem Schütz zuordnen

Der Schließer neben dem Ein-Taster soll der Hilfskontakt von -K1 sein.

1. Wählen Sie oben `Auswahl` und klicken Sie den Schließer an.
2. Ändern Sie rechts das Feld `Kennzeichen` in `-K1` und drücken Sie `Eingabe`.
3. Erwartet: Die Frage „Betriebsmittel zuordnen“ erscheint. Wählen Sie `Zuordnen`.

Jetzt stehen Spule und Kontakt unter demselben Kennzeichen. Das Programm zeigt unter der Spule den Kontaktspiegel und am Kontakt, wo die Spule liegt.

In diesem kleinen Beispiel läge der Kontaktspiegel auf der Leitung unter der Spule, und er lässt sich nicht von Hand verschieben. Stellen Sie deshalb auf die Liste um:

1. Wählen Sie `Datei › Projekteigenschaften …`.
2. Stellen Sie unter Querverweise bei `Darstellung an der Spule` den Eintrag `Liste` ein und bestätigen Sie mit `OK`.
3. Erwartet: Der Verweis, zum Beispiel `/1.3`, steht jetzt rechts neben der Spule.

### 5. Leitungen ziehen

Wählen Sie `Einfügen › Leitung` (Taste `L`). Ein Anschluss wird beim Nähern gefangen; unten steht dann „Fangpunkt: Anschluss“, an einem Potenzialverbinder „Fangpunkt: Knoten“. Klicken Sie nacheinander auf die beiden Enden und drücken Sie nach jeder Leitung `Esc`.

1. Von 24V (100, 40) zum oberen Anschluss der Sicherung (100, 60).
2. Vom unteren Anschluss der Sicherung (100, 72) zum oberen des Aus-Tasters (100, 92).
3. Vom Aus-Taster (100, 104) zum Ein-Taster (100, 120).
4. Vom Ein-Taster (100, 132) zur Spule (100, 160).
5. Von der Spule (100, 172) zu 0V (100, 200).
6. Selbsthaltung oben: Klicken Sie auf die Leitung bei (100, 112), dann auf den oberen Anschluss des Kontakts (124, 120). An der Leitung entsteht ein Knoten.
7. Selbsthaltung unten: Klicken Sie auf den unteren Anschluss des Kontakts (124, 132), dann auf die Leitung bei (100, 148).

Die Führung der Leitungen mit rechten Winkeln übernimmt das Programm.

![Die fertige Selbsthaltung](../bilder/einstieg-selbsthaltung.png)

Typische Fehler:

- Die Leitung endet daneben und hat ein offenes Ende. Löschen Sie sie (`Entf`) und zeichnen Sie neu, mit „Fangpunkt: Anschluss“ (am Potenzialverbinder „Fangpunkt: Knoten“) unten in der Statuszeile.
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
