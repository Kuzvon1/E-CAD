# ADR 0033 – Export PDF und CSV

Status: angenommen (M5-Planung, 2026-12-20)

## Kontext
Abnahme M5: Klemmenplan und Kabelplan als PDF und CSV. Anforderungen: offline, Lizenz Apache-2.0-kompatibel, deterministisch für Golden-Tests, Vektor, eingebettete Schrift (Noto Sans Regular, SIL OFL 1.1, gebündelt in `apps/desktop/src/renderer/assets/fonts`). CSV muss in deutschem Excel ohne Importassistent richtig erscheinen (Umlaute, `²`, Dezimalkomma, Spalten).

Geprüfte Alternativen für PDF:
- **pdf-lib (MIT) + fontkit**: kann Teilmengen einbetten, ist aber seit Jahren kaum gepflegt; Teilmengen bekommen einen zufälligen Namenszusatz, Datumsfelder werden standardmäßig gesetzt – Determinismus nur mit Nacharbeit; zusätzliche Abhängigkeiten im Bundle.
- **PDFKit (MIT)**: auf Node-Streams ausgelegt, setzt Datum/ID, großer Funktionsumfang, den wir nicht brauchen.
- **jsPDF (MIT)**: groß, browserorientiert, Schrifteinbettung über eigenes Format.
- **Eigener minimaler Writer**: Wir brauchen nur sechs Zeichenbefehle (`DrawCommand`) und eine Schrift.

## Entscheidung
**PDF: eigener Writer in packages/io** (`WritePdf`, `exportFormats.ts`):
- PDF 1.7, Seitengröße aus der Display-Liste (1/100 mm → pt × 72/2540), y-Achse gespiegelt, Linien/Polylinien/Rechtecke/Kreise/Bögen als Pfade (Bögen und Kreise als kubische Bézier-Segmente ≤ 90°), Strichmuster aus `LineType`, Linienenden wie Canvas (stumpfe Enden, runde Ecken: `0 J 1 j`, siehe Nachtrag).
- Text: TrueType als `CIDFontType2`, `Identity-H`, Breiten (`/W`) und `ToUnicode` aus den Tabellen `cmap`/`hmtx`; Schriftgröße = Versalhöhe / `StandardFontMetrics.capHeightRatio` (gleicher Wert wie Canvas/SVG, jetzt im Contract); Ausrichtung links/Mitte/rechts über die echten Glyphbreiten; `scaleX` über horizontale Skalierung; Drehung über die Textmatrix. Text bleibt kopier- und durchsuchbar.
- Teilmenge: Glyphen, die nicht benutzt werden (inkl. Komponenten zusammengesetzter Glyphen), werden in `glyf` geleert, `loca` neu geschrieben; Glyph-IDs bleiben (CIDToGIDMap Identity). Einfach, deterministisch, spart den Großteil der Bytes. Teilmengen-Kennung (6 Großbuchstaben) aus einem Hash der Glyphenmenge. Die OFL erlaubt Einbettung und Teilmengen.
- Determinismus: feste Objektreihenfolge, keine `/ID`, kein Datum außer `metadata.creationDate`, Zahlen mit fester Nachkommastellenzahl. Kompression wird injiziert (`DeflateFunction`, Main: `zlib.deflateSync` fester Stufe); Golden-Tests vergleichen die unkomprimierte Ausgabe bytegleich und prüfen die komprimierte über Entpacken auf gleiche Ströme (zlib-Versionen können verschiedene Bytes liefern).
- Lesezeichen: flache Liste (eine je Leiste/Kabel) in M5, Baum in M9.
- Ausführung in **Main**: Renderer schickt Display-Listen (`report:export-pdf`), Main prüft sie (io), lädt die Schrift selbst aus den App-Ressourcen, schreibt und speichert. Der Renderer liefert nie Schriftbytes oder fertige PDF-Bytes.

**CSV: eigener Serializer in packages/io** (`SerializeCsv`):
- Dialekt `excelDe` (Standard): `;`, UTF-8 mit BOM, CRLF, Dezimalkomma (Formatierung schon in der Berichtstabelle), Formelschutz: Zellen mit `=`, `+`, `-`, `@`, Tab oder CR am Anfang bekommen ein vorangestelltes `'` – sonst rechnet Excel `=A1+S1-K1` als Formel bzw. meldet bei `-K1` einen Fehler (und Zellen aus Fremddaten könnten Formeln ausführen).
- Dialekt `rfc4180`: `,`, UTF-8 ohne BOM, CRLF, Dezimalpunkt, kein Formelschutz (Weiterverarbeitung per Skript).
- Quoting nach RFC 4180; eine Datei je Bericht; Kopfzeile in Berichtssprache, Gruppenspalte in jeder Zeile.
- Ausführung in Main wie bei PDF (`report:export-csv`); Main serialisiert selbst.

**Abhängigkeiten:** keine neuen Fremdpakete. io bleibt rein (nur `@ecad/core`), UTF-8-Kodierung selbst implementiert (kein `TextEncoder` in einem Paket mit `types: []`).

## Folgen
- Rund 1500–2500 Zeilen eigener Code in io (TrueType-Leser, Teilmenge, PDF-Objekte, CSV) mit Tabellen- und Golden-Tests; gute Grundlage für M9 (Schaltplanseiten, Lesezeichen, Bild-Export).
- Fehlende Glyphen (Zeichen außerhalb der Schrift) erscheinen als `.notdef`, kein Abbruch; ein Test stellt sicher, dass die in Berichten üblichen Zeichen (Umlaute, ß, `²`, `±`, `Ω`, `°`) in der Schrift vorhanden sind.
- XLSX-Export (ohne Formelproblem) bleibt M9.

## Nachtrag M5 (Umsetzung T3)
- Linienenden: Der Canvas-Painter nutzt `lineCap = 'butt'`; der PDF-Writer folgt ihm (stumpfe Enden, runde Ecken `0 J 1 j`), damit Bildschirm und PDF gleich aussehen.
- Teilmenge: Neben dem Leeren ungenutzter Glyphen wird `numGlyphs` auf die höchste benutzte Glyph-ID + 1 gekürzt; Glyph-IDs bleiben erhalten, die eingebettete Schrift wird deutlich kleiner.
- Kein Shaping (Kerning, GSUB-Ligaturen); Breiten nur aus `hmtx`.
- Linienbreite 0 wird ohne Strichmuster ausgegeben (Muster aus Nullen ist in PDF ungültig); offene Polylinien werden nur bei `closed` gefüllt (wie SVG-Backend).
- Main übergibt `deflate` als `(d) => new Uint8Array(zlib.deflateSync(d, { level: 6 }))`; Golden-Dateien bleiben unkomprimiert.
- CSV-Dialekt als App-Einstellung: `AppSettings` (Contract) kennt nur die Sprache; der Dialekt liegt in einer eigenen, streng validierten Kanalgruppe `report-preferences:get/set` (Typen `apps/desktop/src/shared/reportPreferences.ts`, gespeichert in `settings.json`, unbekannter Wert → `excelDe`). Später in `AppSettings` aufnehmen.
