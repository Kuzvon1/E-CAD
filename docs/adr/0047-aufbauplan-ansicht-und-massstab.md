# ADR 0047 – Aufbauplan: Ansicht als Seitenobjekt, Maßstab, Bemaßung

Status: angenommen (M8-Planung, 2026-12-22; Seitenobjekt vom Anwender zu bestätigen)

## Kontext
Der Aufbauplan soll denselben Weg zu Bildschirm und PDF nehmen wie Schaltpläne (ADR 0007, 0033). Das vorhandene Bemaßungsprimitiv misst Blattmaße; im Maßstab 1:5 zeigte es ein Fünftel des wirklichen Werts.

## Entscheidung
- Neue Seitenart `cabinetLayout` und neues Seitenobjekt `cabinetView`: Fläche, Lage auf dem Blatt, Maßstabsnenner, gewählte Maßketten. Neuer Layer `cabinet`.
- `layoutCabinetView` (core) erzeugt alle Linien, Texte und Maße. Seiteneditor, Aufbaufenster, Hit-Test und PDF nutzen nur diese Funktion.
- **Maßketten** sind automatisch: Gesamtmaß, Schienen (Achsen, Beginn, Länge), Bohrbild der direkt montierten Bauteile. Die Zahl ist das Maß aus dem Modell, nicht das gemessene Blattmaß. Die Geometrie der Maßlinie kommt aus dem vorhandenen `computeDimensionGeometry`.
- Text- und Linienstärken sind Blattmaße und unabhängig vom Maßstab.
- **Bearbeitet** wird im Fenster „Schaltschrankaufbau“ auf einer eigenen Zeichenfläche mit derselben Darstellung. Auf der Seite lässt sich nur die Ansicht als Ganzes verschieben, einstellen und löschen; Doppelklick öffnet das Fenster.
- PDF: Blattgröße und Koordinaten sind schon heute maßhaltig, der Schreiber bleibt unverändert.

## Folgen
- Der Plan ist nach jeder Änderung aktuell, mehrere Ansichten einer Fläche sind möglich.
- Handmaße innerhalb einer Ansicht gibt es in M8 nicht. Das Bemaßungswerkzeug legt dort nichts an und zeigt einen Hinweis, damit kein falsches Maß entsteht. Handmaße mit Bezug zur Ansicht sind additiv möglich.
- Maßhaltig ist der Ausdruck nur ohne Seitenanpassung im Druckdialog; der Plan nennt deshalb immer den Maßstab.

## Nachtrag 2026-12-22 (Review M8 N8)
`createLayoutPage` bestimmt Maßstab und Lage aus den Hüllkörpern von `layoutCabinetView` (mit allen Maßketten und Überschrift), nicht aus einem festen Rand.

**Review M8 W8:** Die Ansichten liegen in Reihen (die nächste Ansicht beginnt eine neue Reihe, wenn sie nicht mehr daneben passt). „Passend“ nimmt den kleinsten Nenner, bei dem alle Reihen in den Zeichenbereich passen. Weil Überschriften mit dem Maßstab nicht kleiner werden, kann auch 1:100 zu groß sein; der Befehl lehnt dann mit `viewsDoNotFit` ab. Der Dialog wählt nur die Flächen eines Schranks vor.
