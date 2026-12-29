# ADR 0084 – Texte verschieben

Status: angenommen (M13-Planung, 2026-12-29)

## Kontext
Das Modell kennt `textPlacements.<Schlüssel>.offset` und `label.offset` seit M2 bis M4, die Oberfläche nicht. Alle Ausgaben (Bild, PDF, DXF, SVG, PNG) entstehen aus derselben Display-Liste und damit aus denselben Layoutfunktionen.

## Entscheidung
- **Ein Leser für Texte** (`getMovableTexts`) auf Grundlage der vorhandenen Layouts. Verschiebbar: alle Textplatzhalter, Querverweis, Kontaktspiegel als Ganzes, Leitungsnummer, Verbindername. Der Querverweis am Verbinder hat keine eigene Lage und wandert mit dem Namen. Anschlussbezeichnungen bleiben fest.
- **Treffer:** Griffe der gewählten Leitung, dann Text, dann Objekt. Beim Kontaktspiegel zählen nur Textzeilen und Linien, damit die Leitung darunter erreichbar bleibt. Gehört der Text zu einer Mehrfachauswahl, wird wie bisher alles bewegt. Doppelklick folgt weiter dem Querverweis.
- **Auswahl:** Der Klick wählt das Objekt (Eigenschaften wie bisher) und zusätzlich den Text. `Esc` nimmt erst den Text, dann das Objekt weg. `Entf` löscht nichts, solange ein Text gewählt ist, und sagt das in der Statuszeile.
- **Fang:** 0,5 mm auf den Versatz, nicht auf die Seitenlage, damit die Standardlage erreichbar bleibt. `Alt` oder ausgeschalteter Fang: frei. Pfeiltasten 0,5 mm, mit `Umschalt` 2,5 mm.
- **Ziehen** zeigt Umriss und Hilfslinie im Overlay; das Dokument ändert sich einmal beim Loslassen.
- **Zurücksetzen** entfernt den Eintrag. Ausgeblendete Texte bleiben ausgeblendet.
- **Drehen und Spiegeln:** Texte am Symbol drehen schon mit, der Kontaktspiegel bleibt aufrecht (M4 N9). Neu drehen auch `label.offset` von Verbindern sowie von Leitungen, die als Ganzes gedreht werden; heute bleiben sie stehen.

## Folgen
- Kein neues Feld, keine Migration.
- Die Leitungsnummer hängt an der Mitte des längsten Segments. Wird ein anderes das längste, wandert sie mit ihrem Versatz dorthin.
- Der Hüllkörper eines Symbols umfasst seine Texte; ein weit weg geschobener vergrößert ihn.
