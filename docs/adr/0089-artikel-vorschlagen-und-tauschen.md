# ADR 0089 – Artikel vorschlagen und tauschen

Status: angenommen (M14-Planung, 2026-12-30)

## Kontext
Oft steht die Zeichnung vor dem Artikel. Das Programm soll passende Artikel aus dem Stamm nennen und beim Wechsel zeigen, was mit den gezeichneten Kontakten geschieht. Der Stamm liegt in Main und kann 100 000 Artikel haben.

## Entscheidung
**Vorschlag**
- Bedarf = gezeichnete Pole, die die bleibenden Artikel nicht abdecken (`GetRequiredPoles`). Ohne Artikel ist das alles Gezeichnete; am Schütz mit einem Kontakt zu viel genau dieser eine, dann erscheinen Hilfskontaktblöcke.
- Abgedeckt wird nach Art, nicht nach Namen: zuerst Wechsler aus Wechslern, dann gleiche Funktionsart, gleichwertige, zuletzt Schließer und Öffner aus übrigen Wechslern. Bei einzelnen Kontakten findet dieses Vorgehen jede mögliche Deckung, weil jeder Kontakt nur seine eigene Klasse und einen gemeinsamen Rest nutzen kann. Mehrpolige Hauptkontakte: größte zuerst, jeweils in die kleinste ausreichende Funktion. Ausgefallene Mischungen mehrpoliger Kontakte können dabei durchfallen; solche Artikel fehlen dann im Vorschlag, zuordnen lassen sie sich trotzdem.
- Rangfolge: wenigste überzählige Kontakte, wenigste überzählige andere Funktionen, wenigste Umbenennungen, Hersteller, Bestellnummer. Zubehör des Artikels zählt wie in ADR 0086.
- Artikel ohne Angabe erscheinen nie. Nichts wird ohne Klick zugeordnet.
- Der Dialog nennt fest über der Liste: Verglichen werden nur Kontakte und Anschlüsse. Strom, Spannung, Leistung und Kurzschlussfestigkeit prüft das Programm nicht.
- Gerechnet wird in Main: Zählspalten im Stamm (ADR 0090) grenzen ein, core `SuggestArticles` entscheidet. Mehr als 20 000 Treffer der Vorauswahl → Hinweis, die Suche einzugrenzen.

**Tausch**
- `PlanArticleSwap` rechnet auf dem Zustand nach dem Wechsel, je gezeichneten Pol: Name vorhanden und Art passt → bleibt; sonst nächster freier passender Pol → umbenennen; sonst nicht abgedeckt, Name bleibt.
- Zuerst werden alle bleibenden Namen vergeben, dann die übrigen in Zeichenreihenfolge. Sonst nähme ein früher gezeichneter Kontakt einem späteren seinen Namen.
- Jede Umbenennung lässt sich in der Vorschau abwählen, auch bei Namen von Hand.
- Menge, Zweck, Variante und Reihenfolge der Zuordnung bleiben. Alles ist ein ChangeSet und ein Undo-Schritt.
- Hat der neue Artikel keine Angabe, wird nichts umbenannt und der Dialog sagt das.
- Derselbe Dialog dient dem ersten Zuordnen; der gewöhnliche Weg „Artikel zuordnen“ ändert weiter keine Namen.

## Folgen
- Vorschau und Befehl benutzen einen Plan und können nicht auseinanderlaufen.
- Tausch über mehrere Geräte zugleich ist nicht Teil von M14.

## Nachtrag aus der Umsetzung (2026-12-30)
- Eine vorhandene Projektkopie bleibt beim Tausch; nur fehlende `functions` werden ergänzt. Das wirkt auch auf andere Geräte mit diesem Artikel, ändert dort aber keine Namen.
- Ein Tausch in einer nicht aktiven Variante benennt nichts um. Ein zusätzlicher Artikel landet in der aktiven Variante, wenn das Gerät dort eigene Zuordnungen hat.
- Ist der Vorrat unvollständig, sind Umbenennungen im Dialog zunächst abgewählt: Der Artikel ohne Angabe könnte die Kontakte haben.

## Nachtrag aus dem Review (2026-12-30)
- Steht ein Name am richtigen Pol, aber am falschen Anschluss (ADR 0086), schlägt der Tausch die richtige Lage am selben Pol vor.
- **Unsichere Zuordnungen** (`ArticleSwapRow.uncertain`) sind nicht vorausgewählt; der Dialog sagt, warum.
- **Weitere Darstellungen derselben Funktion ohne Kontakt** (Spule auf einer duplizierten Seite) bekommen dieselbe Umbenennung wie die erste. Vorher blieb die zweite „nicht abgedeckt“ stehen. Dieselbe Festlegung wie beim Bedarf: Gleiche Art und gleiche Namen sind eine Funktion.
- **Namen nicht abgedeckter Kontakte** bleiben auf dem Blatt und werden bei der Vergabe gemieden, solange ein anderer Pol derselben Stufe frei ist. Geht es nicht anders, nennt der Dialog die doppelten Namen.
- **Vorauswahl im Stamm:** Artikel mit Zubehör, aber ohne Angabe zu Funktionen fallen schon in der Abfrage weg. Sie erscheinen nie im Vorschlag und verbrauchten nur die Obergrenze von 20 000. Die leere Liste mit Zubehör bleibt dabei.

## Nachtrag aus dem zweiten Gang (2026-12-30)
- **Eigene Funktion vor Wiederholung** (ersetzt den Punkt „Weitere Darstellungen“ oben): Gleiche Teile ohne Kontakt bekommen beim Tausch zuerst je eine eigene freie Funktion (Sicherungsgruppe, Signalsäule). Vorher kommen alle Teile an die Reihe, die keine Wiederholung sind. Erst wenn nichts Passendes mehr frei ist, gilt eine Darstellung als Wiederholung und heißt wie die erste, die richtig herum steht.
- **Größere zuerst:** Mehrpolige Hauptkontakte und Schaltzeichen mit mehr Anschlüssen suchen vor den kleineren, mehrpolige Hauptkontakte in der kleinsten ausreichenden Funktion, wie beim Vorschlag. Die Belegung (ADR 0086) rechnet ebenso, sonst meldete die Prüfung etwas anderes, als die Vorschau zeigt.
- **Grenze:** Ein Teil, dessen Name am neuen Artikel vorkommt, behält ihn auch dann, wenn er nur einen Teil einer größeren Funktion belegt und diese einem anderen Schaltzeichen fehlt. Der Dialog nennt dieses als nicht abgedeckt.
- **Unsichere Zuordnungen** nennen jetzt auch „Gerät einfügen“, die Statuszeile beim Setzen und die Importvorschau.
