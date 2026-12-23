# Review M10 – Regelprüfung, Revisionen, Übersetzungen (erster Gang)

Stand: 2026-12-23, Diff `339fd7a..b33a37d`. Der Reviewer-Agent hat nur gelesen und Verdachtsfälle mit Wegwerftests in einem eigenen Worktree geprüft; diese Tests sind nicht Teil des Commits. Grundlage: `docs/plans/M10.md` (Änderung des Umfangs geht vor), ADR 0058–0060, 0063, 0064, CLAUDE.md.

Ausgeführt: 80 Vitest-Dateien aus db, core (Regeln, Revision, Fehlerkatalog), reports, io (Übersetzungen) und desktop (1271 Tests grün, einer übersprungen) und eigene Skripte. Nicht ausgeführt: gesamter Vitest-Lauf, `pnpm typecheck`, `pnpm lint`, Build, E2E.

## Ergebnis
**Nicht freigegeben.** Kritische Befunde gibt es nicht, einen Datenverlust habe ich nicht gefunden. Sechs wichtige Befunde sind vorher zu beheben. Drei betreffen die Seitenliste und damit das Abnahmekriterium „Revisionsbericht stimmt“ (W1 bis W3), einer die Freigabesperre (W4), einer die Ausnahmen (W5), einer die Rechenzeit eigener Regeln (W6).

Gut gelöst:
- **Freigabesperre bei Undo und Redo.** 150 Zufallsketten mit 9000 Schritten aus Ändern, Transaktion, Undo, Redo, Beginnen, Prüfen und Freigeben: Der freigegebene Inhalt blieb immer gleich (nachgestellt, ohne „Revision löschen“, siehe W4).
- **Stände.** Ablegen und Freigeben sind gegen Änderungen dazwischen abgesichert. Verwaiste Stände werden nur beim Öffnen entfernt, wenn kein Undo-Verlauf mehr besteht.
- **Seitenliste bei gewöhnlichen Änderungen.** 9750 einzelne Zufallsänderungen, jede mit dem gezeichneten Blatt vorher und nachher verglichen: übersehen wurden nur Änderungen an Layern. Die Lücken aus W1 erzeugt der Zufallsgenerator nicht.

## Kritisch
Keine.

## Wichtig

- **W1 Seitenliste übersieht Blätter, deren Bild sich geändert hat** (core, core-engine; `packages/core/src/revision/compare.ts:268–301`, `packages/core/src/revision/pages.ts:52–95`). Nachgestellt: jede Seite vor und nach einer einzelnen Änderung gezeichnet (`buildPageDisplayList`, Druck) und mit der Liste verglichen.

  | Änderung | Folge |
  |---|---|
  | Grafik eines Projektsymbols (z. B. Abgleich mit der Bibliothek) | Seiten mit dem Symbol fehlen, in den drei Testprojekten 23 von 23, 23 von 23 und 12 von 19 Symbolen |
  | Betriebsmittel, Klemmenleiste oder SPS-Baugruppe umbenannt | Die Seite mit der Schrankansicht fehlt (im Testprojekt bei 14 von 25 Betriebsmitteln) |
  | Maße eines Artikels, Artikel entfernt | Schrankansicht fehlt |
  | Klemme in der Leiste umsortiert | Schrankansicht fehlt |
  | Kabeltyp umbenannt | Schaltplanseite mit der Kabeldefinition fehlt |
  | Layer für Rahmen, Betriebsmitteltexte, Anschlussbezeichnungen oder Querverweise geändert | Alle Seiten mit solchen Texten fehlen |

  Folge: Die Liste wird bei der Freigabe eingefroren und steht im Schriftfeld. Wer den Papierordner danach tauscht, behält falsche Blätter. ADR 0060 verlangt genau diese Seiten als „abgeleitet“.
  **Vorschlag:** `projectSymbol`, `cableType` über die Kabel dieses Typs, Artikel und Artikelzuordnung über die Platzierung, Klemmen und Kennzeichen über die Schrankansicht sowie die Hilfslayer aufnehmen. Dazu ein Test in `packages/render`, der wie oben Bild und Liste vergleicht, mit gezielten Änderungen je Entitätsart.

