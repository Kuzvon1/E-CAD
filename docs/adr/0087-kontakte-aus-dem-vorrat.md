# ADR 0087 – Kontakte aus dem Vorrat benennen

Status: angenommen (M14-Planung, 2026-12-30)

## Kontext
M13 zählt an fünf Stellen Ordnungsziffern: Platzieren, Zuordnen, Einfügen, Makro mit Zielgerät, Seite duplizieren (ADR 0081). Alle laufen über `numberNewContacts` in `commands/deviceSupport.ts`. ADR 0081 sah vor, `NumberContacts` durch eine Funktion gleicher Signatur zu ersetzen.

## Entscheidung
- **Eine Weiche in `numberNewContacts`.** Hat das Zielgerät einen Vorrat, gilt `NameFromStock`, sonst `NumberContacts` wie bisher. Die Aufrufstellen ändern sich nicht.
- **Die Signatur ändert sich doch:** `NumberContacts` kennt nur eine Liste von Namen. Bei doppelten Namen, halben Wechslern und einer ausdrücklich gewählten Funktion reicht das nicht. ADR 0081 bekommt einen Nachtrag.
- **Reihenfolge je Symbol:**
  1. Gewählte Pole (`preferredFunctions`), wenn sie frei sind und passen.
  2. Die mitgebrachten Namen, wenn sie zu einem freien passenden Pol gehören.
  3. Name von Hand (passt nicht zum Muster des Symbols, ADR 0081) → bleibt.
  4. Nächster freier Pol, Stufe für Stufe: gleiche Funktionsart, gleichwertig, halber Wechsler. Innerhalb einer Stufe zuerst Pole, deren Namen am Gerät noch nicht vorkommen, dann Reihenfolge des Vorrats.
  5. Keiner frei → `NumberContacts` mit allen gezeichneten und allen Namen des Vorrats als belegt. Es wird gesetzt, nie gesperrt; die Regel meldet es.
- **Mehrpolige Hauptkontakte** nehmen ihre Pole aus einer einzigen Funktion, in deren Reihenfolge. Hat keine genug freie Pole, gehen alle leer aus. Hilfspole eines Symbols (Doppeltaster) werden einzeln vergeben.
- **Auch Symbole ohne Kontakte** (Spule, Leuchtmelder, Netzteil) bekommen ihre Namen aus dem Vorrat, wenn die Zahl der Anschlüsse stimmt. Sonst bleiben die Vorgaben des Symbols.
- SPS-Kanäle, Klemmen, Stecker und nicht elektrische Seiten bleiben ausgenommen.
- Mehrere Symbole in einem Schritt: nach Seite, x, y, ID; vergebene Pole zählen sofort als belegt.
- **Gezeichnetes ändert sich nie von selbst**, auch nicht beim Zuordnen eines Artikels. Umbenannt wird nur im Tausch-Dialog (ADR 0089).
- Einfügen als neues Gerät behält die Namen der Vorlage samt Artikeln.

## Folgen
- Ein Kontakt, der von einem Gerät mit eigenen Bezeichnungen (`NO1/COM1`) zu einem anderen wechselt, behält sie als „von Hand“ und wird gemeldet. Lieber eine Meldung als ein verlorener Name.
- Zeitkontakte heißen, wie der Artikel sie nennt (17/18 oder 57/58).

## Nachtrag aus der Umsetzung (2026-12-30)
Beim Platzieren gilt die Reihenfolge des Artikels, nicht die Vorgabe des Schaltzeichens (Artikel 11/12, 21/22: zuerst 11/12). Beim Zuordnen, Einfügen und Duplizieren zählt die Vorgabe als mitgebrachter Name.
