# @ecad/symbols

Symbolbibliothek `ecad.iec60617` (selbst gezeichnet, JSON-Format, SVG wird daraus erzeugt) mit Katalog,
SVG-Ausgabe und Strukturprüfung. Format: `packages/core/src/contracts/symbol.ts`, Entscheidung: ADR 0014.

Lizenz: Code Apache-2.0; die Symboldaten unter `library/` stehen unter CC0 1.0 (`library/LICENSE`).

## Aufbau

- `library/manifest.json`: Bibliotheks-ID, Version, Lizenz, Anschlussraster (400 = 4 mm), alle Kategorien.
- `library/<kategorie>/<schlüssel>.symbol.json`: ein Symbol je Datei, Objektschlüssel sortiert, 2 Leerzeichen.
- `library/<kategorie>/index.ts`: bindet die JSON-Dateien der Kategorie ein (auch leere für spätere Pakete).
- `src/library.ts` (`builtinLibrary`), `src/catalog.ts` (`createSymbolCatalog`), `src/svg.ts`
  (`symbolToSvg`, `catalogToSvg`), `src/check.ts` (`checkSymbolLibrary`).
- `scripts/generate-library.mjs`: erzeugt die Symbole der Kategorien general, contacts, switches,
  pushbuttons, coils, protection samt `index.ts` (`node packages/symbols/scripts/generate-library.mjs`).
- `test/golden/<schlüssel>.svg`, `test/golden/catalog.svg` (Übersicht zur Sichtprüfung). Neu erzeugen mit
  `ECAD_UPDATE_GOLDEN=1 pnpm exec vitest run packages/symbols`, danach die Diffs ansehen.

## Zeichenregeln

- Alle Symbole sind eigene Zeichnungen nach der allgemeinen Gestalt der Schaltzeichen. Nichts wird aus
  fremden Bibliotheken, Katalogen oder Herstellerdaten übernommen oder nachgezeichnet.
- Koordinaten in 1/100 mm, y nach unten. Allpolige Darstellung senkrecht, Strom von oben nach unten.
- Ursprung ist der obere Anschluss (bei Blöcken der obere linke Anschluss).
- Anschlüsse liegen im 4-mm-Raster. Grafik liegt im 0,5-mm-Raster (Texte ausgenommen).
- Linienbreite Standard (`null`). Wirkverbindungen und mechanische Kopplungen sind gestrichelt.
- Mehrpolige Symbole haben 8 mm Polabstand; die Pole bekommen fortlaufende Anschlussnamen 1, 2, 3, ...
- Textplatzhalter `designation` links neben dem Symbol (rechtsbündig, mittig), `description` darunter.
  Symbole ohne Betriebsmittel (Erde, Schirm, Grafik) haben keine Platzhalter.
- Standard-Anschlussnamen wie in der Praxis üblich: Spule A1/A2, Schließer 13/14, Öffner 21/22,
  Wechsler 11/12/14, Hauptkontakte 1/2, 3/4, 5/6.