- **W2 Geänderter Projektname fehlt in Vergleich und Seitenliste** (core und desktop, core-engine und schematic-editor; `apps/desktop/src/renderer/quality/revisionLogic.ts:32–40`). Name und Beschreibung liegen im Stand, `loadArchivedState` lässt sie fallen, und `compareStates` kennt nur das Dokument. Der Projektname steht im Standardschriftfeld, also ändert sich jedes Blatt (nachgestellt: 5 von 5). Der Vergleich meldet in diesem Fall „Änderungen: 0“ und die Freigabe „Betroffene Seiten: 0“ (am Code gelesen).
  **Vorschlag:** Projektangaben beider Stände an den Vergleich geben, als Änderung am Projekt nennen und die Seiten mit Schriftfeld als abgeleitet führen, wie es bei Projekteigenschaften schon geschieht.

- **W3 Berichtsseiten fehlen in der Seitenliste, ohne Hinweis** (core und desktop; `packages/core/src/revision/pages.ts:103–143`, `ReleaseDialog.tsx`; am Code gelesen). Stückliste, Klemmenplan und Inhaltsverzeichnis im Projekt sind Berichtsdefinitionen und keine Seiten. Tauscht jemand einen Artikel, ändert sich das Blatt der Stückliste, die Liste nennt es nicht. Auf Berichtsseiten bleiben auch die Zeilen `page.revision.*` leer. Weder ADR noch Oberfläche sagen das.
  **Vorschlag:** Mindestens ein fester Satz bei der Freigabe und im Revisionsbericht („Berichtsseiten sind nicht enthalten, bitte vollständig neu ausgeben“) und ein Absatz in ADR 0060. Ob die Seiten später einzeln ermittelt werden, entscheidet der Anwender.

- **W4 „Revision löschen“ hebt die Freigabesperre aus** (core und desktop, core-engine; `packages/core/src/revision/commands.ts:119`, `RevisionWindow.tsx:403`). Nachgestellt: A freigegeben, B begonnen, Seitentitel geändert, B gelöscht. Danach gilt „Revision A: freigegeben“, Statusleiste und Schriftfeld zeigen es, der Inhalt weicht aber von A ab. In den Zufallsketten mit Löschen trat das in 47 von 150 Fällen auf. Der Dialog warnt davor, doch genau diesen Zustand soll die Sperre laut ADR 0060 verhindern.
  **Vorschlag:** Löschen nur zulassen, wenn der Vergleich mit dem Stand der vorherigen Revision keine Änderung ergibt oder es keine vorherige gibt. Sonst ablehnen mit Hinweis auf Undo. Fehlt der alte Stand, ebenfalls ablehnen. W2 gehört in diesen Vergleich.

- **W5 Ausnahmen verdecken geänderte Befunde** (core, standards-expert; `packages/core/src/rules/config/exceptions.ts:42–45`). Verglichen werden nur Schlüssel und Meldungsparameter, nicht Schwere und Regelinhalt. Beide Fälle nachgestellt:

  | Ausgenommen | Danach geändert | Ergebnis |
  |---|---|---|
  | Kurzschluss PE gegen 0V, Warnung | Potenzial `0V` wird Art L, 400 V AC | Befund ist jetzt **Fehler** und bleibt ausgenommen |
  | eigene Regel, Hinweis | andere Bedingung, Schwere Fehler, gleicher Name und Text | bleibt ausgenommen |

  Keiner der beiden Fälle erscheint unter „geändert“. ADR 0058 verspricht: „lieber einmal zu viel gefragt als ein Fehler verdeckt“. Die Freigabe zeigt solche Fehler nicht an.
  **Vorschlag:** Die Schwere in den gemerkten Parametern mitführen, beim Kurzschluss auch die Potenzialarten, bei eigenen Regeln Objektart, Verknüpfung und Bedingungen. Das Feld `params` ist Text, das Dateiformat bleibt gleich. Beide Fälle als Test.

- **W6 Eigene Regeln umgehen die Rechengrenze** (core, standards-expert; `packages/core/src/rules/custom/matchPattern.ts:66`, `evaluate.ts:55–72`). Das Budget zählt nur Vergleichsschritte. Umwandeln und Zerlegen des ganzen Texts kosten nichts, ebenso `contains`. Nachgestellt mit 2000 Texten zu 2000 Zeichen und nur 20 Regeln mit je 10 Bedingungen:

  | Vergleich | Dauer | „unvollständig“ gemeldet |
  |---|---|---|
  | `matches` mit Muster `x` | 5,0 s | nein |
  | `contains` | 3,2 s | nein |

  Erlaubt sind 200 Regeln, mit denselben Texten also rund 50 s, mit mehr Texten entsprechend länger (hochgerechnet). So lange steht die Oberfläche, auch beim Öffnen des Freigabedialogs. ADR 0059 sagt, eine fremde Projektdatei dürfe das Programm nicht anhalten.
  **Vorschlag:** Textlänge je Vergleich vom gemeinsamen Budget abziehen, für alle Textvergleiche. Umgewandelte Texte je Objekt und Feld einmal je Lauf merken. Test mit dem Fall oben und Zeitgrenze.

