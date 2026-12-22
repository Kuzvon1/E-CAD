# ADR 0045 – Schrankmodell: Schrank, Montageflächen, Schienen, Kanäle, Platzierungen

Status: angenommen (M8-Planung, 2026-12-22; Grundsatz vom Anwender zu bestätigen)

## Kontext
M8 braucht einen Schrankaufbau mit wirklichen Maßen. Vorhanden sind Betriebsmittel (ADR 0015), Klemmenleisten (0028) und SPS-Baugruppen (0039) als Betriebsmittel sowie Maße am Projektartikel (0034). Seitenobjekte haben Blattkoordinaten, ein Schrank ist größer als jedes Blatt.

Optionen:
1. **Eigene Entitäten in wirklichen Maßen**, der Aufbauplan ist nur eine maßstäbliche Ansicht darauf.
2. Bauteile als Seitenobjekte in Blattkoordinaten. Ein Maßstabswechsel würde alle Daten umrechnen und runden, eine zweite Ansicht wäre eine Kopie.

## Entscheidung
Option 1.
- `cabinet` → `cabinetSurface` (Montageplatte, Tür, Seitenwand) → `cabinetRail` und `cabinetDuct`. Ursprung links oben auf der Fläche, 1/100 mm, y nach unten.
- `cabinetPlacement` verbindet **ein Betriebsmittel** mit einer Schiene (Abstand vom Schienenanfang) oder direkt mit einer Fläche (Lage, Drehung). Je Betriebsmittel höchstens eine Platzierung. Wer eine Schiene verschiebt, verschiebt ihre Bauteile mit.
- **Klemmenleiste:** ein Bauteil auf der Schiene. Die Breite ist die Summe aus Klemmen, Endplatten und Endwinkeln (ADR 0046).
- **SPS-Baugruppe:** einzeln platziert wie jedes Gerät. „Rack auf Schiene setzen“ stellt die Baugruppen eines Racks in Steckplatzreihenfolge nebeneinander. Eine abweichende Reihenfolge ist nur ein Hinweis.
- **Tür:** eigene Fläche mit eigenem Ursprung, gesehen von außen. Leitungen zwischen den Flächen laufen über einen einstellbaren Übergangspunkt je Fläche.
- **Schrank oder Feld:** Der Schrank nennt einen Ort (`+S1`). Betriebsmittel an diesem Ort und seinen Unterorten gehören hinein; der nächste übergeordnete Schrank gewinnt. Alles andere sowie jedes Kabel ist Feld. Ausnahmen: `notMounted` nimmt ein Betriebsmittel aus; ein Feldgerät darf trotzdem platziert werden, das ergibt einen Befund.
- Kein Befehl lehnt eine Kollision ab (ADR 0048).

## Folgen
- Maßstab und Blatt sind frei wählbar, ohne Daten zu ändern.
- Kaskaden: Betriebsmittel löschen → Platzierung; Schiene löschen → ihre Platzierungen; Fläche löschen → Inhalt und Ansichten; Schrank löschen → Flächen. Ein Ort mit Schrank lässt sich nicht löschen.
- Grenzen in M8: Eine Leiste lässt sich nicht auf zwei Schienen teilen. Ein Betriebsmittel aus mehreren getrennt montierten Teilen hat nur eine Lage.
- Schienen und Kanäle tragen noch keinen Artikel und fehlen in der Stückliste. Beides ist später additiv möglich.
