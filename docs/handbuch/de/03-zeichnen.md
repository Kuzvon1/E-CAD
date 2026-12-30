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

`Einfügen › Bild …` ist in dieser Fassung noch ausgegraut.

## Layer

Rechts unten listen die `Layer` Grafik, Symbole, Leitungen, Querverweise und weitere. Je Layer schalten Sie Sichtbarkeit und Sperre und wählen die Farbe. Mit `Neuer Layer` legen Sie eigene an. Auf einen gesperrten Layer lässt sich nicht zeichnen.

## Suchen und Ersetzen

`Extras › Suchen und Ersetzen …` (`Strg+Umschalt+F`) durchsucht das ganze Projekt: Kennzeichen, Funktionstexte, Eigenschaften, Seitentitel, freie Texte, Leitungsnummern, Klemmen, Adern, Artikel und Projekteigenschaften. Wählen Sie Treffer aus und ersetzen Sie die Auswahl oder alle ersetzbaren.
