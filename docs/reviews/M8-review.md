# Review M8 – Schaltschrank-Aufbau (2D)

Stand: 2026-12-22, Diff `8b4c9da..1469316` (T1–T10, 183 Dateien; HEAD bei Beginn und Ende `1469316`). Der Reviewer-Agent hat nur gelesen und Verdachtsfälle mit Wegwerftests im Temp-Verzeichnis geprüft. Grundlage: `docs/plans/M8.md`, ADR 0045–0050, `contracts/cabinet*.ts`, CLAUDE.md.

Auf `1469316` selbst ausgeführt: `pnpm typecheck` und `pnpm lint` grün; gezielt 28 Vitest-Dateien zum Schrank in core, db, render, reports, io und desktop (383 Tests) grün. Nicht ausgeführt: der gesamte Vitest-Lauf und E2E (auftragsgemäß).

## Ergebnis
**Nicht freigegeben.** Kritische Befunde (Datenverlust, Absturz) gibt es nicht. Sieben wichtige Befunde sind vorher zu beheben: Drei melden eine Lage als in Ordnung, die es nicht ist (W1–W3), einer zeigt den Füllgrad zu niedrig (W4), drei betreffen die vorgeschlagenen Potenzialketten (W5–W7).

Gut gelöst:
- Migration 9 ist additiv, die Startwerte sind eingefrorene Literale. v8→v9, v1→v9, Backup und die v9-Fixture sind getestet.
- Dieselben Prüffunktionen gelten beim Schreiben und beim Laden. Kaskaden hängen zentral am `ChangeBuilder`.
- Eine einzige Funktion (`layoutCabinetView`) liefert Hüllkörper, Trefferprüfung, Bildschirm und PDF.
- Verdrahtungs-, Beschriftungs- und Kanalliste werden gegen handgeschriebene Tabellen geprüft.

## Kritisch
Keine.

## Wichtig

- **W1 Ab dem 21. Partner bleibt ein kollidierendes Bauteil ohne Befund** (core, cabinet-layout; `packages/core/src/cabinet/check.ts:169`). `take` verwirft ein Paar, sobald **eines** der beiden Teile 20 Partner hat. Das andere Teil kann dabei noch gar keinen Befund haben. Nachgestellt:

  | Aufbau | Befunde | Teile ohne Befund |
  |---|---|---|
  | 25 schmale Bauteile auf einer Schiene, zu nah an den Kanälen darüber und darunter | 40 × `clearance` | T21 bis T25 |
  | ein großes Teil über 30 kleinen | 20 × `overlap` | T21 bis T30 |

  Auch die Vorschau (`checkCabinetPlacement`) schweigt zum Abstand bzw. zur Überdeckung des letzten Teils. Eine lange Reihe schmaler Geräte an einem Kanal ist der Normalfall.
  **Vorschlag:** Ein Paar nur verwerfen, wenn **beide** Teile die Grenze erreicht haben. Jedes betroffene Teil behält so mindestens einen Befund, und die Liste bleibt linear (höchstens 20 je Teil). In der Vorschau zählen nur die bewegten Teile. ADR 0048 anpassen, beide Fälle als Test.

- **W2 Beim Ziehen meldet das Fenster „Lage ohne Beanstandung“, ohne geprüft zu haben** (desktop, schematic-editor; `apps/desktop/src/renderer/cabinet/CabinetWindow.tsx:211-214` und `:254-267`).
  1. Einzelnes platziertes Bauteil: Die Vorschau verschiebt es nur längs seiner Schiene (`previewShift`), beim Loslassen gilt aber `dropTarget` mit Schienenwechsel und Fang. Nachgestellt: -K1 um 200 mm nach unten gezogen, Vorschau ohne Befund, abgelegt auf TS3, dort `overlap` als Fehler.
  2. Schiene, Kanal oder gemischte Auswahl: Die Befundliste ist fest leer, die Statuszeile zeigt trotzdem „Lage ohne Beanstandung“ und der Rahmen die Farbe für „in Ordnung“ (aus dem Code).

  Nach dem Loslassen erscheinen die Befunde richtig.
  **Vorschlag:** Für ein einzelnes Bauteil dieselbe Kombination `dropTarget` + `previewDrop` verwenden wie beim Ablegen. Für Schienen und Kanäle entweder wirklich prüfen oder einen neutralen Text ohne „ok“ zeigen. Test: Vorschau = Ergebnis nach dem Ablegen.

