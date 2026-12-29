---
menu: view.autoConnect, edit.rerouteWires, insert.continuation, tools.managePotentials, tools.exportNetlist, tools.numberWires, view.wireColors, view.highlightNet
features:
  - Leitungen ziehen, Knoten, Abzweige, Auto-Routing
  - Potenzialverfolgung, Netzliste
  - Sprungmarken und Potenzialverbinder
  - Leitungsnummerierung, Querschnitt, Farbe
---
# Leitungen und Potenziale

## Leitungen ziehen

`Einfügen › Leitung` (Taste `L`): Anschluss oder Punkt klicken, Zwischenpunkte setzen, auf Anschluss oder Leitung beenden. Doppelklick oder Rechtsklick erzeugt ein freies Ende. `Umschalt` und Ziehen zeichnet mehrere Leitungen auf einmal. `Esc` beendet.

Eine Leitung, die auf einer anderen endet, erzeugt einen Knoten. Kreuzende Leitungen sind nicht verbunden. Verschieben Sie ein Symbol, folgen die Leitungen. `Bearbeiten › Neu routen` legt gewählte Leitungen neu.

`Ansicht › Automatisch verbinden` schaltet ein und aus, ob beim Platzieren eines Symbols fluchtende Anschlüsse von selbst verbunden werden. Ab Werk ist das ausgeschaltet. Die Einstellung gehört zum Programm, nicht zum Projekt.

## Potenziale

`Einfügen › Potenzialverbinder …` setzt ein Potenzial: Vorlagen L1, L2, L3, N, PE, 24V, 0V oder ein `Eigenes Potenzial …`. Verbinder gleichen Namens gehören zum selben Netz, auch über Seiten. `Leertaste` dreht vor dem Setzen. `Extras › Potenziale verwalten …` ändert Name, Art, Spannung, Aderfarbe und Querschnitt.

## Unterbrechungsstellen

`Einfügen › Unterbrechungsstelle …`: Bezeichnung eingeben und setzen. Alle Stellen gleicher Bezeichnung sind verbunden; das Programm zeigt an jeder, wo die Gegenstellen liegen.

## Netz ansehen

`Ansicht › Netz hervorheben` oder das Werkzeug `Netz`: Klick auf Leitung, Knoten, Verbinder oder Anschluss hebt alles hervor, was elektrisch zusammenhängt. `Ansicht › Leitungen in Aderfarbe` färbt die Leitungen nach Aderfarbe.

![Ein hervorgehobenes Netz](../bilder/leitungen-netz.png)

## Nummern, Querschnitt, Farbe

Querschnitt und Aderfarbe stellen Sie rechts an der Leitung ein. Standardwerte stehen in den Projekteigenschaften unter Leitungen.

`Extras › Leitungen nummerieren …`: Bereich (Projekt, Seite, Auswahl) wählen, entscheiden, ob vorhandene Nummern ersetzt werden, die Vorschau prüfen und `Nummerieren`. Je nach Einstellung bekommt jedes Netz oder jede Leitung eine Nummer.

## Netzliste

`Extras › Netzliste exportieren …` schreibt die Verbindungen als Datei.

Typische Fehler: offene Leitungsenden. Die Statuszeile zeigt „Offene Enden“; ein Klick darauf listet sie auf.
