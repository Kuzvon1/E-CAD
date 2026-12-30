# ADR 0091 – Freie Kontakte im Kontaktspiegel, Prüfregeln zu Funktionen

Status: angenommen (M14-Planung, 2026-12-30)

## Kontext
ADR 0027 sah freie Kontakte als spätere Erweiterung vor. Der Spiegel wird aus Darstellungen gebaut, die Querverweis-Engine rechnet nur bei Änderungen an Seitenobjekten neu.

## Entscheidung
**Kontaktspiegel**
- Projekteinstellung `crossReferences.contactMirrorFreeContacts`, Vorgabe aus, für alte und neue Projekte. Nur in der Darstellung „Tabelle“.
- Freie Kontakte stehen je Spalte hinter den gezeichneten, mit Bezeichnung und Strich statt Seitenangabe: `33 34 –`. Bezeichnungen erscheinen auch, wenn sie für gezeichnete Kontakte abgeschaltet sind, sonst stünde dort nichts.
- Eigenes Feld `ContactMirror.free` ohne Ziel. Damit entsteht kein Klickbereich und kein toter Verweis (wichtig für M15, PDF mit Sprüngen).
- Gibt es nur freie Kontakte, erscheint der Spiegel trotzdem. Ein halb belegter Wechsler gilt als belegt.
- Die Engine rechnet zusätzlich neu, nur bei eingeschalteter Einstellung: Zuordnung geändert → dieses Gerät; Artikel oder aktive Variante geändert → alles.

**Regeln** (`ArticleFunctionRuleCodes`, Kategorie `article`)

| Regel | Schwere | Fall |
|---|---|---|
| `article.contactsExceeded` | Warnung | mehr Kontakte gezeichnet als vorhanden |
| `article.connectionNameUnknown` | Warnung | Name gibt es nicht, passender Kontakt ist frei |
| `article.contactKindMismatch` | Warnung | 21/22 als Schließer gezeichnet |
| `article.duplicateConnectionName` | Warnung | Schütz und Block tragen beide 13/14 |
| `article.withoutFunctions` | Hinweis, ab Werk aus | zugeordneter Artikel ohne Angabe |

- Die vierte steht nicht in der Tabelle der Vorgabe, aber in ihrem Text (14.4).
- Ist der Vorrat unvollständig, schweigen die ersten beiden (ADR 0086).
- Die Vorgabe zeigt 43/44 bei 13/14 und 21/22 am Artikel als „Name gibt es nicht“. Ist 13/14 dort schon gezeichnet, meldet das Programm „mehr als vorhanden“, weil dann der Kontakt fehlt und nicht nur der Name falsch ist.
- `article.withoutFunctions` meldet je Artikel einmal, nur für Artikel an Betriebsmitteln.

## Folgen
- Projekte ohne Funktionen sehen gleich aus und melden nichts Neues.
- Alle Regeln teilen sich eine Rechnung je Prüflauf (`ComputeAllOccupancies`).

## Nachtrag aus der Umsetzung (2026-12-30)
**Kontaktspiegel**
- Freie Wechsler stehen zuletzt, ab der ersten Zeile, die in beiden Spalten leer ist. So bleiben Schließer- und Öffnerteil in einer Zeile; bei ungleich langen Spalten entsteht davor eine Lücke.
- Steht die Hauptdarstellung nicht auf einer elektrischen Seite, zeigt der Spiegel keine freien Kontakte. Die Belegung zählt nur elektrische Seiten, sonst stünde dort jeder Kontakt als frei.
- „Artikel geändert → alles“ gilt nur für Angaben, von denen der Vorrat abhängt: Funktionen, Zubehör, Einheit, Hersteller, Bestellnummer. Preis oder Bezeichnung lösen nichts aus. Ein neuer oder gelöschter Artikel zählt nur, wenn er Funktionen hat.
- Das Häkchen ist nur in der Darstellung „Tabelle“ bedienbar; der Wert bleibt erhalten.

**Regeln**
- `article.contactKindMismatch` schweigt, wenn auf keiner Seite ein Kontakt steht (Zeitrelaisspule, am Artikel allgemein „Spule“), und wenn bei gleicher Funktionsart nur eine Seite die Kontaktart nennt (Schutzschalter ohne Angabe). Beides ist kein Widerspruch.
- `article.duplicateConnectionName` nennt die Namen eines Kontakts zusammen (`13/14`), eine Meldung je Kontakt.
- Fehlt Zubehör im Projekt, gilt der Vorrat als unvollständig (Nachtrag in ADR 0086).
