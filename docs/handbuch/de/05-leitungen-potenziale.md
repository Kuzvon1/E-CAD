---
menu: view.autoConnect, edit.rerouteWires, insert.continuation, tools.managePotentials, tools.exportNetlist, tools.numberWires, view.wireColors, view.highlightNet
features:
  - Leitungen ziehen, Knoten, Abzweige, Auto-Routing
  - Potenzialverfolgung, Netzliste
  - Sprungmarken und Potenzialverbinder
  - Leitungsnummerierung, Querschnitt, Farbe
  - Symbol in eine Leitung setzen, Löschen und Leitung schließen
  - Fluchtende Anschlüsse automatisch verbinden
---

# Leitungen und Potenziale

## Leitungen ziehen

`Einfügen › Leitung` (Taste `L`): Anschluss oder Punkt klicken, Zwischenpunkte setzen, auf Anschluss oder Leitung beenden. Doppelklick oder Rechtsklick erzeugt ein freies Ende. `Umschalt` und Ziehen zeichnet mehrere Leitungen auf einmal. `Esc` beendet.

Eine Leitung, die auf einer anderen endet, erzeugt einen Knoten. Kreuzende Leitungen sind nicht verbunden. Verschieben Sie ein Symbol, folgen die Leitungen. `Bearbeiten › Neu routen` legt gewählte Leitungen neu.

## Symbol in eine Leitung setzen

Setzen Sie ein Symbol so auf eine Leitung, dass zwei gegenüberliegende Anschlüsse darauf liegen. Das Programm trennt die Leitung auf und schließt das Symbol dazwischen an. Das geht immer, auch wenn `Automatisch verbinden` ausgeschaltet ist. Ein `Rückgängig` nimmt Symbol und Auftrennen zusammen zurück.

- Beide Anschlüsse müssen auf demselben geraden Stück einer Leitung liegen. Ein Knick oder ein Knoten genau am Anschluss stört nicht.
- Bei mehrpoligen Symbolen wird jeder Pol für sich eingesetzt, etwa in L1, L2 und L3. Pole ohne Leitung bleiben offen.
- Es geht beim Platzieren, auch mit SPS- und Klemmensymbolen, beim Einfügen aus der Zwischenablage oder aus einem Makro und beim Ziehen mit der Maus. Beim Ziehen nur, wenn an keinem Anschluss des Symbols schon eine Leitung hängt.

Nicht eingesetzt wird in diesen Fällen:

- Verschieben mit den Pfeiltasten und `Duplizieren`.
- Wechsler und Umschalter.
- Die Leitung liegt auf einem gesperrten oder unsichtbaren Layer.
- Zwischen den beiden Anschlüssen sitzt ein Knoten.
- Am Anschluss liegen zwei Leitungen ohne Knoten, etwa eine kreuzende.
- Am Anschluss sitzt schon ein anderes Symbol oder ein Verbinder.
- Durch das Einsetzen kämen zwei Potenziale zusammen, etwa weil das Symbol zwei Pole in sich verbindet oder als weitere Darstellung einer Klemme schon an einem anderen Potenzial liegt. Dann bleibt der Pol offen.

**Was die Teile behalten:** Querschnitt, Farbe, Linienart, Layer und Führung gelten für alle Teile. Eine verschobene Beschriftung behält nur der erste Teil. Eine Kabelader bleibt nur an einem Teil: an dem, den die Kabellinie kreuzt, sonst am ersten.

**Leitungsnummern können verschwinden.** Eine Nummer soll nach dem Auftrennen nicht zweimal vorkommen.

