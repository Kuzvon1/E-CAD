# ADR 0078 – Hutschienen und Kabelkanäle in der Stückliste

Status: angenommen (M12-Planung, 2026-12-28)

## Kontext
Schienen und Kanäle haben im Modell Maße, aber keinen Artikel. `article_assignment.owner_kind` hat eine feste Werteliste (`CHECK`, Migration 7); ein neuer Besitzer hieße Tabelle neu anlegen, Dateistand 12.

| Weg | Bewertung |
|---|---|
| Neuer Besitzer `cabinetRail`/`cabinetDuct` | sauber je Teil, aber Migration; ältere Programme öffnen die Datei nicht mehr |
| Neues Feld in den Schrank-Einstellungen | ohne Tabelle, aber neue Angabe im Projektformat |
| **Merkmal am Projektartikel** | `Article.properties` ist seit M6 frei belegbar; kein neues Format |

## Entscheidung
- Das Merkmal `ecad.cabinetMaterial` am Projektartikel nennt das Profil (`rail:3500`, `duct:4000x6000`). Es gilt für alle Teile mit diesen Maßen im Projekt.
- Artikel mit Einheit Meter zählen die Gesamtlänge, alle anderen je Schiene oder Kanal ein Stück. **Ohne Verschnitt**, in Fenster und Handbuch so benannt.
- In die Stückliste kommen nur Profile **mit** Artikel. Fehlt er, meldet das die Regelprüfung als Hinweis, und das Schrankfenster zeigt den Bedarf.
- Zugewiesen wird im Schrankfenster, nicht durch Eintippen des Merkmals. Der Abgleich mit dem Artikelstamm behält das Merkmal.

## Folgen
- Keine Migration; freigegebene Projekte ändern sich nicht, weil niemand ein Merkmal gesetzt hat.
- Zwei Fabrikate für dasselbe Profil im selben Projekt gehen nicht. Wird das gebraucht, folgt der erste Weg.
