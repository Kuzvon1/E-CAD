# ADR 0086 – Vorrat eines Geräts und seine Belegung

Status: angenommen (M14-Planung, 2026-12-30; „mehrere Artikel zählen zusammen“ und „nur melden“ dem Anwender vorgelegt)

## Kontext
Ein Gerät kann mehrere Artikel tragen (Schütz und Hilfskontaktblock), mit Menge, Zubehör und Projektvariante (ADR 0035). Gezeichnete Kontakte sind Darstellungen mit Anschlussnamen. Die Vorgabe verlangt, dass die Belegung berechnet und nicht gespeichert wird.

## Entscheidung
Contract `deviceFunctions.ts`, Umsetzung `core/src/deviceFunctions/`.

**Vorrat** (`ResolveDeviceStock`) = Pole aller wirksamen Artikel des Betriebsmittels:
- Zuordnungen nach der Variantenregel aus ADR 0035. Es zählt die aktive Variante; ein Wechsel ändert keine Namen, die Regeln melden dann Abweichungen.
- **Menge:** ganze Stücke, höchstens 50 je Zuordnung. Bruchteile und Meterware tragen nichts bei. Zwei gleiche Blöcke ergeben doppelte Namen; das wird gemeldet, nicht umbenannt.
- **Zubehör zählt mit**, eine Ebene, mit seiner Menge. Grund: Die Stückliste zählt es schon zum Gerät. Was bestellt und angebaut wird, hat auch seine Kontakte. Zubehör ohne Funktionen stört nicht.
- Leisten, Kabel und SPS-Baugruppen haben keinen Vorrat; ihre Namen kommen aus dem Modell.
- **Vollständig** ist der Vorrat nur, wenn jeder direkt zugeordnete Artikel eine Angabe hat (auch die leere) und alles genannte Zubehör im Projekt vorhanden ist (Nachtrag aus T6). Trägt nur der Block Funktionen und das Schütz keine, wären sonst alle Hauptkontakte „zu viel“.

**Belegung** (`ComputeDeviceOccupancy`): Ein Pol ist belegt, wenn seine Namen am Gerät gezeichnet sind. Das kann der Anwender am Blatt nachsehen. Schritte:
1. Gezeichnete Pole der elektrischen Seiten ordnen: Seitenbaum, x, y, ID, Pol.
2. Jedem Pol einen Pol des Vorrats mit denselben Namen geben, ohne Rücksicht auf die Reihenfolge der Namen. Bei gleichen Namen gilt: passende Art zuerst, dann Reihenfolge des Vorrats. Passt die Art nicht, ist er trotzdem belegt und wird als „Kontaktart passt nicht“ gemeldet.
3. Ein einzeln gezeichneter Schließer oder Öffner darf einen Wechsler halb belegen (11/14 oder 11/12). Die zweite Hälfte belegt nur, wer ihren Namen trägt.
4. Übrige Pole: Name schon gezeichnet → `repeated` (meldet die vorhandene Regel). Sonst der Reihe nach gegen die noch freien passenden Pole rechnen: einer frei → „Name gibt es am Artikel nicht“, keiner frei → „mehr gezeichnet als vorhanden“. So gibt es je Kontakt höchstens eine Meldung.

**Passend** heißt gleiche Kontaktart, gleicher Stromkreis und gleiche Klasse (`ContactClasses`), dazu ersatzweise ein halber Wechsler: gewöhnliche Kontakte aus gewöhnlichen Wechslern, anzug- und abfallverzögerte aus Wechslern der Klasse `timed`. Ohne Kontaktart zählt die Funktionsart; allgemeine, Schütz- und Relaisspule gelten als gleich.

## Geprüfte Alternativen
- **Belegung am Symbol speichern:** eindeutig, aber jede Änderung an Artikel, Menge oder Variante machte sie falsch. Verworfen.
- **Zuordnung mit den meisten Treffern suchen:** kann einen Kontakt umdeuten, weil ein anderer dazukommt. Nicht erklärbar. Verworfen.

## Folgen
- Gleicher Zustand ergibt gleiches Ergebnis; Reihenfolge der Bearbeitung spielt keine Rolle.
- Bei doppelten Namen ist nicht unterscheidbar, welches Stück belegt ist. Die Zahl stimmt.
- Wechsler mit Anzug- und Abfallverzögerung sind nicht unterscheidbar, weil die Bibliothek beiden dieselbe Funktionsart gibt (Klasse `timed`).
- Fehlendes Zubehör im Projekt trägt keine Kontakte bei und macht den Vorrat unvollständig; die Lücke meldet `article.accessoryMissing`.

## Nachtrag aus der Umsetzung (2026-12-30)
- Ein abgeschnittener Vorrat (über 50 Stück oder 1 000 Pole) gilt wie ein unvollständiger, damit keine falsche Meldung „mehr als vorhanden“ entsteht.
- Eine zweite Darstellung derselben Spule oder Leuchte (gleiche Art, gleiche Namen) fordert keine zweite Funktion. Kontakte zählen immer einzeln.
- Ein Öffner mit den Namen der Schließerhälfte eines Wechslers (11/14) passt nicht zur Kontaktart.
- Hilfskontakte im Schaltzeichen des Überlastrelais gehören zur Klasse `overload`. Eine dreipolige Sicherung (Schaltzeichen ohne Kontaktart) belegt die ganze Funktion.
- Übersichtssymbole ohne Anschlussnamen zählen nicht als gezeichnete Pole.
- Schaltzeichen ohne Kontakte passen nur bei gleicher Anschlusszahl.

## Nachtrag aus T6 (2026-12-30)
- Fehlt Zubehör eines wirksamen Artikels im Projekt, gilt der Vorrat als unvollständig. Vorher erschien neben „Zubehör fehlt“ auch „mehr gezeichnet als vorhanden“, obwohl der Kontakt am fehlenden Zubehör sitzen kann. Vorhandenes Zubehör ohne Angabe zu Funktionen stört die Vollständigkeit weiterhin nicht.
