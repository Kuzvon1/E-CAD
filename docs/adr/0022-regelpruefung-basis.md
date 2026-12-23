# ADR 0022 – Regelprüfung (Basis): Meldungsformat und Ablauf

Status: angenommen (M3, 2026-12-20)

## Kontext
M3: „Regelprüfung (Basis): offene Anschlüsse, Kurzschluss zwischen Potenzialen, Doppel-BMK.“ M10 verlangt eine vollständige Regelprüfung mit 20+ Fehlerfällen und eigenen Regeln. Der standards-expert besitzt `packages/core/src/rules` und soll Regeln in eigenen Worten umsetzen, Unsicheres als Hinweis.

## Entscheidung
- **Reine Funktion** `runRuleCheck({ state, connectivity, formatDevice }, options)` in `packages/core/src/rules/check/` (eine Datei je Regel, Tabelle `RuleDefinitions` mit Kategorie, Standard-Schwere, standardmäßig aktiv). Ergebnis wird nicht gespeichert.
- **Meldung** (`RuleMessage`, Contract `ruleCheck.ts`): stabiler `code` (z. B. `net.shortCircuit`, nur ergänzen), `severity` (`error`/`warning`/`info`), i18n-Schlüssel `ruleCheck.<code>` mit Parametern, `targets` (Seitenobjekt mit optionalem Anschluss/Punkt, Betriebsmittel, Potenzial) für die Navigation, stabiler `key` (Grundlage für Unterdrückung in M10).
- **Basisregeln M3** (17 Codes): offene Anschlüsse, offene Leitungsenden, Leitung über fremdem Anker, Überdeckung, schräge Segmente, Kreuzungsknoten ohne Punkt, Kurzschluss, zusammengeführte Potenziale, Netz ohne Anschluss, Unterbrechungsstelle ohne Gegenstück, unbenutztes Potenzial, Doppel-BMK (gleicher Produktcode über Strukturen; exakt gleiche Kennzeichen verhindert das Modell, ADR 0016), fehlendes Kennzeichen, doppelte Anschlussbezeichnung am Betriebsmittel, uneinheitliche und doppelte Leitungsnummern, Anschluss neben dem Seitenraster.
- **Ablauf in der App**: auf Befehl („Projekt prüfen“), Ergebnis im Meldungsfenster, Doppelklick springt zur Stelle (Seite öffnen, zentrieren, auswählen, `OverlayState.ruleMarker`). Keine Live-Prüfung in M3 (Kosten, Ablenkung); offene Enden können zusätzlich live im Overlay markiert werden (`openEndMarkers`, billig aus dem Verbindungsmodell).
- Einstellungen (Regel an/aus, Schwere) in M3 nur als Aufrufoptionen, nicht persistiert; Persistenz und Ausnahmen folgen in M10 additiv in `ProjectSettings`.

## Folgen
- M10 erweitert Tabelle und Codes, ohne das Format zu ändern.
- Jede Regel hat mindestens einen positiven und einen negativen Testfall; die drei Testschaltungen erzeugen ohne Eingriff keine `error`-Meldung (Abnahme).

## Nachtrag (M3-Review, 2026-12-20): Schwere-Option und befundspezifische Schwere
- Eine Regel kann je Befund eine fachliche Schwere setzen (z. B. `net.shortCircuit` als Warnung bei Schutzleiterverbindung PE/0 V, `net.potentialsMerged` als Warnung bei Kurzschluss über ein Schaltglied).
- Die Aufrufoption `severity` wirkt nur, wenn sie vom Standard der Regel (`RuleDefinitions`) abweicht; dann gilt sie für alle Befunde der Regel. Eine Option gleich dem Standard ändert nichts, die befundspezifische Schwere bleibt. Grund: Einstellungsoberflächen (M10) übergeben häufig den Standard mit; das darf fachliche Herabstufungen oder Hochstufungen nicht verdecken.

Hinweis (M10): Einstellungen liegen in `ProjectSettings.ruleCheck`, Ausnahmen in einer eigenen Entität (ADR 0058).
