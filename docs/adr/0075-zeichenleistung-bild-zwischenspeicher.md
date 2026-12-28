# ADR 0075 – Zoomen und Verschieben aus einem Bild-Zwischenspeicher

Status: angenommen (M12-Planung, 2026-12-28; ergänzt ADR 0007)

## Kontext
Seite mit 2 000 Symbolen und 3 000 Leitungen, ohne Grafikkarte. Gemessen am 2026-12-28 im gebauten Programm (1 158 × 939 Pixel, Electron 45.8.2, je ein Lauf, 144-Hz-Takt):
| Vorgehen | Bildabstand Median | p95 |
|---|---|---|
| heute, Zoomgeste mit vereinfachter Darstellung | 48,5 ms | 69,4 ms |
| fertiges Bild verschoben und skaliert (`drawImage`) | 13,9 ms | 14,0 ms |
| 20 000 kurze Striche in 5 Pfaden | 20,9 ms | 34,8 ms |
| dieselben in 1 Pfad | 34,7 ms | 55,6 ms |
| dieselben in 50 Pfaden | 34,8 ms | 48,7 ms |
| dieselben in 1 000 Pfaden | 708 ms | 945 ms |

Das Profil der Geste: Von rund 2 800 ms in `drawScene` entfallen 1 310 ms auf Texte als Balken (`save`, `translate`, `fillRect`, `restore` je Text) und 460 ms auf den Stilwechsel je Strich.

## Entscheidung
1. **Während der Geste** zeigt die Szene das zuletzt gezeichnete Bild, verschoben und skaliert. Das Bild ist je Seite um ein Viertel größer als der Ausschnitt.
2. **Nachgezeichnet** wird während der Geste nur, wenn der Ausschnitt das Bild verlässt oder die Vergrößerung um mehr als das Doppelte abweicht, höchstens alle 150 ms.
3. **Dieses Nachzeichnen ist gebündelt:** Striche nach Stil in wenige Pfade, alle Textbalken einer Farbe in einen Füllpfad. Die Reihenfolge verschiedener Farben darf dabei abweichen, weil das Bild nur kurz steht.
4. **Nach der Geste** folgt wie bisher das volle Bild in richtiger Reihenfolge. Display-Liste, Golden-Dateien, PDF und SVG ändern sich nicht.
5. Das Overlay (Auswahl, Marken) zeichnet weiter je Bild.

## Folgen
- Beim starken Hineinzoomen ist das Bild kurz unscharf.
- Rund 19 MB mehr Speicher bei einer Zeichenfläche in Full HD (gerechnet).
- WebGL bleibt unnötig. Mit Grafikkarte ist das Verfahren ebenfalls schneller, dort aber nicht gemessen.

## Nachtrag M12 T2 (Umsetzung)
- **Kein Umsortieren der Striche nach Stil.** Auf der Seite mit 10 000 Objekten entstanden dadurch einzelne Hänger bis 560 ms (volle Dichte) und 200 ms (halbe Dichte). Gesammelt werden nur die Textbalken, damit bleibt es bei höchstens 49 ms.
- **Zwischenbild in halber Pixeldichte**, wie das bisherige Interaktions-LOD. Während der Geste ist das Bild etwas unschärfer, danach folgt das volle Bild.
- Der Abstand von 150 ms gilt nur für eine abweichende Vergrößerung. Verlässt der Ausschnitt das Zwischenbild, wird sofort nachgezeichnet, sonst entstünde ein leerer Rand.
- Gemessen (Median/p95, ohne Grafikkarte, 2 000 Symbole und 3 000 Leitungen): vorher 48,6/62,5 ms, nachher 13,9/20,7 ms. Das erste Bild nach einer Änderung kann rund 70 ms brauchen.
