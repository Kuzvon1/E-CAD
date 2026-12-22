# ADR 0046 – Bauteilmaße im Schrank und fehlende Maße

Status: angenommen (M8-Planung, 2026-12-22)

## Kontext
Maße dürfen nicht hartcodiert sein. Oft fehlt aber der Artikel noch, oder der Import enthielt keine Maße. Wer dann nichts platzieren darf, kann den Aufbau nicht beginnen.

## Entscheidung
- **Quelle:** nur der Projektartikel. Hauptartikel ist die erste wirksame Zuordnung des Betriebsmittels (Variante beachtet). Seine Breite zählt mal Menge (drei einpolige Automaten = dreifache Breite). Zubehör und weitere Artikel ändern das Maß nicht.
- **Klemmenleiste:** Breite je Eintrag aus dem Artikel (eigen oder über den Klemmentyp), sonst `TerminalType.width`. Höhe und Tiefe: größter Wert der Einträge.
- **Fehlende Maße:** Das Bauteil ist platzierbar. Es bekommt ein Ersatzmaß aus den Projekteinstellungen, wird gestrichelt mit `?` gezeichnet und meldet `cabinet.sizeMissing`. Eine Überlappung mit einem Ersatzmaß ist nur eine Warnung.
- Für die Tiefe gibt es kein Ersatzmaß. Hat die Fläche eine Aufbautiefe, erscheint „Tiefe unbekannt“ als Hinweis.
- Ein eigenes Maß an der Platzierung gibt es nicht. Wer es kennt, trägt es im Projektartikel ein.

## Folgen
- Ein Artikelwechsel oder eine andere Variante ändert den Aufbau sofort, ohne Nachpflege.
- Der Hauptartikel muss an erster Stelle stehen. Steht dort ein Zubehörteil, stimmt das Maß nicht; das Eigenschaftenfenster nennt deshalb den maßgebenden Artikel.
- Seitlich angebaute Hilfsschalter verbreitern das Bauteil nicht. Abhilfe: Mindestabstand oder Maß am Artikel.

## Nachtrag 2026-12-22 (Review M8 W3)
Fehlt bei einer **Klemme** einer Leiste die Höhe oder Tiefe, gilt die Leiste auf dieser Achse als unvollständig (`sizeMissing` bzw. „Tiefe unbekannt“). Die Höhe ist dann mindestens das Ersatzmaß, die Tiefe der größte bekannte Wert; ragt schon dieser über die Aufbautiefe, wird das gemeldet. Zubehör ohne Höhe oder Tiefe (Endwinkel, Platten) zählt nicht.
