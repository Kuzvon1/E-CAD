# ADR 0017 – Bearbeitung: Drehen/Spiegeln, Zwischenablage, Eigenschaftenfenster, Symbol-Editor

Status: angenommen (M2, 2026-12-19)

## Kontext
M2 umfasst „Kopieren/Einfügen über Seiten, Spiegeln, Drehen“ (P0), „Navigator, Eigenschaftenfenster“ (P0) und den Symbol-Editor (P1). Alle Dokumentänderungen laufen über Commands mit ChangeSets (ADR 0009); das Modell lebt im Renderer (ADR 0013).

## Entscheidung
**Drehen/Spiegeln** ist ein Command `transformObjects` (Drehpunkt + 90°-Schritte bzw. Spiegelachse) für alle Objektarten (Regeln je Art im Contract `editing.ts`). Rechtecke bleiben achsparallel, Texte werden nie spiegelverkehrt. Symbolinstanzen ändern nur `position`/`rotation`/`mirrored` und die Textverschiebungen. Freie Winkel sind in M2 nicht vorgesehen (Symbole nur 90°-Schritte; ganzzahlige Koordinaten bleiben erhalten). Bedienung: Leertaste dreht beim Platzieren/Verschieben (wie in CAD-Programmen üblich); Pan bleibt auf mittlerer Maustaste, Leertaste+Ziehen pannt nur, wenn kein Werkzeug aktiv ist.

**Zwischenablage**: selbsttragendes `ClipboardPayload` (Objekte, benutzte Devices und Projektsymbole) im Speicher des Renderers; `copyToClipboard` (rein) und `pasteObjects` (Command, neue IDs, Modus `renumber`/`keep`). Überlebt Seiten- und Projektwechsel; die System-Zwischenablage (JSON-Text, Austausch zwischen Fenstern) folgt mit dem JSON-Format in M9. Kein IPC nötig.

**Eigenschaftenfenster und Navigator** sind abgeleitete Abfragen in core (`buildPropertySheet`, `createPropertyEditCommand`, `buildDeviceTree`, `getDeviceRepresentations`; Contract `inspector.ts`). Die UI rendert generisch nach Feldart; welche Felder, Wertebereiche und Mehrfachauswahl-Regeln gelten, entscheidet core (testbar ohne UI). Änderungen eines Sheets = ein Command = ein Undo-Schritt.

**Symbol-Editor**: Die Bearbeitungslogik liegt in `packages/symbols/src/editor/` (symbol-librarian): Entwurf = `SymbolDefinition`, reine Hilfsfunktionen für Elemente (Grafik, Anschlüsse, Textplatzhalter), eigener Undo-Stapel über Schnappschüsse (`SymbolDraftEditor`). Begründung: Symbole sind klein (≤ 1000 Elemente); ein zweiter Entitätstyp im Dokumentmodell nur für den Editor wäre Ballast. Die Oberfläche (apps/desktop) nutzt Renderer-Vorschau (`SymbolPreviewList`) und Overlay; Speichern ins Projekt per Command `upsertProjectSymbol` (ein Undo-Schritt im Dokument). Bearbeiten eines benutzten Projektsymbols ändert alle Instanzen (gewollt); entfernte Anschluss-IDs/Slots werden aus Instanz-Überschreibungen entfernt. Export eigener Symbole als `*.ecadlib.json` (ADR 0014).

## Folgen
- Keine neue IPC außer Bibliotheks-Import/-Export.
- Zwei Undo-Stapel (Dokument, Symbolentwurf) – der Symbol-Editor ist modal, damit Strg+Z eindeutig ist.
- Freie Drehwinkel für Grafik und System-Zwischenablage sind bewusst verschoben.

Hinweis (M11): `ClipboardPayload` ist ab M11 Inhalt der Makrodateien und damit Dateiformat, nur additiv zu ändern (ADR 0065). Die System-Zwischenablage bleibt zurückgestellt.
