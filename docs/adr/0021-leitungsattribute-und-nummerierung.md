# ADR 0021 – Leitungsattribute und Leitungsnummerierung

Status: angenommen (M3, 2026-12-20) – Speicherform der Attribute (Querschnitt als Zahl, Farbe als Kürzel) wird dem Anwender mit dem Leitungsmodell zur Bestätigung vorgelegt.

## Kontext
M3: „Leitungsattribute: Querschnitt, Farbe, Leitungsnummer, automatische Nummerierung.“ Nummerierungsschemata sind in der Praxis verschieden: fortlaufend, je Seite, nach Seite und Spalte, Potenziale mit ihrem Namen (L1, N, PE). Leitungsnummern stehen auf Plan, Aderendhülsen-Beschriftung und Verdrahtungsliste (M8) und dürfen sich nicht unbemerkt ändern. Für Auswertungen (Kanalfüllgrad M8, Querschnitt vs. Absicherung M10) braucht der Querschnitt einen Zahlenwert.

## Entscheidung
**Attribute** (`WireAttributes`, an jeder gezeichneten Leitung, ADR 0018):
- **Querschnitt** als Ganzzahl in **1/1000 mm²** (1,5 mm² = 1500) oder `null`. Ganzzahl wie alle gespeicherten Werte (ADR 0008); Vorschlagsliste `WireCrossSectionPresets`, AWG nur als spätere Anzeige.
- **Farbe** als Zwei-Buchstaben-Kürzel nach IEC 60757 (öffentliche Kennzeichnung), zweifarbig verkettet (`GNYE`) oder `null`. Anzeige in Aderfarbe ist eine Ansichtsoption (`SceneContext.wireColors`), Standard Layerfarbe.
- **Nummer** als Text (≤ 32 Zeichen) plus **Herkunft** `none`/`auto`/`manual`. Manuell eingegebene Nummern überschreibt nur ein ausdrückliches „alle ersetzen“.
- Vorgaben aus Potenzialdefinition und Projekteinstellung werden beim Zeichnen übernommen bzw. angezeigt, nicht nachträglich automatisch geändert.

**Nummerierung** (`WireNumberingSettings` in `ProjectSettings.wires`, Befehl `numberWires`):
- Modus `perNet` (Standard: alle Leitungen eines Netzes gleiche Nummer) oder `perWire`.
- **Vorlage** mit Platzhaltern `{counter}` (Pflicht), `{pageNumber}`, `{page}`, `{column}`, `{row}` (Feldeinteilung des Rahmens am Bezugspunkt, M1-Rahmenraster), `{potential}`. Der Zähler läuft **je unterschiedlichem Wert der übrigen Platzhalter**; damit sind „fortlaufend“ (`{counter}`), „je Seite“ (`{pageNumber}.{counter}`) und „Seite/Spalte“ (`{pageNumber}.{column}.{counter}`) ohne weitere Einstellung abbildbar. Mindeststellen und Startwert einstellbar.
- Netze mit Potenzialdefinition erhalten standardmäßig den **Potenzialnamen** (`potentialNets: 'potentialName'`).
- **Reihenfolge** deterministisch nach Bezugspunkt (Seitenbaum, dann x, dann y – spaltenweise wie Strompfade), kollisionsfrei gegenüber nicht ersetzten Nummern.
- **Wann**: nur auf ausdrücklichen Befehl (Projekt, Seiten, Auswahl; Ersetzen `none`/`auto`/`all`). `numberOnDraw` ist wählbar, Standard aus, weil Netze beim Weiterzeichnen zusammenwachsen. Nummern ändern sich nie „von selbst“ (wie BMK, ADR 0016); Widersprüche (ein Netz mit zwei Nummern nach dem Verbinden, gleiche Nummer in zwei Netzen) meldet die Regelprüfung.
- Format/Prüfung der Vorlage in rules/ (standards-expert: `formatWireNumber`, `validateWireNumberTemplate`), Vergabe und Reihenfolge in core.
- Spätere Erweiterungen additiv: Nummer aus Pfadnummer (M4-Pfadraster), Beschriftung mit Querschnitt/Farbe am Plan, Kabelader statt Einzelader (M5).

## Folgen
- Einstellungen liegen in `ProjectSettings.wires` (Migration 4 trägt Standardwerte ein).
- Nummern sind Projektdaten (undo-fähig, persistiert, im Netzlisten-Export enthalten), Netznamen nicht.