- **W3 Klemmenleiste mit teilweise fehlender Höhe oder Tiefe gilt als vollständig bemaßt** (core, cabinet-layout; `packages/core/src/cabinet/deviceSize.ts:90-91` und `:43-46`). Höhe und Tiefe sind der größte **bekannte** Wert; fehlende Werte einzelner Einträge werden nicht vermerkt. Nachgestellt: Dem Artikel der Doppelstockklemmen fehlen Höhe und Tiefe. -X3 ist dann 55 statt 68 mm hoch (bestimmt von der Trennplatte), `missing` ist leer, es gibt weder `sizeMissing` noch gestrichelte Darstellung noch „Tiefe unbekannt“. Eine Kollision mit den Klemmen bleibt unbemerkt.
  **Vorschlag:** Fehlt bei einer Klemme die Höhe bzw. Tiefe, die Achse in `missing` aufnehmen, für die Höhe mindestens das Ersatzmaß ansetzen. Fehlende Werte an Zubehör (Endwinkel, Platten) nicht melden, sonst entstehen viele Fehlalarme. Contract und ADR 0046 ergänzen.

- **W4 Füllgrad im Fenster und in „Projekt prüfen“ still zu niedrig** (desktop und core; `apps/desktop/src/renderer/cabinet/CabinetProperties.tsx:478-513`, `packages/core/src/rules/check/cabinetDuctOverfilled.ts:20`). Leitungen ohne Querschnitt oder mit einem Querschnitt über der Tabelle (ab 50 mm²) fehlen in der Summe. Das Modell zählt sie (`unknownDiameterCount`), das Fenster zeigt die Zahl nicht, die Regel schweigt. Nachgestellt ohne Querschnitte: KK3 mit 17 Leitungen, Füllgrad 0,0 %, nicht überschritten. Gerade die dicksten Leitungen fallen so heraus. Nur der Bericht nennt „n ohne Durchmesser“. Ebenso fehlen im Fenster die Leitungen nicht platzierter Geräte.
  **Vorschlag:** Im Fenster „mindestens x %“ und „n ohne Durchmesser“ anzeigen, dazu die Zahl der Leitungen ohne Weg. Bei der Regel einen Hinweis (info) ausgeben, wenn Leitungen ohne Durchmesser im Kanal liegen.

- **W5 Schutzleiter wird als Kette von Gerät zu Gerät vorgeschlagen** (core, cabinet-layout; `packages/core/src/cabinet/wiring.ts:402-406`). Die Kettenbildung beachtet die Art des Potenzials nicht. Nachgestellt mit einem Potenzial der Art `PE` an sieben Anschlüssen: sechs Zeilen `potentialLink` von Gerät zu Gerät. Fachlich ist das nicht vertretbar: Wird ein Gerät ausgebaut, verlieren alle folgenden den Schutzleiter. Üblich und in der Maschinensicherheit gefordert ist der sternförmige Anschluss an PE-Schiene oder PE-Klemme. „Reihenfolge vorgeschlagen“ reicht als Warnung nicht. Die Fixture deckt den Fall nicht auf, weil dort nur ein PE-Anschluss an einem Verbinder hängt.
  **Vorschlag:** `PE` und `PEN` nie verketten, sondern je Anschluss eine Zeile „nach PE“ ausgeben (wie `asDrawn`). Ein Stern zur PE-Klemme wäre später additiv. ADR 0049 ergänzen, Text der Einstellung anpassen, Test mit drei PE-Anschlüssen.

