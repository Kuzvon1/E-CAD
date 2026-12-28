# ADR 0076 – Große Projekte: sichtbare Zeilen, Berichte in Stücken, Stand im Worker

Status: angenommen (M12-Planung, 2026-12-28; ergänzt ADR 0013, 0036, 0055, 0060)

## Kontext
Projekt mit 500 Seiten, 20 000 Symbolen und 30 000 Leitungen im gebauten Programm (2026-12-28, je ein Lauf):
- Loslassen nach dem Verschieben hält das Fenster 230 bis 400 ms an. **Den größten Teil kostet der Betriebsmittel-Navigator** (`DeviceNavigator`): Er baut bei jeder Änderung den ganzen Baum und hängt jede Zeile ein, auch wenn sein Reiter verdeckt ist.
- Dasselbe geschieht bei **jedem Schritt** des Ziehens, je rund 220 ms.
- Die Netzberechnung kostet dabei rund 15 ms je Änderung.
- Beim Freigeben liest Main das ganze Dokument (0,8 s) und übergibt es dem Worker (0,3 s, M10 N16).

## Entscheidung
- **Navigatoren und Seitenbaum hängen nur sichtbare Zeilen ein** (eigener kleiner Baustein, feste Zeilenhöhe, keine neue Abhängigkeit). Verdeckte Reiter rechnen nicht. Während einer offenen Transaktion bleibt der Baum auf dem Stand davor.
- **Berichtsseiten entstehen in Stücken im selben Thread:** Zwischen den Berichten und bei langen Berichten zwischen Abschnitten gibt die Berechnung die Kontrolle ab; eine neue Änderung bricht sie ab. Ein Worker bräuchte eine zweite Fassung des Dokuments und müsste bis zu 2 700 Blätter zurückkopieren.
- **Der Worker liest die Arbeitskopie selbst** (nur lesend, eine Lesetransaktion; WAL erlaubt das neben der offenen Sitzung). Das erweitert ADR 0055: Der Worker bekommt für diese Aufgabe einen Pfad, den Main selbst gebildet hat.
- **Netze:** Der Zwischenspeicher gilt auch für Leistenknoten; seitenübergreifende Schritte bleiben linear, aber mit Budget. Kein Worker.
- Seitenweises Nachladen bleibt aus: Öffnen dauert 3,3 s bei 60 000 Objekten, und Netze, Querverweise und Prüfung brauchen ohnehin alle Seiten.

## Folgen
- Suche im Browser-Sinn findet verdeckte Zeilen nicht; dafür gibt es die Filterfelder.
- E2E-Tests, die eine Zeile weit unten anklicken, müssen vorher filtern oder rollen.
