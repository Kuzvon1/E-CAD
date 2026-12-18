# ADR 0011 – Spatial Index für Auswahl, Fang und Culling

Status: angenommen (M1, 2026-12-18)

## Kontext
Auswahl per Klick/Rahmen, Objektfang und Culling im Renderer brauchen schnelle räumliche Abfragen über bis zu 100 000 Objekte je Seite (`PageObjectLimits`), mit häufigen Einfüge-/Lösch-/Verschiebe-Operationen. `@ecad/core` darf laut ARCHITECTURE.md keine Fremdpakete importieren.

Optionen:
1. **rbush** (MIT, dynamischer R-Baum, bewährt) – wäre die erste Fremdabhängigkeit in core; Pflege des Pakets zuletzt selten.
2. **flatbush** (ISC) – statisch, bei jeder Änderung Neuaufbau; für Editieren ungeeignet.
3. **Eigenes Raster-Hashing** – einfach, aber große Objekte (Rahmen, lange Linien) belegen viele Zellen; Seitengrößen variieren stark (A4 bis A0, später Schrankaufbau).
4. **Eigener dynamischer R-Baum** nach dem öffentlich beschriebenen Verfahren (Guttman 1984, Split quadratisch oder R*-artig, Massenaufbau per Sort-Tile-Recursive).

## Entscheidung
Option 4: **eigener R-Baum in `packages/core/src/spatial/`** hinter dem Contract `SpatialIndex<T>` (`query.ts`), Knotengröße Standard 16, Massenaufbau (`load`) für Laden/Reset, `update` = remove + insert. Ein Index je Seite, gepflegt von `PageQueries` über `StateChangedEvent.delta`.
- Prüfung: Property-Test gegen Brute-Force-Suche (zufällige Insert/Remove/Update/Search-Folgen mit festem Seed, ≥ 10 000 Operationen), Benchmark-Test (10 000 Objekte laden < 30 ms, 1 000 Suchen < 20 ms, Node 26).
- Hit-Test: Kandidaten aus dem Index (Box um den Punkt ± Toleranz), dann exakter Abstand zur Geometrie (Linie, Polylinie, Kreisrand bzw. Fläche bei Füllung, Bogen, Textrechteck, Bemaßung), sortiert nach Zeichenreihenfolge absteigend.

## Folgen
- core bleibt abhängigkeitsfrei; ca. 300–400 Zeilen eigener Code mit vollständiger Testabdeckung.
- Falls die eigene Implementierung Leistungsziele verfehlt, kann rbush per neuem ADR hinter demselben Interface eingesetzt werden (Lizenz MIT wäre zulässig).