- **W6 Kette kann über einen zu kleinen Querschnitt führen** (core, cabinet-layout; `packages/core/src/cabinet/wiring.ts:408-418`). Jedes Kettenglied erhält den Querschnitt der Leitung am Ziel. In einer Kette fließt über ein Glied aber auch der Strom aller folgenden Anschlüsse. Nachgestellt mit gemischten Querschnitten an 0V: -K1:A2 (6 mm²) → -K2:A2 mit 0,75 mm², danach -K2:A2 → -X3:5.2 mit 6 mm². Bei L1 über mehrere Geräte verschiedener Größe entstünde ein unterdimensionierter Abgriff. Auch Durchmesser und Füllgrad werden dadurch zu klein.
  **Vorschlag:** Weil die Einspeisestelle unbekannt ist, für die ganze Kette den größten gezeichneten Querschnitt ansetzen. Alternativ nur Anschlüsse gleichen Querschnitts verketten. Sind die Querschnitte verschieden, das in der Bemerkung nennen. Test mit gemischten Querschnitten.

- **W7 Gezeichnete Leitungsnummern gehen in Verdrahtungs- und Beschriftungsliste verloren** (core, cabinet-layout; `packages/core/src/cabinet/wiring.ts:415` und `packages/core/src/cabinet/potentialChain.ts:44-63`; Folge in `packages/reports/src/cabinetReports.ts`, `wireLabels`). Aus n nummerierten Leitungen zum Potenzial werden n − 1 Kettenglieder mit der Nummer am Ziel. Nachgestellt: sieben Leitungen N1 bis N7 an 0V, N4 (erster Anschluss in Montagereihenfolge) fehlt in beiden Listen. Zusätzlich entfallen Leitungen, deren Anschluss in derselben Gruppe liegt: zwei Leitungen 101 und 102 vom selben Anschluss zu 0V ergeben nur 101, auch bei `asDrawn`, das „wie gezeichnet“ verspricht. Es fehlen also Schilder, und gezeichnete Leitungen verschwinden ohne Hinweis.
  **Vorschlag:** Bei `asDrawn` jede gezeichnete Verbindung ausgeben. Bei `chain` alle zugrunde liegenden Verbindungen in `connectionIndices` führen und abweichende Nummern in der Zeile bzw. als Warnzeile nennen; die Beschriftungsliste zählt sie mit. Tragen alle Leitungen eines Potenzials dieselbe Nummer, ändert sich nichts.

## Hinweise

**Datensicherheit und Modell**
- **N1 Migration 9, Laden und Speichern in Ordnung.** Tabellen und Indizes entsprechen ADR 0050. Fremdschlüssel sind verzögert, eindeutige Werte (auch der Ort über den Ausdrucksindex) werden vor dem Tausch freigegeben und sind getestet. Widersprüche zwischen Spalten und `data` werden abgelehnt, die Einstellung ist je Feld ladetolerant.
- **N2 Kaskaden, Undo und Zwischenablage in Ordnung.** Schrank, Fläche, Schiene, Betriebsmittel und Umwandlung in ein Kabel räumen die Platzierungen ab, ein Ort mit Schrank ist geschützt. Ansichten werden nur im selben Projekt eingefügt, sonst gemeldet. Zufallsfolgen (4 × 300 Schritte) prüfen Neuladen und Undo/Redo bytegleich.
- **N3 Projekteinstellungen speichern erzeugt einen leeren Undo-Schritt** (desktop; `App.tsx`, Vergleich mit `JSON.stringify`). Nach dem ersten Speichern der Einstellungen stehen die Felder in der Datei alphabetisch, der Dialog liefert sie in anderer Reihenfolge. Der Vergleich ist dann immer ungleich, und `setCabinetSettings` legt auch ohne Änderung einen Schritt an (beides nachgestellt, nicht in der laufenden Anwendung). Mit `canonicalJson` vergleichen.
- **N4 Grenzen im Dialog enger als im Modell** (desktop; `cabinetSettingsLogic.ts`). Zuschlag je Leitungsende höchstens 1 m statt 10 m, Ersatzmaße mindestens 1 mm statt 0,01 mm. Ein gültiger Wert außerhalb davon sperrt den ganzen Projektdialog.