## Hinweise

**Revisionen**
- **N1 „Blatt x von y“ gilt nicht als Änderung** (core; nachgestellt). Eine neue Seite ändert die Blattzahl auf allen Blättern mit Standardschriftfeld (5 von 5), die Liste nennt nur die neue Seite. Alle Blätter zu nennen, wäre selten hilfreich. Als bewusste Grenze in ADR 0060 und im Freigabedialog nennen.
- **N2 Beschädigter Stand bleibt beschädigt** (db, `packages/db/src/revisionStates.ts:56`; am Code gelesen). `INSERT OR IGNORE` behält eine vorhandene Zeile gleicher Prüfsumme, auch wenn ihr Inhalt defekt ist und der neue heil. Vorschlag: vorhandene Zeile ersetzen, wenn sich ihre Bytes unterscheiden.
- **N3 Aussperren durch eine präparierte Datei** (core, `revision/commands.ts:63`, `qualityValidate.ts:160`; nachgestellt). Eine freigegebene Revision mit dem größten erlaubten `sortIndex` lässt keine neue zu, das Projekt bleibt gesperrt. Normale Projekte sind nicht betroffen. Die Obergrenze beim Prüfen deutlich niedriger setzen.
- **N4 Fehler beim Nachholen der Projekteigenschaften** (desktop, `App.tsx:1514`; am Code gelesen). Nach dem Entsperren läuft `submitProject` ohne Auswertung weiter, der Dialog schließt sofort. Scheitern die Einstellungen, erfährt es der Anwender nicht. Ergebnis abwarten und anzeigen.
- **N5 Sehr große Unterschiede sind abgefangen** (nachgestellt mit 200 500 neuen Objekten). `compareStates` wirft wie beschrieben, Fenster und Freigabe zeigen einen Text, die Freigabe nennt alle Seiten. `buildRevisionComparison` ohne fertigen Vergleich wirft weiter; die App ruft es nur mit Vergleich auf.

**Regeln**
- **N6 Aussagen zu Normen in Ordnung.** Keine Meldung behauptet Konformität, der feste Satz steht im Meldungsfenster und bei der Freigabe. Quellen sind ohne Abschnittsnummern genannt.
- **N7 Gemischte Spannungen im Kabel** (`normMixedVoltageInCable.ts`; am Code gelesen). Die Grenze 50 V AC und 120 V DC ist als Quelle IEC 60204-1 zugeordnet. Bitte durch standards-expert bestätigen oder die Quelle offener nennen.

**Eingaben und Grenzen**
- **N8 Kanäle, Dateien und Stände in Ordnung.** Alle neun Kanäle prüfen streng, Pfade bleiben in Main. Entpacken hat eine Obergrenze, Prüfsumme und Modellprüfung folgen. Regel- und Übersetzungsdateien haben Größengrenzen, Formeln ohne Wert werden abgelehnt, CSV-Zellen sind umkehrbar geschützt.
- **N9 Toter Rest** (Main, Preload, db). `revision:delete-states` war für Austauschstände gedacht, die Oberfläche benutzt es nicht. Nach dem Undo einer Freigabe könnte es einen Stand löschen, den Redo wieder braucht. Kanal und Funktion entfernen. Weitere Reste von Zusammenführen, Rollen oder Hinweisdatei habe ich im Code nicht gefunden.
- **N10 Architektur und Lizenzen in Ordnung.** Keine neuen Abhängigkeiten, core bleibt ohne Uhr und Dateizugriff, der Renderer greift nicht auf db zu.

**Leistung** (nachgestellt, 504 Seiten, rund 75 000 Objekte)

| Vorgang | Dauer | Budget |
|---|---|---|
| Stand packen / entpacken und prüfen | 0,7 s / 0,5 s | 5 s / – |
| Größe des Stands | 2,3 MB | 10 MB |
| Vergleich einschließlich Aufbau des alten Zustands | 0,5 s | 1,5 s |
| Regelprüfung mit Verbindungsmodell | 0,5 s | – |
| Änderungsliste auf alle Seiten, mit und ohne Schutzhülle | je 0,2 s | – |

