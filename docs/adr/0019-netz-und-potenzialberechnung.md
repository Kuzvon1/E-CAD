# ADR 0019 – Netz- und Potenzialberechnung

Status: angenommen (M3, 2026-12-20)

## Kontext
ARCHITECTURE.md: „Netzliste, Querverweise, Regelprüfung: reine Funktionen auf einem Modellschnappschuss, in Worker ausführbar; inkrementell.“ M3 braucht (a) Netze für Netzliste, Hervorhebung und Regelprüfung, (b) Potenzialverfolgung über Seiten und über Betriebsmittel hinweg (L1 hinter Sicherung und Schütz ist weiterhin L1), (c) Kurzschlusserkennung. Das Modell lebt im Renderer (ADR 0013); Berechnungen dürfen die Bedienung nicht spürbar bremsen. Projekte erreichen in M12 500+ Seiten.

Fragen:
1. Was ist ein Netz, was ein Potenzial?
2. Wie kennt core die elektrische Bedeutung von Anschlüssen (Klemme: beide Seiten gleich; Kontakt: Potenzial geht durch)?
3. Vollständig oder inkrementell rechnen? Speichern?

## Entscheidung
**1. Zwei Ebenen.**
- **Netz** = galvanisch verbunden: Zusammenhangskomponente über Leitungen, Knoten, Verbinder, gleichnamige Unterbrechungsstellen, gleiche Potenzialdefinition und Brücken im Symbol (`bridgedConnections`). Ein Netz zählt nur mit mindestens einer Leitung oder einem Verbinder; Anschlüsse ohne Verbindung sind „offen“. Grundlage der Netzliste.
- **Potenzial** = Potenzialdefinitionen eines Netzes: **direkt** über Potenzialverbinder und **weitergegeben** über Potenzialdurchgänge der Symbole (`potentialPaths`: Schaltglieder, Sicherungen, Schutzschalter, Überlastauslöser) – unabhängig von der Schaltstellung. Spulen, Motoren, Leuchten, Umformer geben nichts weiter. Kurzschluss = zwei direkte Definitionen in einem Netz (Fehler). Mehrere weitergegebene Potenziale (z. B. Sternpunkt hinter Stern- und Dreieckschütz) sind fachlich normal, wenn die Schütze verriegelt sind, und werden nur als Hinweis gemeldet.

**2. Elektrische Bedeutung im Symbol, Standard aus der Funktion.** Zwei optionale Felder an `SymbolDefinition` (`SymbolConnectivityFields`, additiv, `formatVersion` bleibt 1): `bridgedConnections` (Gruppen) und `potentialPaths` (Paare). Fehlen sie, liefert rules/ einen Standard (`resolveBridgedConnections`: Klemmenfunktionen → alle Anschlüsse eine Gruppe; `resolvePotentialPaths`: für Schaltglieder/Schutzorgane Paare aus Anschlüssen `up`/`down` auf gleicher x-Position, Wechsler gemeinsamer Anschluss mit beiden anderen). Auswertungen nutzen nur diese Funktionen (Muster wie `resolveContactKind`, ADR 0014 Nachtrag). Der symbol-librarian prüft per Test für jedes Symbol der Bibliothek, dass der Standard stimmt, und setzt sonst die Felder ausdrücklich. Validierung: IDs existieren, keine ID in zwei Gruppen, keine Selbstpaare.

**3. Vollständig, mit seitenweisem Zwischenspeicher, nie gespeichert.**
- `computeConnectivity(state)`: Union-Find über alle Seiten, O(n·α(n)), rein. Referenz für alle Tests.
- `createConnectivityEngine`: hält je Seite die lokalen Komponenten; ein ChangeSet verwirft nur betroffene Seiten (Seitenobjekte der Seite, Projektsymbole/Potenziale → alle Seiten mit Verwendung). Die seitenübergreifende Zusammenführung über Namen und die Potenzialweitergabe (Breitensuche über Netze) laufen bei jeder Abfrage neu – sie arbeiten auf Netzen, nicht auf Objekten, und sind klein. Abfrage faul (`get()`).
- Property-Test: Engine-Ergebnis = vollständige Berechnung nach jeder Änderung zufälliger ChangeSet-Folgen; Invarianten „jeder Anschluss in höchstens einem Netz“, „jede Leitung in genau einem Netz“.
- Budget: 100 Seiten × 100 Leitungen × 50 Symbole vollständig ≤ 150 ms, inkrementell ≤ 10 ms (Median, Benchmark-Test). Ein Worker wird erst eingeführt, wenn die Messung in M12 es verlangt (Eingaben sind strukturiert klonbar).
- Netze, Netznamen, Potenziale werden nie in der Datei gespeichert (CLAUDE.md: aus dem Modell berechnen).

**Netznamen** (deterministisch, unabhängig von IDs): Potenzialname(n) → kleinste Unterbrechungsstellen-Bezeichnung → `~` + kleinster Knotenschlüssel der Netzliste. Leitungsnummern gehen nicht ein, damit Nummerieren die Netzliste nicht umbenennt.

## Folgen
- Die Netzliste bleibt bei reinem Verschieben, Umnummerieren von IDs und Speichern/Laden gleich.
- Neue Symbolfelder erfordern die ladetolerante Regel für Bibliotheksdateien (ADR 0023), sonst lehnen ältere Programmstände neue Bibliotheken ab.
- M4 (Querverweise) und M5 (Verbindungsliste, Klemmenplan) nutzen dasselbe Verbindungsmodell; M5 ergänzt Kabeladern und Verbindungsreihenfolge an Knoten.
- Potenzialweitergabe über Klemmen ist durch `bridgedConnections` bereits abgedeckt (gleiches Netz).


## Nachtrag M3 (Orchestrator, 2026-12-20): Richtung der Potenzialweitergabe
Potenzialdurchgänge sind gerichtet. Ein Paar `[Quelle, Ziel]` gibt ein Potenzial nur von der Quelle
zum Ziel weiter; die Standardwerte aus `resolvePotentialPaths` liefern immer `[oben (up), unten (down)]`,
auch bei Wechslern mit der Wurzel unten. Begründung: Bei ungerichteter Weitergabe trügen beim Wendeschütz
die Einspeisenetze selbst Mischpotenziale (L1+L3); gerichtet entspricht dem Stromlaufplan (Energiefluss
von oben nach unten) und meldet `net.potentialsMerged` nur dort, wo Außenleiter tatsächlich zusammenlaufen
(Sternpunkt, Phasentausch hinter Wendeschützen).

## Nachtrag M3 (Orchestrator, 2026-12-20): Klemmen je Spalte, Strommesser
Abweichend von „Klemmenfunktionen → alle Anschlüsse eine Gruppe“ bildet eine Klemme mit mindestens zwei Spalten aus Ober- und Unterseite (Doppelstockklemme) je Spalte eine eigene Gruppe; sonst würde eine Brücke über beide Ebenen falsche Kurzschlüsse melden. `meter.a` (Strommesser in Reihe) gibt das Potenzial ausdrücklich weiter (`potentialPaths`), ohne Brücke. Netze mit direktem N/PE/PEN/0 V und weitergegebenem L/DC+ werden als Warnung `net.potentialsMerged` gemeldet (Kurzschluss bei geschlossenem Schaltglied).

