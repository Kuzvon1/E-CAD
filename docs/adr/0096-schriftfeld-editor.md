# ADR 0096 – Schriftfeld-Editor

Status: angenommen (M15-Planung, 2026-12-30; ergänzt ADR 0012 und 0025)

## Kontext
Vorlagen lassen sich nur in der JSON-Datei gestalten. Eine Vorlage bestimmt Strompfade und damit Querverweise (ADR 0025), den Bereich der Berichtsseiten und kann auf vielen Seiten liegen. Einen Befehl zum Ändern gibt es nicht. Der Kern des Symbol-Editors ist an `SymbolDefinition` gebunden (Anschlüsse, Durchgänge).

## Entscheidung
- **Entwurf mit eigenem Undo**, gleiche Form wie `SymbolDraftEditor`, neue reine Funktionen in core. Aus dem Symbol-Editor kommen Bedienmuster und die Zeichenfläche als SVG (Zoom, Fang, Auswahlrahmen); gemeinsame Teile werden herausgezogen, wenn beide sie unverändert brauchen. Eine gemeinsame allgemeine Schicht entsteht nicht.
- **Speichern ist ein Befehl** (`updateTemplate`), ein Undo-Schritt. Er vergleicht mit der Fassung, von der die Bearbeitung ausging, und unterliegt der Freigabesperre wie jede Änderung.
- **Mitgelieferte Vorlagen** bleiben unverändert. `Kopieren und bearbeiten` öffnet einen Entwurf; die Kopie entsteht erst beim Speichern. Abbrechen hinterlässt nichts.
- **Vor dem Speichern** steht da: Zahl der Seiten, Vorgabe für neue Seiten, Berichtsseiten, Seiten mit geänderten Strompfaden. Querverweise und Kontaktspiegel folgen von selbst. **Leitungsnummern mit `{column}` ändern sich nicht**; der Dialog nennt ihre Zahl und verweist auf „Leitungen nummerieren“.
- **Passt nicht:** Auf jeder im Projekt benutzten Blattgröße müssen Rahmen, Schriftfeld und Berichtsbereich Platz haben. Heute bricht das Berichtslayout sonst ab. Der Befehl lehnt ab und nennt das Format.
- **Feldeinteilung:** feste Zahl der Strompfade (`columnCount`, 1 bis 100) oder Zielweite, Streifen, Texthöhe, Ränder. Der offene Punkt aus M4 entfällt.
- **Feldquellen** kommen aus einer Liste mit Klartext und Beispielwert der aktuellen Seite. Eigene Schlüssel für Projekt- und Seitenwerte bleiben möglich.
- **Vorschau** mit den echten Zeichenfunktionen auf A4 hoch und A3 quer, wahlweise mit langen Texten.

## Folgen
- `labelKey`-Texte der mitgelieferten Vorlage folgen in Kopien weiter der Sprache, bis der Anwender den Text ändert.
- Eine Änderung nach einer Freigabe erscheint im Revisionsvergleich als geänderte Seite, weil das Druckbild anders ist.
- Der Rahmen lässt sich nur über Maße ändern, freie Grafik gibt es nur im Schriftfeld (Vorlagenformat).