**Tests und Übersetzungen**
- **N11 Fehlerkatalog prüft wirklich etwas.** Stichprobe F20 bis F32: ein Eingriff, Gegenprobe ohne Befund, vollständige Liste der Folgebefunde, Ziel. Lücke: F32 prüft nur das Umbenennen (W5). Die Zufallstests des Vergleichs prüfen Einträge, aber nicht die Vollständigkeit der Seitenliste (W1).
- **N12 Übersetzungen.** In den gelesenen Dateien (Sprachsicht, Importplan, Leser, Schreiber, Tabelle, Importdialog) kein Befund. Die übrige Oberfläche und der Einbau folgen im zweiten Gang.

## Bedingungen für die Freigabe
1. W1 und W2 beheben (core-engine, schematic-editor), mit einem Test, der gezeichnetes Bild und Seitenliste vergleicht.
2. W3: Hinweis in Oberfläche und Bericht, ADR 0060 ergänzen, dabei N1 (reports-bom, schematic-editor).
3. W4 beheben (core-engine, schematic-editor).
4. W5 und W6 beheben (standards-expert).
5. Je Befund ein Regressionstest mit dem beschriebenen Fall, danach `pnpm run ci` und E2E.
6. Zweiter Reviewgang nach dem Einbau des Übersetzungsmanagers.

N2 bis N4, N7 und N9 möglichst noch in M10, sonst in STATUS.md aufnehmen (Orchestrator).

**Nicht freigegeben**, bis die Bedingungen 1 bis 6 erfüllt sind.

## Nicht geprüft
- Gesamter Vitest-Lauf, Typprüfung, Lint, Build, E2E, Aussehen der Fenster.
- Längste Blockade von Main beim Ablegen und Laden.
- Migration v1 bis v9 und „Neu aus Vorlage“ nur gelesen und über die vorhandenen db-Tests, nicht mit eigenen Dateien.
- Fehlerfälle F1 bis F19 nur ausgeführt, nicht einzeln gelesen. Englische Texte nur überflogen.

## Zweiter Gang
Stand: 2026-12-23, Diff `b33a37d..98d27cf` (Korrekturen und T9b). Wieder nur gelesen, Verdachtsfälle mit Wegwerftests geprüft. Ausgeführt: 116 Vitest-Dateien (1573 Tests grün, einer übersprungen) aus core, db, render, reports, io und desktop. Nicht ausgeführt: gesamter Vitest-Lauf, Typprüfung, Lint, Build, E2E.

### Nachprüfung
| Befund | Stand | Beleg |
|---|---|---|
| W1 Seitenliste gegen Druckbild | behoben | 1883 gezielte Einzeländerungen an allen 29 geprüften Entitätsarten, je Feld bis zu sechs, in zwei Testprojekten: kein Blatt übersehen, keins zu Unrecht als abgeleitet genannt. „Blatt x von y“ und Revisionsfelder sind ausgenommen, wie in ADR 0060 beschrieben. |
| W2 Projektname im Vergleich | behoben | Am Code geprüft: Name und Beschreibung beider Stände gehen in Vergleich, Seitenliste und Verwerfen ein. |
| W3 Berichtsseiten | behoben | Hinweis bei der Freigabe mit den Berichten des Projekts und am Ende beider Revisionsberichte. Zur Beschriftung siehe N13. |
| W4 Revision löschen | behoben, neuer Umweg | Der Befehl verlangt den freigegebenen Stand und lehnt jede Abweichung ab (am Code und mit den vorhandenen Tests geprüft). Über Undo geht es noch, siehe W8. |
| W5 Ausnahmen | behoben | 220 Änderungen an Potenzialen, Leitungen, Symbolen, Artikeln und Kanälen: Keine Ausnahme verdeckt einen Befund mit höherer Schwere. Grundlos verfällt nichts: 86 und 174 Ausnahmen überstehen den Rundlauf über JSON mit umgekehrter Schlüssel- und Listenfolge vollständig. |
| W6 Rechengrenze | behoben | 200 Regeln mit je 10 Bedingungen auf 20 000 Texten zu 2000 Zeichen: höchstens 0,4 s, die betroffenen Regeln gelten als unvollständig. |
| N1 | behoben | Grenze steht in ADR, Freigabe und Bericht. |
| N2, N3, N7, N9 | behoben | Am Code geprüft, Tests vorhanden. Kanal und Funktion zum Löschen von Ständen sind weg. |
| N4 | behoben | Am Code geprüft: Der Dialog bleibt bis zum Ergebnis offen, Fehler werden gezeigt. |