**Verdrahtung und Berichte**
- **N5 „Einspeisung“ steht an jeder Zeile zum Potenzial** (reports; `table.ts`, `wiringRemark`). Bei `asDrawn` tragen alle Verbraucher an 0V diese Bemerkung, sonst auch ein einzelner Verbraucher. Neutral „nach Potenzial“ schreiben. Mit W5 beträfe es auch jeden PE-Anschluss, deshalb zusammen beheben.
- **N6 Drei Leitungen an einem Anschluss möglich.** ADR 0049 sagt höchstens zwei. Der Vertreter einer Gruppe kann aber schon gezeichnete Leitungen haben und bekommt zwei Kettenglieder dazu. Im ADR richtigstellen (aus dem Code, in der Fixture tritt es nicht auf).
- **N7 Einspeisung einer Kette ist nicht erkennbar.** Ab zwei Gruppen entfällt die Zeile „nach L1“. Kommt das Potenzial aus einem anderen Schrank, fehlt diese Leitung in beiden Listen. Als Grenze in ADR 0049 nennen.

**Ansicht**
- **N8 25 mm Rand reicht nicht immer** (core; `commands/cabinetSupport.ts`, `ViewMargin`). Jede Schiene mit eigenem Anfang oder eigener Länge ergibt eine weitere Maßkette. Nachgestellt auf A3: Drei verschiedene senkrechte Schienen ragen links 14 mm über den Zeichenbereich. Eine 850 mm hohe Platte mit drei verschiedenen Schienenlängen reicht mit der untersten Kette 5 mm ins Schriftfeld. Statt des festen Rands die Hüllkörper aus `layoutCabinetView` verwenden.
- **N9 Hüllkörper bei englischer Oberfläche in Ordnung.** `pageQueries` und Zwischenablage rechnen fest mit `de`. Nur das Dezimalzeichen unterscheidet sich, und beide Zeichen sind in der verwendeten Textmessung gleich breit (nachgemessen).
- **N10 Gleiche Kennzeichen** (core; `viewLayout.ts:124`). Bei Dopplung kommt nur die Anlage dazu. Zwei -K1 mit gleicher Anlage und verschiedenem Ort bleiben ununterscheidbar.
- **N11 Außenmaße des Gehäuses erscheinen nirgends im Plan.** Der Contract nennt sie „Angabe im Aufbauplan“, gezeichnet werden sie nicht. In der Überschrift ergänzen oder den Contract ändern.

**Bedienung**
- **N12 Esc im Eingabefeld schließt das ganze Fenster** (desktop; `Modal.tsx:33-41`, `CommitInput.tsx`). `Modal` fängt die Taste vor dem Feld ab. Der zugesagte Rückfall auf den alten Wert greift nicht, angefangene Eingaben sind weg. Das betrifft auch ältere Fenster, hier aber besonders viele Felder (aus dem Code).
- **N13 `pointercancel` fehlt** (`CabinetWindow.tsx:311-330`). Bricht das System eine Mausgeste ab, bleibt das Ziehen aktiv bis zum nächsten Klick.
- **N14 Texte vollständig.** de und en haben dieselben 2354 Schlüssel.

**Aktualisierung, Architektur, Rechtliches**
- **N15 Aktualisierung in Ordnung.** Ansicht, Trefferprüfung und Berichte haben je eine Abhängigkeitsliste mit Schrank-Entitäten, Artikel, Zuordnung, Leiste und Klemmentyp. Einstellungen und Struktur verwerfen alles. Undo läuft über denselben Weg. Das Fenster rechnet bei jedem neuen Zustand neu.
- **N16 Doppelte Logik** (`cabinetLogic.ts:252` gegen `rules/check/cabinetRules.ts`). `issueParams` bildet die Parameter der Regel nach. Heute stimmen beide überein, das Dezimalzeichen setzt `displayParams`. Eine gemeinsame Funktion in core verhindert, dass sie auseinanderlaufen.
- **N17 Annahmen und Rechtliches in Ordnung.** 40 %, 10 mm und die Durchmesser heißen in Einstellungen, Contract und ADR Annahmen. Die Stichwortsuche im Diff findet keine Herstellernamen. Keine neue Abhängigkeit, Paketgrenzen durch ESLint bestätigt.

