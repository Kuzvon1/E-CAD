# ADR 0099 – Reiter: eine Zeichenfläche, mehrere Merkstellen

Status: angenommen (M15-Planung, 2026-12-30)

## Kontext
Mehrere Seiten sollen offen sein, je Reiter mit eigener Lage und Vergrößerung. Der `EditorController` hält eine Seite, eine Display-Liste, eine Kamera und den Sprungverlauf. Das Ziehbudget aus M12 gilt weiter.

## Entscheidung
- **Ein Reiter merkt sich Seite, Kamera und Auswahl**, sonst nichts. Es bleibt bei einer Zeichenfläche und einer Display-Liste; Wechseln ist ein Seitenwechsel mit Wiederherstellen der Sicht. Ziehen, Speicher und Zeichenleistung ändern sich dadurch nicht.
- Eigene Controller je Reiter wären beim Wechsel schneller, hielten aber je Seite eine Display-Liste und müssten jede Änderung mitrechnen.
- **Regeln:**

| Fall | Verhalten |
|---|---|
| Klick im Seitenbaum | im aktiven Reiter; ist die Seite schon offen, wird ihr Reiter aktiv |
| Mittelklick oder `Strg`+Klick im Seitenbaum, Kontextmenü | neuer Reiter |
| Querverweis: Doppelklick / mit `Strg` | aktiver / neuer Reiter |
| `Alt+←/→` | Verlauf gilt für alle Reiter gemeinsam und aktiviert einen offenen |
| Undo, Redo | ein Verlauf für das Projekt; der Reiter wechselt nicht |
| Gelöschte Seite | Reiter schließt. Undo bringt die Seite zurück, nicht den Reiter |
| Auswahl | je Reiter; gelöschte Objekte fallen beim Aktivieren heraus |
| Offenes Werkzeug, Ziehen, Einfügefolge | endet beim Wechsel wie bisher beim Seitenwechsel |
| Freigegebene Revision | Reiter gehen immer, sie ändern nichts |
| Neues Projekt, Neuladen nach Abweichung | nur Reiter vorhandener Seiten bleiben; bei anderem Projekt die erste Seite |
| Letzter Reiter | lässt sich nicht schließen |
| Mehr als 20 | der am längsten unbenutzte entfällt |

- **Berichtsseiten** bekommen keinen Reiter: Sie haben eine eigene Ansicht mit eigenem Blättern. Ihre Seiten entstehen neu, ein Reiter zeigte schnell auf ein Blatt, das es nicht mehr gibt.
- **Tasten:** `Strg+Tab`, `Strg+Umschalt+Tab`, `Strg+F4`. `Strg+W` schließt weiter das Projekt.
- Nicht gespeichert, weder im Projekt noch in den Einstellungen.

## Folgen
- Der Wechsel auf eine volle Seite dauert so lange wie heute der Seitenwechsel.
- Zwei Seiten nebeneinander brauchen später eine zweite Zeichenfläche; `PageTabs` steht dem nicht im Weg.