### Neue Befunde: wichtig
- **W7 Revisionsvergleich in Fremdsprache nennt falsche Werte** (desktop, schematic-editor; `apps/desktop/src/renderer/quality/comparisonExport.ts:80–84`). Die Felder einer Änderung werden nur über ihren Namen zugeordnet. Hat ein Ding mehrere Felder gleichen Namens, etwa drei Klemmen einer Leiste oder zwei Kanäle einer Baugruppe, bekommen alle Zeilen den letzten Wert. Nachgestellt mit Ausgabe in Englisch:

  | Original | Englisch |
  |---|---|
  | Klemme 1 → 90, 2 → 91, 3 → 92 | dreimal 3 → 92 |
  | Kanal 0: `Teil_erkannt` → `T0`, Kanal 1: `Quittieren` → `T1` | zweimal Kanal 1: `Quittieren` → `T1` |

  Es betrifft PDF, CSV und XLSX. Andere Teiländerungen wie Adressen und Aderquerschnitte laufen über dieselbe Zuordnung. Wer nach diesem Bericht umverdrahtet, macht Fehler, und nichts weist darauf hin. Der vorhandene Test ändert je Seite nur ein Feld.
  **Vorschlag:** Zeilen eindeutig zuordnen, am besten liefert core den Vergleich gleich mit Werten aus den Sprachsichten. Sofortlösung: nur Felder übersetzen, deren Name in beiden Listen genau einmal vorkommt, sonst das Original behalten. Test mit mehreren Klemmen, Kanälen und Adern.

- **W8 Undo hebt die Freigabesperre für Projektname und Beschreibung aus** (desktop, schematic-editor; `apps/desktop/src/renderer/document/editGuard.ts:58–70`). Name und Beschreibung liegen nicht im Undo-Verlauf, das Undo einer Revisionsänderung wird nie geprüft. Nachgestellt am `DocumentAdapter`, das Umbenennen über dieselbe Prüfung wie in der App:
  - A freigegeben, B begonnen, Projekt umbenannt, Rückgängig: „A, freigegeben“ mit neuem Namen.
  - Freigabe von A rückgängig, umbenannt, Wiederholen: dasselbe Ergebnis.

  Der Name steht im Schriftfeld jedes Blatts. Es ist der Zustand, den W4 verhindern soll, nur auf anderem Weg und mit einem Tastendruck.
  **Vorschlag:** Führt Undo oder Redo zu einer freigegebenen Revision, die Projektangaben mit denen bei der Freigabe vergleichen und bei Abweichung ablehnen. Einfacher: den Undo-Verlauf leeren, sobald sich Name oder Beschreibung ändern; dann ist aber auch anderes nicht mehr rückgängig zu machen. Beide Abläufe als Test.

### Übersetzungen und Ausgabesprache
- **Kein Weg ins Original gefunden** (am Code geprüft). Befehle benutzen immer den bearbeiteten Stand. Beschriftungen gehen absichtlich in der Quellsprache hinaus, weil sie zurückgelesen werden. Die Ansicht in Fremdsprache hat keine Eingaben.
- **Elektrische Angaben bleiben gleich** (nachgestellt mit vollständig übersetztem Testprojekt). Netze sind identisch. In 14 verglichenen Berichtsarten ändern sich nur Beschreibung, Titel, Kommentar und Anlass; Klemmenplan, Kabelplan, Verbindungsliste und Verdrahtungsliste sind zeichengleich. Das Deckblatt war mit dem Skript nicht prüfbar. Ausnahme ist der Vergleich mit echten Änderungen (W7).
- **Sprachwahl vorhanden** bei Projekt-PDF, einzelnen Seiten, Berichtsseiten, Aufbauplan, Berichtsfenster und Revisionsvergleich (am Code geprüft). Ohne Zielsprache läuft alles wie bisher.
- **Freigabesperre** gilt auch hier, der Übersetzungsmanager benutzt denselben Befehlsweg.
- **Große Tabelle** (nachgestellt, 50 568 Zeilen): Aufbau 0,2 s, Filter 3 ms, nach jeder geänderten Zelle rund 0,2 s. Sprachsicht 0,03 s, Vergleich 0,2 s.
- **Importvorschau:** kein Befund. Konflikte und unbenutzte Quelltexte sind nicht vorgewählt.