## Bedingungen für die Freigabe
1. W1 und W3 beheben, ADR 0048 und 0046 anpassen (cabinet-layout).
2. W2 beheben (schematic-editor).
3. W4 beheben: Anzeige im Fenster (schematic-editor), Hinweis der Regel (cabinet-layout).
4. W5, W6 und W7 zusammen beheben, ADR 0049 ergänzen (cabinet-layout), dazu N5 (reports-bom). Die handgeschriebenen Golden-Dateien dürfen sich nur in der Bemerkung aus N5 ändern.
5. Je Befund ein Regressionstest mit dem beschriebenen Fall, danach `pnpm run ci` und die beiden E2E-Dateien.
6. N3, N8 und N12 möglichst noch in M8. Die übrigen Hinweise in STATUS.md aufnehmen (Orchestrator).

**Nicht freigegeben**, bis die Bedingungen 1 bis 5 erfüllt sind.

## Nicht geprüft
- E2E, laufende Anwendung, Aussehen von Fenster und PDF am Bildschirm; Textüberlagerung nur am Code und an Hüllkörpern beurteilt.
- Gesamter Vitest-Lauf und Leistungsmesswerte unter Last.
- Fachliche Forderungen zum Schutzleiter aus allgemeinem Fachwissen, nicht am Normtext nachgelesen.

## Nachprüfung
Stand: 2026-12-22, Diff `9399dc2..957fae1`, nur gelesen. Die ursprünglichen Fälle wurden mit Wegwerftests im Temp-Verzeichnis erneut ausgeführt, dazu wenige gezielte Vitest-Dateien (Schrank in core, reports und desktop, alle grün). Wegen der laufenden E2E-Messung nicht ausgeführt: gesamter Vitest-Lauf, `pnpm typecheck`, `pnpm lint`, E2E.

| Befund | Stand | Beleg |
|---|---|---|
| W1 Partnergrenze | behoben | 25 schmale Bauteile: 50 × `clearance`, keines ohne Befund. Großes Teil über 30 kleinen: 30 × `overlap`, keines ohne Befund. Die Vorschau meldet das 25. Bauteil. |
| W2 Ziehvorschau | behoben | `planPartsDrag` liefert Vorschau und Befehl aus demselben Ziel. -K1 auf TS3: `overlap` in der Vorschau und danach. Schiene: `checked = false`, neutrale Anzeige. |
| W3 Leistenmaße | behoben | -X3 ohne Höhe und Tiefe der Klemmen: 80 mm hoch (Ersatzmaß), `sizeMissing` und „Tiefe unbekannt“. |
| W4 Füllgrad | behoben | Fenster zeigt „mindestens“, „n ohne Durchmesser“ und Leitungen ohne Weg. Die Regel gibt einen Hinweis. |
| W5 Schutzleiter | behoben | Sieben Anschlüsse an einem Potenzial der Art `PE`: sieben Zeilen zum Potenzial, keine Kette. |
| W6 Querschnitt | behoben | 6, 1,5 und 0,75 mm² an 0V: drei Teilketten, jede mit eigener Zeile zum Potenzial, kein Glied mit fremdem Querschnitt. |
| W7 Nummern | behoben | N1 bis N7: N4 steht als „auch Nummer N4“ in der Zeile und in der Beschriftungsliste. `asDrawn` gibt jede Verbindung aus. |
| N3 leerer Undo-Schritt | behoben | Vergleich mit `canonicalJson` in `projectCommands.ts`, mit Test. |
| N4 Dialoggrenzen | behoben | Grenzen wie im Modell, Prozentwerte ganzzahlig. |
| N5 „Einspeisung“ | behoben | „nach Potenzial“. Die Golden-Datei ändert sich nur in dieser Bemerkung. |
| N6, N7 | behoben | Als Grenzen in ADR 0049, N7 zusätzlich im Gruppenkopf. |
| N8 Rand | teilweise | Beide ursprünglichen Fälle liegen jetzt im Zeichenbereich. Neuer Fehler bei vielen Flächen, siehe W8. |
| N12 Esc | behoben | Erstes Esc setzt das Feld zurück, das zweite schließt. Mit Test. |
| N13 `pointercancel` | behoben | `trackPointer` bricht auch bei Fokusverlust ab. Mit Test. |
| N16 doppelte Logik | behoben | `cabinetIssueParams` in core, von Regel und Fenster genutzt. |

