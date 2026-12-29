# ADR 0082 – Symbol in eine Leitung setzen und wieder entfernen

Status: angenommen (M13-Planung, 2026-12-29)

## Kontext
`splitWire` in `commands/wires.ts` ist dateiintern, legt am Teilungspunkt einen Knoten an und kopiert Nummer und Kabelader auf beide Teile. Das ist richtig für einen Abzweig (ein Netz), falsch für ein Schaltglied dazwischen (zwei Netze).

## Entscheidung
**Ein Plan für Vorschau und Befehl.** `planPlacementWiring` ist rein und bekommt gedachte oder angelegte Teile. `wirePlacedObjects` führt ihn aus, `sequenceCommands` macht daraus mit dem Platzieren einen Undo-Schritt. `placeSymbol` bleibt unverändert, SPS- und Klemmenwerkzeug nutzen denselben zweiten Schritt.

**Wann ein Pol eingesetzt wird.** Beide gegenüberliegenden Anschlüsse sind frei und liegen auf demselben geraden Segment genau einer sichtbaren, nicht gesperrten Leitung. Ein Knick am Anschluss ist erlaubt.

| Leitungsende genau am Anschluss | Verhalten |
|---|---|
| freies Ende | Anschluss tritt an seine Stelle |
| Knoten | Anschluss übernimmt alle Leitungen des Knotens, der Knoten entfällt |
| Anschluss eines anderen Symbols, Verbinder | Pol bleibt offen (eine Leitung der Länge 0 gibt es nicht) |

Liegt ein Knoten zwischen den Anschlüssen, sind es zwei Leitungen: Der Pol bleibt offen. Pole ohne Leitung bleiben offen, die übrigen werden eingesetzt.

**Attribute der Teile**

| Angabe | erster Teil (behält die ID) | weitere Teile |
|---|---|---|
| Querschnitt, Farbe, Strich, Layer, Führung | gleich | gleich |
| Beschriftung | Lage und Sichtbarkeit bleiben | nur Sichtbarkeit |
| Kabelader | nur **ein** Teil: der, den die Kabellinie dieses Kabels auf der Seite kreuzt; ist das nicht genau einer, der erste | keine |
| Nummer | siehe unten | siehe unten |

Die Ader geht auch bei Klemmen nur an einen Teil: Dort endet sie, und `cable.coreUsedTwice` zählt je Verbindung.

**Leistenzuordnung.** Hängt das gesetzte Symbol schon an einem Netz (weitere Darstellung einer Klemme), gilt die Potenzialregel aus ADR 0083 auch beim Einsetzen; der Befehl rechnet dann selbst statt mit dem Zugriff der Vorschau.

**Gesperrte Layer.** Eine Leitung auf gesperrtem Layer behält Nummer und Ader; ihre Seite hat Vorrang.

**Nummer.** Bei `perWire` behält sie nur der erste Teil. Bei `perNet` zählt das Netz nach dem Auftrennen: Sind die Teile noch ein Netz (Klemme, Ringverbindung, gleiches Potenzial), behalten alle die Nummer. Sonst behält sie ein Netz: das mit dem gleichnamigen Potenzial, sonst das mit den meisten Leitungen dieser Nummer, sonst das des ersten Teils. Maßgeblich sind alle Nummern im früheren Netz, auch wenn die aufgetrennte Leitung selbst keine trägt. In den anderen entstandenen Netzen verlieren **alle** Leitungen diese Nummer, auch handvergebene und auf anderen Seiten; sonst bliebe die Doppelung bestehen. Mit „Nummerieren beim Zeichnen“ bekommen sie im selben Schritt neue. Die Statuszeile nennt verlorene Nummern und Adern.

**Verschieben und Einfügen.** Am Ende des Ziehens mit der Maus werden Symbole eingesetzt, die an keinem Anschluss eine Leitung haben; ebenso beim Einfügen aus Zwischenablage und Makro. Nicht bei Pfeiltasten (sonst hinge das Symbol beim Vorbeischieben fest) und nicht beim Duplizieren mit festem Versatz. `Strg` beim Klicken oder Loslassen verhindert es. Bringt das Eingefügte selbst Leitungen, Knoten, Verbinder oder Leistendaten mit, kennt der Zugriff der Vorschau deren Netze nicht; der Befehl rechnet dann selbst über den ganzen Stand (Review M13, W5).

**Löschen und Leitung schließen.** Je Paar eine Leitung auf beiden Seiten, oder mehrere auf einer und eine auf der anderen (dann entsteht am Anschluss ein Knoten). Paare ohne Leitung stören nicht. Alles andere lehnt der Befehl ab und nennt den Grund (`CloseWiresReasons`), insbesondere wenn die Seiten ohne das Symbol verschiedene Potenziale haben: Löschen einer Spule soll 24 V und 0 V nicht verbinden.

| Abweichung zwischen den Teilen | Ergebnis |
|---|---|
| Wert nur auf einer Seite | dieser Wert |
| Querschnitt oder Farbe verschieden | der der ersten Leitung (oben bzw. links), Hinweis in der Statuszeile |
| Nummer verschieden | von Hand vor automatisch, sonst die erste; übrige Leitungen bleiben, `wireNumber.inconsistent` meldet es; Hinweis `numberCleared` |
| Ader nur auf einer Seite | bleibt |
| verschiedene Adern | abgelehnt |
| Führung | von Hand, sobald eine von Hand ist |

## Folgen
- Einsetzen und anschließendes Schließen ergibt wieder dieselbe Leitung; geleerte Nummern an anderen Leitungen kommen nur mit `Rückgängig` zurück.
- Nach dem Auftrennen rechnet der Befehl nur die berührten Netze neu (`connectivity/region.ts`: dieselben Zusammenschlüsse, ohne Namen und Sortierung); die Netze davor kommen aus dem Modell des Lesezugriffs. Adern sucht er über die Indizes. Ein Zufallstest vergleicht das mit der vollen Rechnung. Klick im Kern bei 76 500 Objekten rund 90 ms, umfasst das Netz fast das ganze Projekt rund 190 ms.