### Hinweise
- **N13 „Warnung:“ passt nicht zum festen Hinweis** (reports, reports-bom; `packages/reports/src/revisionReports.ts:106`, `layout.ts:313`). Er steht in jedem Revisionsbericht mit Inhalt, auch wenn alles in Ordnung ist. „Warnung“ meint in den übrigen Berichten ein Problem im Projekt. Wer sie hier immer liest, übersieht sie dort, und ein Prüfer fragt nach einem Fehler, den es nicht gibt. Vorschlag: eigene Zeilenart `note` mit „Hinweis:“ (englisch „Note:“). Das blockiert nicht, sollte aber vor der Übergabe geändert sein.
- **N14 Reste paralleler Arbeit.** Keine Kommentare `// M10: T…` mit offener Aufgabe, keine fehlenden Schlüssel zwischen Deutsch und Englisch, keine ungleichen Platzhalter, keine unbenutzten neuen Texte gefunden (500 neue Schlüssel). Zwei Kleinigkeiten: `customRulePlaceholder.ts` heißt noch Platzhalter, ist aber die endgültige Lösung. `outputCode` in `ReportWindow.tsx` wiederholt die Sprachauswahl aus `outputDocument.ts`.

### Bedingungen für die Freigabe
1. W7 beheben (schematic-editor), mit Test für mehrere gleichnamige Felder.
2. W8 beheben (schematic-editor), mit Test für beide Abläufe.
3. `pnpm run ci` und E2E auf dem Endstand grün.

N13 möglichst mit erledigen (reports-bom), N14 nach Gelegenheit.

**Nicht freigegeben**, bis die Bedingungen 1 bis 3 erfüllt sind. Für W7 und W8 genügt eine kurze Nachprüfung, ein weiterer voller Gang ist nicht nötig.

### Nicht geprüft
- Aussehen der neuen Fenster, PDF in Fremdsprache als Datei, Bedienung in der laufenden App.
- Öffnen und Ändern der Übersetzungsdatei in Excel.
- Blockade von Main beim Ablegen und Laden (wie im ersten Gang).

## Dritter Gang: Nachprüfung W7, W8, N13
Stand: 2026-12-23, Diff `98d27cf..8587b6a`, nur gelesen. Eigene Wegwerftests und 36 gezielte Vitest-Dateien (337 Tests grün). Gesamtlauf und E2E laufen beim Orchestrator.

| Befund | Stand | Beleg |
|---|---|---|
| W7 Vergleich in Fremdsprache | behoben | 683 Vergleiche mit 7912 Zeilen: alle Klemmen, Kanäle und Adern zugleich geändert, Klemmen eingefügt, gelöscht und umsortiert, dazu Zufallsänderungen. Jede Übersetzung war das Original mit einem Zeichen davor; ohne dieses Zeichen ist der fremdsprachige Vergleich gleich dem Original. Haben alle Texte dieselbe Übersetzung, geht keine Änderung verloren. |
| W8 Undo und Projektname | behoben | 200 Zufallsketten mit 12 000 Schritten aus Ändern, Umbenennen, Beginnen, Prüfen, Freigeben, Undo und Redo: Kein freigegebener Stand trägt einen anderen Namen. 41 Schritte wurden abgelehnt; nach Wiederherstellen des genannten Namens ging es jedes Mal weiter, ausgesperrt war niemand. |
| N13 Beschriftung | behoben | Eigene Zeilenart mit „Hinweis:“ und „Note:“. Sortieren, Filtern und Summen behandeln sie wie Warnzeilen. |
| N14 Kleinigkeiten | behoben | Datei umbenannt, Sprachauswahl nur noch an einer Stelle. |

**Hinweise (blockieren nicht)**
- **N15 Verrutschter Kommentar** (reports; `packages/reports/src/table.ts:329–334`). Die Beschreibung von `warningRow` steht jetzt über `isTextRow`.
- **N16 Main blockiert beim Ablegen eines Stands** (db; Befund der QA, `apps/desktop/test/m10qaMainBlocking.test.ts`, von mir nicht nachgemessen). Der Schnappschuss wird in einem Stück gelesen, laut QA rund 0,8 s bei 500 Seiten; das Ziel im Plan sind 100 ms. Es geschieht nur bei der Freigabe, Daten sind nicht gefährdet. In STATUS.md aufnehmen und mit M12 lösen.

**Ergebnis: Freigabe**, unter der Bedingung, dass `pnpm run ci` und E2E auf dem Endstand grün sind.
