# ADR 0030 – Punkt-zu-Punkt-Verbindungen ableiten, Seiten intern/extern, Kabelseiten

Status: angenommen (M5-Planung, 2026-12-20)

## Kontext
Netze (ADR 0019) sagen, was galvanisch zusammenhängt, nicht wer mit wem verdrahtet ist. Klemmenplan (Ziel innen/außen je Klemme), Kabelplan (Ader von – nach) und Verbindungsliste brauchen Punkt-zu-Punkt-Verbindungen. ARCHITECTURE.md führte „Verbindungsreihenfolge an Knoten“ als offene Entscheidung für M5.

## Entscheidung
**Leitungskomponenten.** Leitungen, die über Knoten und gepaarte Unterbrechungsstellen (gleiche Bezeichnung, seitenübergreifend) zusammenhängen, bilden eine Komponente. Symbolanschlüsse, Potenzialverbinder und offene Enden sind Endpunkte, keine Durchgänge. Symbolinterne Brücken, Leistenzuordnungen und Steckverbindungen verbinden Komponenten NICHT – sie sind Teil des Betriebsmittels, keine Verdrahtung. Potenzialverbinder sind bewusst Endpunkte (Ziel „L1“), sonst entstünden seitenübergreifend Ketten über das ganze Potenzial.

**Verbindungen.** Zwei Endpunkte → eine Verbindung. Mehr als zwei → Kette in Tiefensuche über den gezeichneten Leitungsbaum (Start am kleinsten Endpunkt nach Sortierschlüssel, Nachbarn in Schlüsselreihenfolge); je zwei aufeinanderfolgende Endpunkte bilden eine Verbindung. Kreisschließende Leitungen werden gemeldet und übersprungen. Komponenten mit einem Endpunkt sind „Stichleitungen“ (gemeldet). Brücken einer Leiste ergeben je benachbartem Paar (Leistenreihenfolge) eine Verbindung der Art `bridge`. Attribute: Nummer, Farbe, Querschnitt aus den Pfadleitungen (erster nicht leerer Wert), sonst aus der Ader. Eine einstellbare Verdrahtungsreihenfolge (Richtung am Knoten, Montagefolge) folgt mit der Verdrahtungsliste in M8; der Standard hier ist deterministisch und unabhängig von IDs.

**Richtung.** `from` = Endpunkt mit dem kleineren Sortierschlüssel (natürliche Sortierung des Berichtstexts, z. B. `-K1:13` vor `-X3:2`), Potenzialverbinder und offene Enden immer `to`. Damit hängt die Verbindungsliste nicht von der Zeichenrichtung ab.

**Seite intern/extern im Klemmenplan** (`ClassifyTerminalSide`, rules/, standards-expert prüft): je Verbindung an einer Klemme (1) über Kabelader → extern; (2) Ziel-Betriebsmittel an anderem Ort (+) als die Leiste → extern; (3) sonst intern (auch Potenzialverbinder). Keine gespeicherte Seitenangabe je Klemme in M5 (bei Bedarf später additiv als Überschreibung).

**Kabelseiten A/B im Kabelplan.** Je Ader-Verbindung ist Seite A (1) der Endpunkt, dessen Betriebsmittel am Ort (+) des Kabels steht, wenn genau einer das tut; sonst (2) der Endpunkt an einer Leiste (Klemme/Pin), wenn genau einer das ist; sonst (3) der mit dem kleineren Sortierschlüssel. Üblich: Kabel im Ort des Schaltschranks → Seite A = Schrankklemme. Ort A/B des Kabels = häufigster Ort (+) der Seite-A- bzw. Seite-B-Ziele (bei Gleichstand natürlich kleinster). Adern ohne Verbindung sind Reserve.

**Referenztexte.** Ziele als Anschlussreferenz mit Kennzeichenmodus `differing` relativ zur Struktur der Leiste bzw. des Kabels (`-K1:13`, `+M1-M1:U1`), Leistenanschlüsse als Klemmenreferenz (`-X2:1`), Pfadreferenzen relativ zur selben Struktur (`/2.4`, ADR 0025). In der Verbindungsliste relativ zur Struktur der Seite der Verbindung.

## Folgen
- `computeConnections` (core, rein, auf Anforderung; Budget wie Netze). Keine Speicherung, keine inkrementelle Engine in M5 (Berichte und Regelprüfung rechnen auf Befehl).
- Abnahme-Beispielprojekt verwendet nur Leitungen Anschluss–Anschluss bzw. Anschluss–Verbinder, damit die handgeschriebenen Golden-Dateien nicht von der Kettenregel abhängen; die Kettenregel wird in core mit eigenen Tabellenfällen getestet.
- Verdrahtungsliste mit Montagefolge (M8) kann die Kettenregel ersetzen, ohne Datenformat.
