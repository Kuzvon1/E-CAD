# ADR 0052 – DXF-Austausch

Status: angenommen (M9-Planung, 2026-12-22). Ändert die Folge „Verbindungserkennung beim DXF-Import“ aus ADR 0018.

## Kontext
Abnahme M9: Der DXF-Roundtrip erhält die Geometrie. DXF ist vom Hersteller öffentlich beschrieben (Autodesk DXF Reference, help.autodesk.com). Die Referenz wird gelesen, nicht kopiert; auf den gelesenen Seiten stand keine Nutzungslizenz. Freie DXF-Bibliotheken wurden für diese Entscheidung nicht einzeln verglichen: Gebraucht wird nur eine kleine Teilmenge, die Ausgabe muss bytegleich sein, und die Absicherung gegen feindliche Dateien müssten wir ohnehin selbst nachweisen.

## Entscheidung
- **Eigener Schreiber und Leser in io**, keine neue Abhängigkeit (Muster ADR 0033, 0037).
- **Schreiben aus der Display-Liste.** Damit geht jede Seitenart, auch Aufbauplan und Berichte. Symbole werden als einzelne Linien geschrieben, nicht als Blöcke.
- **Version `AC1015` (AutoCAD 2000), ASCII.** Sie kennt Linienzüge mit Breite und Linienstärken; R12 kennt sie nicht, neuere Stände bringen uns nur echte Farben und UTF-8. Farben werden deshalb auf die Palette gerundet, Sonderzeichen als `\U+XXXX` geschrieben.
- **Einheit Millimeter, 1:1 zum Blatt, y nach oben.** Eine Datei je Seite.
- **Montagefläche in wirklicher Größe:** Zusätzlich zur Aufbauplanseite lässt sich jede Fläche 1:1 ausgeben (render `buildCabinetSurfaceScene` mit Maßstab 1). Schrift behält ihre Blattgröße und wirkt dort klein.
- **Lesen:** LINE, LWPOLYLINE, POLYLINE (2D), CIRCLE, ARC, ELLIPSE, SPLINE, TEXT, MTEXT, SOLID, vollflächige HATCH, INSERT (aufgelöst), DIMENSION (über ihren Block). Alles andere wird gezählt und gemeldet, nie still verworfen. DWG und binäres DXF lehnt der Leser mit verständlicher Meldung ab.
- **Import nur mit Vorschau:** Einheit (aus der Datei oder gewählt), Maßstab, Lage, Layer. Ein Undo-Schritt.
- **Keine Verbindungserkennung.** Eine DXF-Linie sagt nicht, ob sie Leitung, Symbolteil oder Rahmen ist; Kreuzung und Abzweig sind nicht unterscheidbar. Automatisch erzeugte Leitungen ergäben eine falsche Netzliste, die richtig aussieht. Der Import liefert Grafik. Ein ausdrücklicher Befehl „Linien in Leitungen umwandeln“ für eine Auswahl ist später additiv möglich.

## Was „Geometrie erhalten“ heißt
Vergleich nach Export und Import auf dieselbe Seitengröße, Maßstab 1:1:
- Endpunkte, Eckpunkte, Mittelpunkte, Radien: gleich in 1/100 mm. Winkel: gleich in 1/1000 Grad.
- Bögen: gleicher überstrichener Bereich, Drehsinn normiert.
- Texte: Inhalt, Einfügepunkt auf der Grundlinie, Höhe, Drehung, waagerechte Ausrichtung.
- Objektarten dürfen wechseln: Bemaßung → Linien und Text, Symbol → Linien. Farbe und Linienart sind nicht Teil der Zusage.

## Folgen
- Aus einem exportierten Schaltplan entsteht beim Import keine Schaltung mehr. Dafür gibt es `.ecad` und JSON (ADR 0054).
- Ob ein bestimmtes CAD-Programm die Datei fehlerfrei öffnet, belegen unsere Tests nicht. Das prüft der Anwender einmal mit seinem Programm.
- Schriftbreiten können im Zielprogramm abweichen, weil DXF keine Schrift einbettet.