- Bei der Nummerierung `Je Leitung` behält nur der erste Teil die Nummer.
- Bei `Je Netz` behalten alle Teile die Nummer, wenn sie weiter ein Netz bilden. Zerfällt das Netz, behält nur eine Seite die Nummer. Vorrang hat die Seite, deren Potenzial so heißt wie die Nummer, dann die mit den meisten Leitungen dieser Nummer.
- Auf den anderen Seiten des Netzes wird die Nummer überall gelöscht. Das gilt auch für von Hand vergebene Nummern und für Leitungen auf anderen Blättern.
- Das gilt auch, wenn das getrennte Stück selbst keine Nummer trägt, der Rest des Netzes aber schon.
- Leitungen auf einem gesperrten Layer behalten ihre Nummer. Ihre Seite hat beim Auftrennen Vorrang. Liegen auf beiden Seiten gesperrte Leitungen mit der Nummer, kommt sie danach zweimal vor; `Projekt prüfen` meldet das.
- Ist `Beim Zeichnen nummerieren` eingeschaltet, bekommen diese Leitungen im selben Schritt neue Nummern.

Die Statuszeile nennt, wie viele Leitungen ihre Nummer oder Kabelader verloren haben. Prüfen Sie das sofort. Nur `Rückgängig` holt die alten Nummern zurück.

## Automatisch verbinden

Mit dem Schalter `Automatisch verbinden` in der Werkzeugleiste oder mit `Ansicht › Automatisch verbinden` legen Sie fest, ob beim Platzieren von selbst Leitungen entstehen. **Ab Werk ist er ausgeschaltet.** Die Einstellung gehört zum Programm, nicht zum Projekt, und bleibt nach dem Beenden erhalten.

Ist er eingeschaltet, verbindet das Programm einen Anschluss des neuen Teils mit dem nächsten Anschluss, der genau in der Flucht liegt und ihm entgegen zeigt. Das gilt für Symbole, Potenzialverbinder, Unterbrechungsstellen, SPS- und Klemmensymbole. Ein Abstand nach oben ist nicht festgelegt. Hängt das Teil an der Maus, zeigt die Vorschau die Leitungen schon vor dem Klick. Beim Ziehen aus der Bibliothek gibt es keine Vorschau. Ein `Rückgängig` nimmt Symbol und Leitungen zusammen zurück.

**Verschiedene Potenziale werden nie von selbst verbunden.** Eine Leitung entsteht nur, wenn dadurch bei keiner Schaltstellung ein neuer Weg zwischen zwei Potenzialen entsteht. Alle Schaltglieder und Sicherungen zählen dabei als schließbar, gleich in welcher Richtung. Eine Spule oder ein anderer Verbraucher gibt kein Potenzial weiter.

- Hinter einer Sicherung an 24V liegt weiter 24V. Ein Anschluss über einem Kontakt, unter dem 0V liegt, zählt als 0V.
- Ein neuer, noch unverbundener Teil der Schaltung wird angeschlossen, auch wenn im Projekt eine Wende- oder Stern-Dreieck-Schaltung L1 und L3 über ihre Schütze zusammenbringt. Ein zweiter Motorabgang entsteht daneben vollständig.
- Nicht verbunden werden zwei Stellen, an denen schon Potenziale erreichbar sind und von denen die Leitung eine neue Brücke bilden würde, etwa am Schütz einer Wendeschaltung vorbei vom Netz L1 zur Motorseite. Solche Leitungen zeichnen Sie von Hand.
- Passen zwei Verbindungen desselben Klicks nicht zusammen, entsteht die obere oder linke zuerst, die andere unterbleibt.

Keine Leitung entsteht:

- wenn zwischen den Anschlüssen ein Symbol, ein Anschluss, ein Verbinder, ein Knoten oder eine Leitung liegt, auch eine nur kreuzende. Das gilt auch für Teile auf unsichtbaren Layern. Grafik, Texte, Maße und Kabellinien stören nicht.
- über Eck oder schräg.
- zu einem freien Leitungsende oder zu einem Anschluss, an dem schon eine Leitung hängt.
- beim Verschieben, beim Einfügen und bei Makros.
- im Fluidplan, im Verfahrensplan und im `Übersichtsplan (einpolig)`.
- wenn der Layer für Leitungen gesperrt oder unsichtbar ist.

