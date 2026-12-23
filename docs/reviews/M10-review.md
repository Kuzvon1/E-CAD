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