**Beurteilung der Festlegungen**
- **W6, Teilkette je Querschnitt:** richtig und besser als der größte Querschnitt für alle. Gezeichnete Querschnitte bleiben unverändert, und kein dünnes Glied speist einen dickeren Anschluss. Die Zeile zum Potenzial zeigt, dass jede Teilkette eine eigene Einspeisung braucht. Dass eine lange Kette gleichen Querschnitts den Summenstrom trägt, prüft das Programm weiterhin nicht.
- **W2, neutrale Anzeige:** richtig. Sie behauptet nichts Ungeprüftes, die Befunde erscheinen nach dem Loslassen.
- **Hinweis im Gruppenkopf:** ausreichend für Blatt und PDF. In der CSV fehlt er, weil sie keine Gruppenköpfe enthält; dort bleibt je Zeile „Reihenfolge vorgeschlagen“.

**Neu, vor der Freigabe zu beheben:**
- **W8 „Passend“ legt ab fünf Flächen eine unbrauchbare Seite an** (core, core-engine; `packages/core/src/commands/cabinetSupport.ts`, `fits` und `autoScale`). Seit der Korrektur zu N8 zählt die Überschrift zur Breite jeder Ansicht. Sie wird mit dem Maßstab nicht kleiner. Ab fünf Flächen nebeneinander passt deshalb auf A3 kein Maßstab mehr, und es gilt der Rückfallwert 1:100. Nachgestellt mit der Fixture und weiteren Flächen von 500 × 700 mm:

  | Flächen | Maßstab | rechter Rand der letzten Ansicht (Blatt endet bei 420 mm) |
  |---|---|---|
  | 4 | 1:10 | 390 mm |
  | 5 | 1:100 | 494 mm |
  | 6 | 1:100 | 589 mm |

  Vor der Korrektur ergab die alte Formel für fünf Flächen 1:20 (nachgerechnet). Der Dialog wählt alle Flächen aller Schränke vor. Drei Schränke mit Platte und Tür genügen also, und der Anwender bekommt mit der Vorgabe winzige Ansichten, die über das Blatt hinausragen, ohne Meldung.
  **Vorschlag:** Die Überschrift nicht in die Breite einrechnen, sondern auf die Breite der Ansicht begrenzen (`maxWidth`), oder in mehrere Reihen umbrechen. Passt nichts, den Befehl mit einer Meldung ablehnen statt 1:100 zu nehmen. Im Dialog nur die Flächen eines Schranks vorwählen. Test mit sechs Flächen: alle Hüllkörper im Zeichenbereich oder Meldung.

**Hinweis (blockiert nicht):**
- **N18 Anzahl der Schilder bei ersetzten Nummern.** Fallen zwei gezeichnete Leitungen mit derselben Nummer weg, nennt `otherNumbers` sie einmal, und die Beschriftungsliste zählt nur ein Ende (nachgestellt mit zweimal 102 am selben Anschluss). Die Nummer selbst fehlt nicht.

**Weiter offen, für STATUS.md:** N10 (gleiche Kennzeichen), N11 (Außenmaße fehlen im Plan), N18.

**Ergebnis:** W1 bis W7 sind behoben. Freigabe, sobald W8 mit Regressionstest behoben ist und `pnpm run ci` sowie E2E grün sind.

## Abschluss (Orchestrator, 2026-12-22)
W8 behoben (`b911c76`): Reihenumbruch, Ablehnung mit Meldung, nur ein Schrank vorgewählt. Tests in `packages/core/test/cabinetCommands.test.ts` (5, 6 und 9 Flächen im Zeichenbereich ohne Überlappung, Ablehnung bei 20 Flächen mit langem Schranknamen). Diese Korrektur hat der Reviewer nicht erneut gesehen. Die Bedingung `pnpm run ci` samt E2E ist erfüllt (Zahlen in `docs/STATUS.md`).
