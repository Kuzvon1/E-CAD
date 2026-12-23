# ADR 0066 – Die Seitenart bestimmt die Fachrichtung: Übersichtsplan, Fluidplan, Fließbild

Status: angenommen (M11-Planung, 2026-12-23; neue Seitenarten vom Anwender zu bestätigen)

## Kontext
Ein einpoliger Übersichtsplan zeigt dieselben Betriebsmittel wie der Stromlaufplan, eine Linie steht dort für viele Leiter. Fluid- und Rohrleitungen sind gar keine elektrischen Verbindungen. Netzliste, Verbindungsliste, Kontaktspiegel und Regelprüfung dürfen davon nichts merken. Bisher wertet `computePageGraph` jede Seite aus, auch die Seitenart `overview`.

| Option | Bewertung |
|---|---|
| Eigene Objektart für Linien | Routing, Knoten, Griffe, Mitführen beim Verschieben, Zwischenablage, Zeichnen und DXF müssten doppelt gebaut werden |
| Merkmal je Leitung | Gemischte Seiten möglich, aber jede Auswertung muss jede Leitung fragen; ein vergessenes Merkmal ergibt eine falsche Netzliste |
| Darstellungsart des Symbols entscheidet | Linien ohne Symbol bleiben ungeklärt |
| **Seitenart entscheidet** | Eine Prüfung je Seite an einer Stelle; keine gemischten Seiten |

## Entscheidung
- **Neue Seitenarten** `singleLine`, `fluid`, `process` (Contract `disciplines.ts`). Linien, Knoten und Unterbrechungsstellen bleiben dieselben Objekte.
- **`overview` bleibt elektrisch.** Vorhandene Projekte können dort Leitungen haben, die zur Netzliste zählen; eine Umdeutung änderte sie unbemerkt.
- **Netzberechnung lässt nicht elektrische Seiten ganz aus.** Alles daraus Abgeleitete (Verbindungen, Netzliste, SPS-Belegung, Verdrahtung, Klemmen- und Kabelplan) stimmt dadurch ohne weitere Änderung. Auswertungen, die Objekte direkt lesen, fragen `getPageDiscipline` oder `getElectricalObjectIds`.
- **Invarianten** beim Schreiben und Laden: Fluid- und Verfahrenssymbole nur auf ihren Seiten; dort und im Übersichtsplan keine Potenzialverbinder, Kabeldefinitionslinien, Klemmen-, Kanal- und Aderzuordnungen. Die Fachrichtung einer belegten Seite lässt sich nicht ändern.
- **Dasselbe Betriebsmittel:** Das Symbol im Übersichtsplan ist eine weitere Darstellung desselben `Device`, also gleiches Kennzeichen, gleicher Artikel, eine Zeile in der Stückliste. Ein Magnetventil hat die Spule im Stromlaufplan und das Ventil im Fluidplan.
- **Hauptdarstellung:** höchstens eine, wie bisher. Liegt sie auf einer nicht elektrischen Seite und kommt eine elektrische Hauptfunktion dazu, geht die Rolle an diese über. So kann man mit dem Übersichtsplan beginnen.
- **Querverweis:** Das Symbol im Übersichtsplan zeigt auf die elektrische Hauptdarstellung. Umgekehrt nennen Navigator und Eigenschaftenfenster den Übersichtsplan; am elektrischen Symbol und im Kontaktspiegel erscheint er nicht. Unterbrechungsstellen verweisen nur innerhalb derselben Fachrichtung.
- **Anzahl der Leiter** im Übersichtsplan zeigen eigene Zeichen auf der Linie (Schrägstriche), keine neue Eigenschaft.
- **Artikelregeln** (`article.*`) sehen alle Fachrichtungen (Nachtrag T6): Auch ein Gerät, das nur im Fluid-, Fließbild- oder Übersichtsplan steht, kommt in die Stückliste und braucht einen Artikel.

## Folgen
- Übersichtsplan und Stromlaufplan werden nicht gegeneinander geprüft: Eine Linie von `-Q1` nach `-M1` im Übersichtsplan sagt nichts über die Verdrahtung.
- Fluid- und Rohrleitungen haben keine Netze, keine Stückliste nach Länge und keine Druck- oder Durchflussrechnung.
- Nachweis: Ein Projekt mit und ohne solche Seiten ergibt bytegleiche Netzliste, Verbindungsliste und Kontaktspiegel (Eigenschaftstest).
