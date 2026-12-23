# ADR 0058 – Regelprüfung: gespeicherte Einstellungen, Ausnahmen, Norm-Hinweise

Status: angenommen (M10-Planung, 2026-12-23)

## Kontext
Seit M3 sind 49 Regeln entstanden, einstellbar nur über Aufrufoptionen (ADR 0022). M10 verlangt eine vollständige Prüfung mit Norm-Checks. ADR 0022 sah Einstellungen und Ausnahmen in `ProjectSettings` vor.

## Entscheidung
- **Einstellungen** in `ProjectSettings.ruleCheck`: je Regel nur die Abweichung (an/aus, Schwere), dazu die kleinste Schrifthöhe. Die Schwere wirkt wie im Nachtrag zu ADR 0022.
- **Ausnahmen** sind eine eigene Entität `ruleException` statt einer Liste in den Einstellungen: Sie werden viele, und beim Zusammenführen (ADR 0061) wäre eine gemeinsame Liste ständig ein Konflikt.
- Eine Ausnahme gilt für **einen Befund**, braucht eine Begründung und merkt sich dessen Parameter. Wird aus „L1 gegen N“ am selben Objekt „L1 gegen PE“, erscheint der Befund wieder. Auch Umbenennen löst das aus; lieber einmal zu viel gefragt als ein Fehler verdeckt.
- Ausgenommene Befunde bleiben im Fenster unter „Ausgenommen“ sichtbar, mit Begründung und Name. Der Zähler nennt sie getrennt.
- **20 neue Codes** (`QualityRuleCodes`), davon neun `norm.*` und `custom.rule`. Neue Ziele `page` und `project`.
- **Norm-Regeln** sind in eigenen Worten und vereinfacht umgesetzt. Die Oberfläche nennt die Norm als Quelle, ohne Abschnittsnummern. Nie `error`; fachlich Unsicheres ist `info`. Am Ergebnis steht fest: „Kein Befund heißt nicht, dass die Norm eingehalten ist.“
- **Ablauf** bleibt auf Befehl. Vor Freigabe einer Revision und nach dem Zusammenführen läuft die Prüfung von selbst; sie sperrt nichts, zeigt aber offene Fehler vor dem Bestätigen.

## Folgen
- `runRuleCheck` bleibt rein und unverändert aufrufbar; `evaluateRules` legt Einstellungen, eigene Regeln und Ausnahmen darum.
- Nicht enthalten, weil Daten fehlen: Querschnitt gegen Absicherung, Summenströme, Wärme, Kontaktbestückung.
- Neue Regeln melden in alten Projekten neue Befunde. Rein stilistische sind deshalb ab Werk aus.

## Nachtrag (Review M10 W5, 2026-12-23)
Die gemerkten Parameter enthalten auch die wirksame Schwere (`exceptionSeverity`) und bei Stromlauf-, Schrank- und eigenen Regeln einen Fingerabdruck der beteiligten Daten (`exceptionFacts`, etwa Potenzialart, Spannung, Farbe, Querschnitt, Regelinhalt). Wird ein ausgenommener Befund gefährlicher oder ändert der Anwender die Schwere in den Einstellungen, erscheint er wieder.
