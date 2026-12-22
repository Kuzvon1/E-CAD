# ADR 0049 – Verdrahtungsliste, geschätzte Längen, Kanalfüllgrad

Status: angenommen (M8-Planung, 2026-12-22; Potenzialkette vom Anwender zu bestätigen)

## Kontext
Grundlage sind die abgeleiteten Verbindungen (ADR 0030). Dort endet eine Verbindung am Potenzialverbinder („-K1:A2 → 0V“). Für die Montage reicht das nicht: Der Monteur braucht den zweiten Anschluss. ADR 0030 hat die Montagefolge ausdrücklich M8 überlassen.

## Entscheidung
**Zeilen.** Je Schrank alle Verbindungen mit mindestens einem Anschluss an einem Betriebsmittel, das darin platziert ist oder dorthin gehört. Ausgenommen sind Kabeladern (Kabelplan) und Brücken (Klemmenplan). Liegt das andere Ende außerhalb, steht es mit Bemerkung und ohne Länge in der Liste. Offene Enden erscheinen als Warnzeile.

**Potenziale.** Anschlüsse desselben Schranks am selben Potenzial werden zu einer Kette in Montagereihenfolge verbunden, je Anschluss höchstens zwei Leitungen. Anschlüsse, die im Schrank schon über Leitungen oder Brücken zusammenhängen, zählen dabei als eine Gruppe, vertreten durch ihren ersten Anschluss. Querschnitt, Farbe und Nummer kommen von der Leitung am Ziel, sonst vom Anfang. Jede solche Zeile trägt die Bemerkung „Reihenfolge vorgeschlagen“. Hat ein Potenzial nur einen Anschluss im Schrank, bleibt die Zeile „nach L1“. Mit `potentialWiring = asDrawn` bleibt die Liste wie gezeichnet. Netze, Netzliste und Verbindungsliste ändern sich nicht.

**Montagereihenfolge.** Fläche, oben → unten, links → rechts, dann Anschlusstext. `from` ist immer der frühere Anschluss.

**Weg.** Kürzester Weg durch die Kanäle einer Fläche (`DuctNetwork`). Bauteile auf waagerechten Schienen werden nur nach oben oder unten verlassen, Klemmen an ihrer eigenen Stelle in der Leiste. Gibt es keinen Weg, zählt die direkte Strecke |Δx| + |Δy|.

**Länge.** (Weg + 2 × Zuschlag je Ende + Zuschlag je Flächenwechsel) × (1 + Reserve), aufgerundet auf 10 mm. Sie heißt überall „geschätzt“. Die wirkliche Lage der Anschlüsse am Gerät ist nicht bekannt.

**Füllgrad.** Kreisfläche der Leitungsaußendurchmesser an der vollsten Stelle des Kanals, geteilt durch Kanalbreite × Kanaltiefe. Der Außendurchmesser kommt aus einer Tabelle Querschnitt → Durchmesser in den Projekteinstellungen (Startwerte: gerundete Annahmen für PVC-Einzeladern). Leitungen ohne Querschnitt fehlen in der Summe und werden gezählt ausgewiesen. Der Grenzwert ist je Kanal oder im Projekt einstellbar, Standard 40 %. Das ist eine übliche Faustzahl für Luft und Reserve, kein Normwert.

## Folgen
- Nichts wird gespeichert; Verschieben eines Bauteils ändert Längen und Füllgrad sofort.
- **Kabel im Kanal zählen nicht mit**, weil ihre Einführung in den Schrank nicht erfasst ist. Kanäle mit Feldkabeln sind also voller als berechnet; die Oberfläche und der Bericht sagen das. Eine Zuordnung Kabel → Kanal ist additiv möglich (`CableType.outerDiameter` gibt es schon).
- Feldgeräte ohne gezeichnetes Kabel, die direkt an einem Potenzialverbinder hängen, erscheinen nicht, weil kein Anschluss im Schrank liegt.
- Eine von Hand festgelegte Verdrahtungsfolge fehlt und wäre additiv.

## Nachtrag 2026-12-22 (M8 T5)
Lesarten, die bei der Umsetzung festgelegt wurden:
- Eine verbundene Gruppe wird in der Potenzialkette durch ihren ersten Anschluss **am Potenzialverbinder** vertreten, nicht durch einen nur mitverdrahteten Anschluss.
- Bilden alle Anschlüsse eines Potenzials im Schrank eine einzige Gruppe, gibt es genau eine Zeile „nach …“.
- „Gleiche Klemme“ heißt gleicher Eintrag, gleiche Ebene und gleiche Seite. Die beiden Seiten einer Sicherungsklemme bleiben getrennt.
- Kabeladern sind keine Zeile, zählen aber für die Gruppenbildung.
- `lengthStatus = notPlaced` gilt bei jeder Zeilenart, sobald ein Ende im Schrank nicht platziert ist.
- Wegsuche: Sind zwei Wege gleich lang und führen durch dieselbe Folge von Kanälen, gewinnt der, der die Kanäle an den kleineren Positionen wechselt. Vorher entschied hier der Zufall der Suchreihenfolge; Länge und Kanäle sind davon nicht betroffen, die Lage im Kanal (Füllgrad) schon.
