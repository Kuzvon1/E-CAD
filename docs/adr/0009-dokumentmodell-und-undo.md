# ADR 0009 – Dokumentmodell, ChangeSets, Commands und Undo/Redo

Status: angenommen (M1, 2026-12-18)

## Kontext
ARCHITECTURE.md: „Alle Änderungen laufen über Commands (Undo/Redo, Revisionsverfolgung, später Sync).“ M1 braucht Undo/Redo für alle Zeichen- und Strukturoperationen, Zusammenfassen (z. B. Pfeiltasten-Verschieben), Transaktionen (mehrstufige Werkzeuge, „Seite mit Inhalt löschen“), und einen Schreibweg in die `.ecad`.

Optionen für Undo:
1. Klassisches Command-Pattern mit eigenem `undo()` je Command – fehleranfällig (jede Operation braucht handgeschriebene Umkehrung), schwer persistierbar.
2. Zustands-Schnappschüsse – einfach, aber teuer und ohne Information, *was* sich geändert hat (Renderer, Index, Persistenz bräuchten Diffs).
3. **Commands erzeugen Vorher/Nachher-Änderungsmengen (ChangeSets)** – Umkehrung ist generisch, dieselben Daten treiben Persistenz, inkrementelles Rendering und später Revisionen/JSON-Diff.

## Entscheidung
Option 3 (Contracts `changes.ts`, `commands.ts`).
- **Unveränderlicher Zustand** `DocumentState`: Maps je Entitätsart (Einstellungen, Eigenschaften, Strukturknoten, Layer, Vorlagen, Seiten, Seitenobjekte) plus Seitenindex (Objekt-IDs je Seite in Zeichenreihenfolge). Änderungen erzeugen einen neuen Zustand mit Strukturteilung (unveränderte Entitäten werden geteilt, nicht kopiert). Entitäten sind reine Daten (structured clone, JSON).
- **Command** = `{ labelKey, mergeKey?, prepare(ctx) → ChangeSet }`. Commands lesen nur; sie runden Koordinaten und prüfen Fachregeln (z. B. gesperrter Layer → `INVALID_DOCUMENT_CHANGE`).
- **ChangeSet** = Liste `{ kind, id, before, after }`; höchstens ein Eintrag je Entität. Hilfsfunktionen in core: `invertChangeSet`, `composeChangeSets`, `applyChangeSet` (prüft `before` gegen den aktuellen Zustand → schützt vor Verwechslungen), `validateChangeSet` (Wertebereiche, Limits, Referenzen am Ende des Sets).
- **DocumentEditor**: `execute`, `undo`, `redo`, `beginTransaction` (genau eine offene), `reset`. Undo = Inverse anwenden, Redo = Original erneut anwenden. Undo-Stapel Standard 500 Einträge; Zusammenfassen bei gleichem `mergeKey` innerhalb 1 s. Leere ChangeSets erzeugen keinen Eintrag.
- **Ereignisse**: `onStateChanged` (jede sichtbare Änderung inkl. Transaktionsschritte und Rollback, für Renderer/Index/Panels) und `onCommitted` (genau ein ChangeSet je Execute/Undo/Redo/Commit, für Persistenz). Transaktionsschritte werden erst beim Commit als ein zusammengefasstes ChangeSet persistiert.
- **Was ist undo-fähig?** Alles im Dokument: Objekte, Seiten (inkl. Seiteneigenschaften), Struktur, Layer-Eigenschaften (auch Sichtbarkeit/Sperre, weil sie in der Datei stehen), Projekteigenschaften, Einstellungen, Vorlagen. **Nicht**: Kamera, Auswahl, Raster-/Fang-Schalter, aktives Werkzeug, aktive Seite (Ansichtszustand). Projektname/-beschreibung (`ProjectInfo`, M0) laufen weiter über `project:update-info` und sind in M1 nicht undo-fähig.
- **Vorschau** während Werkzeugbedienung (Gummiband, Ziehen) verändert das Dokument nicht, sondern nur das Overlay; erst das Loslassen erzeugt ein Command.
- **Dirty**: Jede persistierte Änderung (auch Undo) macht die Sitzung dirty. Ein Undo zurück auf den gespeicherten Stand setzt dirty in M1 nicht zurück (bekannte Vereinfachung, wie in vielen CAD-Programmen).
- **Undo nach Speichern** bleibt möglich (Stapel lebt im Renderer). Nach Neu/Öffnen/Resync ist der Stapel leer.

## Folgen
- Jede neue Entitätsart (M2: Betriebsmittel, Symbolinstanzen; M3: Leitungen) ergänzt `EntityTypeMap`, Validatoren und db-Mapping – Undo/Persistenz funktionieren dann ohne Zusatzcode.
- ChangeSets können groß werden (Seite mit 10 000 Objekten löschen ≈ 10 000 Einträge mit Vorher-Zustand); Undo-Stapel-Speicher ist durch Limit begrenzt, Messung in M12.
- Revisionsverfolgung (M10) kann die persistierten ChangeSets protokollieren, ohne das Modell zu ändern.
