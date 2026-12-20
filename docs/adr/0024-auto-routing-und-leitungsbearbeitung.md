# ADR 0024 – Auto-Routing und Leitungsbearbeitung

Status: angenommen (M3, 2026-12-20)

## Kontext
M3: „Leitungsziehen mit Auto-Routing, Knoten, Abzweige, Anschlusspunktfang.“ Der Anwender erwartet Bedienung wie in professionellen Elektro-CAD-Programmen: Klick auf Anschluss, Leitung folgt orthogonal der Maus, Klick auf Ziel; Abzweig durch Klick auf eine Leitung; Leitungen bleiben beim Verschieben von Symbolen verbunden. `@ecad/core` hat keine Fremdabhängigkeiten (ADR 0011). Die Vorschau muss je Mausbewegung im Frame-Budget bleiben.

## Entscheidung
**Routing** (`packages/core/src/routing/`, Contract `routing.ts`):
- Eigene **A*-Suche auf dem Seitenraster** mit Kosten = Länge + Knickstrafe + Kreuzungsstrafe, Hindernisse = Grafik-Hüllkörper von Symbolinstanzen und Verbindern (mit Abstand), kollineares Überdecken vorhandener Leitungen verboten, Kreuzen erlaubt. Suchbereich = Box von Start/Ziel plus Rand; Budget `maxSearchNodes`, danach **Ausweichlösung** L-/Z-Form. Erstes/letztes Segment hält die Abgangsrichtung des Ankers ein; liegt ein Anschluss neben dem Raster, entsteht ein kurzer Stummel bis zur nächsten Rasterlinie.
- Rein und deterministisch, kennt kein Dokumentmodell (`buildRouteRequest` sammelt Hindernisse über PageQueries). Budget p95 ≤ 8 ms je Route auf A3 mit 300 Symbolen/500 Leitungen.
- Kein Fremdpaket: Lizenzfrage und Abhängigkeit in core entfallen; der Algorithmus ist öffentlich beschrieben (Hart/Nilsson/Raphael 1968) und in ~400 Zeilen testbar.

**Bearbeitung**:
- Werkzeug „Leitung“: Start an Anschluss/Knoten/Verbinder/Leitung (Abzweig) oder freiem Punkt, Vorschau mit Auto-Routing; Klick setzt optional Zwischenpunkte (dann `manual`), Ziel beendet, Esc bricht ab, Rechtsklick/Doppelklick beendet frei. Mehrfachleitung (z. B. drei Phasen parallel) als ein Befehl `drawWires`.
- Fangreihenfolge `connection` > `junction` > `wire` > übrige (wireModel.ts).
- Routing-Modus je Leitung: `auto` (bei Verschieben verankerter Objekte neu routen) oder `manual` (Knickpunkte bleiben, Gummiband `adjustRoute` ergänzt höchstens zwei Knicke). Manuelles Bearbeiten (Segment ziehen, Knickpunkte setzen) schaltet auf `manual`; „Neu routen“ zurück auf `auto`.
- Die bestehenden M1/M2-Befehle führen Leitungen mit (Pflichtenliste `WireConsistencyAffectedCommands` in `wiringEditing.ts`): Verschieben/Transformieren, Löschen (Enden werden frei, verwaiste Knoten verschwinden), Zwischenablage (interne Anker umgesetzt, externe frei, Nummern geleert), Projektsymbol-Aktualisierung (entfallene Anschlüsse → freie Enden).
- Jede Bearbeitung ist ein Command, ein Undo-Schritt.

## Folgen
- Auto-Routing ist „gut genug“ für Schaltpläne mit Rasterlogik, kein Leiterplatten-Router; schwierige Fälle löst der Anwender mit Zwischenpunkten.
- Verschieben großer Auswahlen mit vielen `auto`-Leitungen routet viele Leitungen; Budget wird im Benchmark (T2/T1b) gemessen, bei Bedarf wird während des Ziehens nur gummibandartig nachgeführt und erst beim Loslassen geroutet.
