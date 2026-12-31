---
menu: edit, edit.undo, edit.redo, edit.redoAlt, edit.cut, edit.copy, edit.paste, edit.duplicate, edit.delete, edit.deleteAndClose, edit.resetText, edit.resetAllTexts, edit.selectAll, edit.rotate, edit.mirrorHorizontal, edit.mirrorVertical, edit.properties, view, view.zoomFit, view.zoomIn, view.zoomOut, view.previousPage, view.nextPage, insert.image, view.grid, view.snap, tools.findReplace
features:
  - Undo/Redo (Command-Pattern)
  - Seiten blättern mit Bild auf und Bild ab
  - Grafikprimitive und Bemaßung
  - Layer und Sichtbarkeiten
  - Kopieren/Einfügen über Seiten, Spiegeln, Drehen
  - Suchen/Ersetzen über das Projekt
  - Navigator, Eigenschaftenfenster
  - Firmenlogo und Bilder (PNG, JPEG)
---
# Zeichnen und Bearbeiten

## Auswählen und verschieben

- Klick wählt ein Objekt. Mit `Umschalt` wählen Sie mehrere. Ein aufgezogener Rahmen wählt alles darin.
- `Bearbeiten › Alles auswählen` (`Strg+A`) wählt die ganze Seite.
- Verschieben: mit der Maus ziehen oder mit den Pfeiltasten um einen Rasterschritt, mit `Umschalt` um fünf.
- Kennzeichen, Kontaktspiegel und andere Texte lassen sich [einzeln verschieben](06-querverweise.md#texte-verschieben).
- Ein Symbol ohne angeschlossene Leitungen, das Sie mit der Maus auf eine Leitung ziehen, wird beim Loslassen [in die Leitung eingesetzt](05-leitungen-potenziale.md#symbol-in-eine-leitung-setzen).
- `Esc` bricht eine Aktion ab und hebt danach die Auswahl auf.

## Werkzeuge zum Zeichnen

In der Werkzeugleiste: `Linie`, `Polylinie`, `Rechteck`, `Kreis`, `Bogen`, `Text` und `Bemaßung`. Unter dem Mauszeiger über einem Werkzeug steht, wie es bedient wird. Eine Polylinie beenden Sie mit Doppelklick oder `Eingabe`.

Grafik ist keine Verdrahtung: Nur Leitungen (siehe [Leitungen und Potenziale](05-leitungen-potenziale.md)) zählen elektrisch. In den Eigenschaften stellen Sie Linienfarbe, Breite, Linienart, Füllfarbe und Text ein.

![Beispiele für Grafik, Text und Bemaßung](../bilder/zeichnen-grafik.png)

## Ansicht, Raster und Fang

- `Ansicht › Ganze Seite` (`Strg+0`), `Ansicht › Vergrößern` (`Strg++`), `Ansicht › Verkleinern` (`Strg+-`).
- `Ansicht › Vorherige Seite` (`Bild auf`) und `Ansicht › Nächste Seite` (`Bild ab`) blättern in der Reihenfolge des Seitenbaums. Auf der ersten und letzten Seite geschieht nichts; Berichtsseiten gehören nicht dazu.
- `Ansicht › Raster` (`F7`) und `Ansicht › Fang` (`F9`) schalten ein und aus. Mit Fang rasten Punkte am Raster, an Anschlüssen, Endpunkten und Leitungen ein. Unten steht, welcher Fangpunkt greift.

## Bearbeiten

- `Bearbeiten › Rückgängig` (`Strg+Z`), `Bearbeiten › Wiederholen` (`Strg+Y` oder `Strg+Umschalt+Z`). Der Menütext nennt, was zurückgenommen wird.
- `Bearbeiten › Ausschneiden` (`Strg+X`), `Kopieren` (`Strg+C`), `Einfügen` (`Strg+V`), `Duplizieren` (`Strg+D`), auch auf andere Seiten und in andere Projekte. Beim Einfügen von Betriebsmitteln fragt das Programm: `Neu vergeben` oder `Beibehalten`.
- `Bearbeiten › Löschen` (`Entf`).
- `Bearbeiten › Löschen und Leitung schließen` entfernt ein Symbol und verbindet die Leitungen davor und dahinter wieder. Wann das geht, steht unter [Löschen und Leitung schließen](05-leitungen-potenziale.md#löschen-und-leitung-schließen).
- `Bearbeiten › Text zurücksetzen` und `Bearbeiten › Alle Texte dieses Symbols zurücksetzen` bringen verschobene Texte an ihre Standardlage zurück.
- `Bearbeiten › Drehen` (`Strg+R` oder `R`), `Waagerecht spiegeln` (`M`), `Senkrecht spiegeln` (`Umschalt+M`).
- `Bearbeiten › Eigenschaften …` (`Alt+Eingabe`) setzt den Cursor in die Eigenschaften rechts.

## Bilder

Fotos, Skizzen und Logos setzen Sie als PNG- oder JPEG-Datei auf eine Seite. Für das Logo im Schriftfeld gibt es eine [eigene Anleitung](02-projekt-struktur-seiten.md#firmenlogo-ins-schriftfeld).

1. Wählen Sie `Einfügen › Bild …` und die Datei.
2. Das Bild hängt am Mauszeiger. `R` oder `Leertaste` dreht es um 90 Grad, `Esc` bricht ab.
3. Klicken Sie auf die Stelle der linken oberen Ecke.

![Ein ausgewähltes Bild mit seinen Eigenschaften](../bilder/bild-seite.png)

- **Größe:** Wählen Sie das Bild und ziehen Sie an einer der vier Ecken. Das Seitenverhältnis bleibt. Oder tragen Sie rechts `Breite (mm)` oder `Höhe (mm)` ein; das andere Maß folgt.
- **Lage:** verschieben wie andere Objekte, oder rechts `Ecke X (mm)` und `Ecke Y (mm)`.
- **Drehen und spiegeln:** `Bearbeiten › Drehen`, `Waagerecht spiegeln`, `Senkrecht spiegeln`.
- **Ersetzen:** rechts `Bild ersetzen …` oder rechte Maustaste auf das Bild. Lage und Drehung bleiben, das neue Bild wird in das alte Rechteck eingepasst.
- **Kopieren:** wie andere Objekte, auch in ein anderes Projekt.

Gut zu wissen:

- Ein neues Bild ist höchstens 80 mm breit oder hoch.
- Ein Foto mit gespeicherter Drehung steht richtig herum. Das Programm meldet „Die Drehung aus der Bilddatei wurde übernommen.“
- Dasselbe Bild liegt nur einmal in der Projektdatei, auch wenn es auf vielen Seiten steht. Zusatzangaben der Datei (Aufnahmeort, Gerät, Name, Farbprofil) werden nicht übernommen. Ihre Originaldatei bleibt unverändert.
- Bilder lassen sich nicht aus dem Explorer auf die Seite ziehen und nicht aus anderen Programmen über die Zwischenablage einfügen. Speichern Sie das Bild als Datei.
- Ein Rahmen mit Kreuz heißt: Die Bilddaten fehlen oder sind nicht lesbar. Ersetzen Sie das Bild.

Wird eine Datei abgelehnt, nennt das Programm den Grund:

| Meldung | Was tun |
| --- | --- |
| Dieses Bildformat wird nicht unterstützt. | Als PNG oder JPEG speichern. SVG, TIFF und WebP gehen nicht. |
| Bilder in CMYK werden nicht unterstützt. | In einem Bildprogramm als RGB speichern. |
| Die Bilddatei ist zu groß. | Datei verkleinern. Höchstens 20 MB, bereinigt höchstens 10 MB. |
| Das Bild hat zu viele Bildpunkte. | Höchstens 25 Megapixel und 10 000 Punkte je Kante. |
| Die Bilddatei ist beschädigt. | Neu speichern oder eine andere Datei nehmen. |
| Die Grenze für Bilder in einem Projekt ist erreicht. | Höchstens 500 Bilder und zusammen 100 MB. |

## Layer

Rechts unten listen die `Layer` Grafik, Symbole, Leitungen, Querverweise und weitere. Je Layer schalten Sie Sichtbarkeit und Sperre und wählen die Farbe. Mit `Neuer Layer` legen Sie eigene an. Auf einen gesperrten Layer lässt sich nicht zeichnen.

## Suchen und Ersetzen

`Extras › Suchen und Ersetzen …` (`Strg+Umschalt+F`) durchsucht das ganze Projekt: Kennzeichen, Funktionstexte, Eigenschaften, Seitentitel, freie Texte, Leitungsnummern, Klemmen, Adern, Artikel und Projekteigenschaften. Wählen Sie Treffer aus und ersetzen Sie die Auswahl oder alle ersetzbaren.
