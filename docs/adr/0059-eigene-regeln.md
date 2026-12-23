# ADR 0059 – Eigene Regeln: deklarativ, ohne Programmcode

Status: angenommen (M10-Planung, 2026-12-23)

## Kontext
Anwender wollen Werksvorgaben prüfen („Jeder Motor braucht einen Funktionstext“). Projektdateien kommen auch von Fremden; ihr Inhalt darf nichts ausführen und das Programm nicht anhalten.

Optionen: (1) Skript, (2) Ausdruckssprache, (3) Formular aus Objektart, Bedingungen, Schwere, Text.

## Entscheidung
- **Option 3.** Eine Regel meldet jedes Objekt einer Art, auf das alle bzw. eine der höchstens zehn Bedingungen zutrifft. Felder und Operatoren sind feste Listen (`CustomRuleFields`, `CustomRuleOperators`). Skripte bleiben der Plugin-API (M11) vorbehalten.
- **Keine regulären Ausdrücke.** Muster wie `(a+)+$` können ein Programm minutenlang anhalten. Stattdessen eigene Platzhalter `*`, `?`, `#` (Ziffer), `@` (Buchstabe), verglichen ohne verschachtelten Rücksprung, höchstens Textlänge × Musterlänge Schritte. Ein Muster wird nie an `RegExp` übergeben.
- **Grenzen** je Projekt, Regel und Prüflauf (`RuleConfigLimits`). Wird eine erreicht, nennt das Fenster die Regel als „nicht vollständig geprüft“; sie gilt nie still als bestanden.
- Meldungstexte sind reiner Text mit Platzhaltern, nie HTML.
- **Austausch** als `*.ecadrules.json` ohne Ausnahmen. Import mit Vorschau; gleichnamige Regeln werden ersetzt, keine gelöscht.
- Alle eigenen Regeln teilen den Code `custom.rule`; `RuleMessage.customRule` nennt Regel und Text. So bleibt die Liste der Codes geschlossen, der Schlüssel enthält zusätzlich die Regel-ID.

## Folgen
- Beziehungen zwischen Objekten („Schütz ohne Hilfskontakt im selben Schrank“) lassen sich nicht ausdrücken.
- Neue Felder sind additiv; umbenannt werden sie nie.

## Nachtrag (Review M10 W6, 2026-12-23)
Das Rechenbudget zählt bei jedem Textvergleich die Textlänge (`maxPatternSteps`, 20 Mio. Zeichen je Lauf), dazu Bedingungen und Treffer. Eingesetzte Werte und Meldungen werden gekürzt. Der schlimmste erlaubte Fall blieb in der Messung unter einer Sekunde.
