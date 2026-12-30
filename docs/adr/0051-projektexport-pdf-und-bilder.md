# ADR 0051 – Projektexport: PDF mit Lesezeichenbaum, SVG und PNG

Status: angenommen (M9-Planung, 2026-12-22)

## Kontext
Bisher gibt es drei getrennte PDF-Exporte (Schaltplan, Aufbauplan, Berichtsseiten) mit flachen Lesezeichen. Der Renderer schickt alle Seiten in einer Nachricht, `writePdf` rechnet synchron in Main (Review M5 N8). Bei mehreren hundert Seiten steht das Fenster.

## Entscheidung
- **Ein PDF für das ganze Projekt** in der Reihenfolge von `ProjectPageOrder` (Berichte vorn, Seitenbaum, Berichte hinten). Die Einzelexporte bleiben.
- **Lesezeichenbaum:** Struktur wie im Seitenbaum, darunter die Seiten; je Bericht ein Eintrag. `PdfBookmark` bekommt optional `children`. Gebaut in reports (`buildProjectBookmarks`), geschrieben in io.
- **Auftrag in Schritten** (`export:begin/append/finish/cancel`): Der Renderer baut höchstens 20 Seiten am Stück, gibt dann die Oberfläche frei und zeigt Fortschritt mit Abbruch. Er arbeitet auf dem beim Start festgehaltenen `DocumentState`.
- **Schreiber mit Sitzung** (`createPdfWriter`): Jede Seite wird sofort übersetzt und gepackt. `writePdf` nutzt denselben Weg; die Golden-Dateien aus M5–M8 bleiben bytegleich.
- **Bilder:** SVG schreibt das vorhandene SVG-Backend aus render im Worker. PNG zeichnet der Renderer mit dem Canvas-Backend (Druckausgabe, weißes Blatt, ohne LOD) und schickt fertige Bilddaten; Main prüft Signatur, Maße und Größe. Kein eigener Rasterer, keine Bibliothek.
- PDF und Einzelseite: eine Datei. Mehrere Seiten als DXF, SVG oder PNG: ein Ordner, eine Datei je Seite.

## Folgen
- Bildschirm, PDF, SVG und PNG stammen aus derselben Display-Liste.
- PNG ist je nach Rechner nicht bytegleich; geprüft werden Maße und einzelne Bildpunkte. Golden-Tests gibt es für PDF, DXF und SVG.
- SVG bettet die Schrift nicht ein. Ohne „Noto Sans“ auf dem Zielrechner erscheint eine Ersatzschrift.
- Kein PDF/A, keine anklickbaren Querverweise im PDF.

Hinweis (M15): Querverweise im PDF sind anklickbar (ADR 0093), Bilder erscheinen in PDF, SVG und PNG (ADR 0094).