Gekreuzte Leiter, etwa im Drehstromabgang, und Verbindungen über eine Querleitung hinweg zeichnen Sie von Hand.

## Mit Strg ohne Leitungen setzen

Halten Sie beim Klicken `Strg` gedrückt, bleibt die Leitung heil, und es entsteht keine neue Verbindung. Das gilt für diesen einen Vorgang. Beim Ziehen mit der Maus halten Sie `Strg` beim Loslassen. Setzen Sie mit der Tastatur, nehmen Sie `Strg+Eingabe`.

## Löschen und Leitung schließen

`Bearbeiten › Löschen und Leitung schließen`, auch im Kontextmenü, entfernt die gewählten Symbole und verbindet die Leitungen gegenüberliegender Anschlüsse wieder. Das normale `Löschen` lässt dagegen offene Enden zurück.

Für jedes Anschlusspaar braucht es eine Leitung auf jeder Seite. Es dürfen auch mehrere Leitungen auf einer Seite und eine auf der anderen sein, dann entsteht dort ein Knoten. Mindestens ein Paar muss auf beiden Seiten eine Leitung haben. Hat ein anderes Paar nur auf einer Seite eine, endet diese danach frei.

Der Eintrag ist wählbar, sobald nur Symbole gewählt sind und mindestens eines davon an zwei Anschlüssen Leitungen hat. Sonst ist er ausgegraut. Lässt sich die Leitung trotzdem nicht schließen, bleibt alles, wie es ist, und eine Meldung nennt den Grund.

| Die Leitung wird nicht geschlossen, wenn                                 | Meldung                                                                                                               |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| etwas anderes als Symbole gewählt ist                                    | „Löschen und Leitung schließen“ geht nur mit Symbolen.                                                                |
| kein Anschlusspaar beidseitig eine Leitung hat                           | Es gibt keine Leitungen, die sich schließen lassen: Kein Anschlusspaar hat auf beiden Seiten eine Leitung.            |
| an einem Anschluss ohne Gegenüber eine Leitung hängt, etwa bei Wechslern | An einem weiteren Anschluss hängt eine Leitung, die sich nicht schließen lässt.                                       |
| auf beiden Seiten mehrere Leitungen hängen oder der Knoten zu voll würde | Die Leitungen lassen sich nicht eindeutig schließen: Auf beiden Seiten hängen mehrere, oder der Knoten würde zu voll. |
| beide Seiten dieselbe Leitung sind oder am selben Punkt enden            | Beide Seiten gehören zur selben Leitung oder enden am selben Punkt.                                                   |
| die Seiten verschiedene Potenziale haben                                 | Die Seiten haben verschiedene Potenziale. Schließen würde sie kurzschließen.                                          |
| die Teile verschiedene Kabeladern tragen                                 | Die Leitungsteile tragen verschiedene Kabeladern.                                                                     |
| Symbol oder Leitung gesperrt ist                                         | Das Symbol oder eine Leitung liegt auf einem gesperrten Layer.                                                        |

So soll zum Beispiel beim Löschen einer Spule nicht 24V mit 0V verbunden werden. Bei Verbrauchern gilt dieselbe Regel wie beim automatischen Verbinden. Schaltglieder, Sicherungen und Klemmen werden durch das Schließen nur dauerhaft geschlossen; hier lehnt das Programm nur ab, wenn zwei Potenziale direkt in ein Netz kämen. Eine Sicherung vor einer Wendeschaltung lässt sich also löschen und schließen.

Steht ein Wert nur auf einer Seite, gilt er für die ganze Leitung. Sind Querschnitt oder Farbe verschieden, gelten die der oberen oder linken Leitung, und die Statuszeile sagt es. Bei verschiedenen Nummern hat die von Hand vergebene Vorrang, sonst gilt die obere oder linke; die Statuszeile nennt die verlorene Nummer. Bleiben dadurch im Netz verschiedene Nummern, meldet `Projekt prüfen` das. Beim Einsetzen gelöschte Nummern kommen durch das Schließen nicht zurück.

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
