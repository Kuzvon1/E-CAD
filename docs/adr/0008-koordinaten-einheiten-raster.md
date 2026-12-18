# ADR 0008 – Koordinaten, Einheiten, Raster und Fang

Status: angenommen (M1, 2026-12-18)

## Kontext
CLAUDE.md legt fest: Maße intern in Millimetern (Integer in 1/100 mm oder Float mit fester Rasterlogik), y nach unten. Für M1 müssen Speichern/Laden bitgenau sein (Golden-Test), Fang und Auswahl stabil, Export (DXF/PDF, y nach oben) später verlustfrei.

## Entscheidung
- **Dokumentkoordinaten: Ganzzahlen in 1/100 mm** (`Coord`, Contract `geometry.ts`). Float wird nie gespeichert. Gültiger Bereich ±10 000 000 (±100 m, `CoordLimits`). 1/100 mm genügt für Schaltpläne und Schaltschrankaufbau; Ganzzahlen vermeiden Rundungsdrift bei Verschieben/Undo und machen Vergleiche exakt.
- **Ursprung** linke obere Blattecke, **x nach rechts, y nach unten** (wie Canvas).
- **Winkel: Ganzzahlen in 1/1000 Grad** (`AngleMdeg`). 0° = +x, positiv dreht von +x nach +y (am Bildschirm im Uhrzeigersinn). Export in y-nach-oben-Formate spiegelt y und Winkelvorzeichen beim Schreiben (io, M9).
- **Abgeleitete Größen** (Kamera, Bildschirm, Bogenstützpunkte, Textlayout, Hüllkörper) sind Gleitkomma; Zeichenbefehle werden auf ganze 1/100 mm gerundet (ADR 0007).
- **Commands runden** jede neue Koordinate mit `Math.round` auf Ganzzahl, bevor sie ins ChangeSet geht; Validatoren lehnen Nicht-Ganzzahlen ab (`Number.isSafeInteger`).
- **Seitenformate** ISO 216 A4–A0 (Hoch-/Querformat) als Konstanten `PageFormats` (1/100 mm).
- **Raster**: Projekteinstellung `gridSize` (Standard 4 mm = 400), je Seite überschreibbar (`Page.gridSize`). UI-Vorgaben 1 / 2 / 2,5 / 4 / 5 / 10 mm. Gültig 0,1–50 mm. Rasteranzeige und Fang-an/aus sind **Ansichtszustand** (nicht im Dokument, nicht undo-fähig).
- **Fang** (core `PageQueries.snap`): Arten `grid`, `endpoint`, `midpoint`, `center`, `quadrant`; Objektfang hat Vorrang vor Raster, wenn innerhalb des Fangradius (Pixel → 1/100 mm über Kamera). Ergebnis immer ganzzahlig. Schnittpunkte/Lot folgen bei Bedarf (M3).
- **Zoom**: `Camera.scale` = CSS-Pixel je 1/100 mm, Grenzen `CameraLimits`; Mausrad zoomt um den Cursor (Faktor 1,2), Pan mit mittlerer Maustaste oder Leertaste+Ziehen.

## Folgen
- Raster-Standardwert (4 mm) ist nur eine Einstellung; das **Symbolraster** wird in M2 mit der Symbolbibliothek festgelegt und muss zu den Rastervorgaben passen (dann ggf. Standard ändern, ohne Migration).
- Alle Pakete rechnen in denselben Einheiten; Umrechnung nur an Ein-/Ausgabegrenzen (UI-Eingabefelder in mm, Export).
