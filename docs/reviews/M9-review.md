# Review M9 – Import/Export und Austausch

Stand: 2026-12-22, Diff `b1a0343..661f8d4` (T1–T6, T9a, T9b, 217 Dateien). Der Reviewer-Agent hat nur gelesen und Verdachtsfälle mit Wegwerfskripten im Scratchpad geprüft. Grundlage: `docs/plans/M9.md`, ADR 0051–0057, die M9-Contracts, CLAUDE.md.

Ausgeführt: acht Vitest-Dateien (DXF, AR APC, core `exchange`, Main `exchange`; 160 Tests grün) und eigene Skripte. Wegen der parallelen QA-Messung nicht ausgeführt: gesamter Vitest-Lauf, `pnpm typecheck`, `pnpm lint`, Build, E2E.

## Ergebnis
**Nicht freigegeben.** Kritische Befunde gibt es nicht. Fünf wichtige Befunde sind vorher zu beheben: falsche SPS-Adressen beim AR-APC-Import (W1), zwei Importdateien, die das Programm lange blockieren (W2, W3), eine Rückfrage, die das Löschen verschweigt (W4), und Excel-Formeln, die Texte leeren (W5).

Gut gelöst:
- JSON-Rundlauf: `diffSnapshots` und die Schlüssel des JSON-Formats sind per Typprüfung vollständig. Projekte aus den Fixtures v1 bis v9 kommen nach Export und Import bytegleich zurück (nachgestellt).
- Eine Junction statt `pages/` wird abgelehnt, `__proto__` und unbekannte Felder ebenso (nachgestellt).
- DXF-Spiegelung: 1000 zufällige Bögen, mit eigener Auswertung der Datei verglichen, keine messbare Abweichung, auch nach dem Import.
- PDF-Lesezeichen: 100 zufällige Bäume mit eigenem Leser geprüft. Verkettung, `/Count`, Seitenziele und Querverweistabelle stimmen.

## Kritisch
Keine.

## Wichtig

- **W1 AR-APC-Import ordnet Adressen nach der Reihenfolge in der Datei zu statt nach der Kanalnummer** (core, plc-io; `packages/core/src/plc/apcResolve.ts:153`, Vorrang des Bereichs in `:345`). Bei einem einzigen Adressbereich bekommt jeder Kanal die nächste freie Stelle. `Number` wird nicht beachtet, und der Bereich hat Vorrang vor einer richtigen Adresse am Symbol. Nachgestellt mit Startbyte 10:

  | Kanäle in der Datei | Adresse am Symbol | Ergebnis |
  |---|---|---|
  | Nummer 2, 1, 0 | E10.2, E10.1, E10.0 | Nummer 2 → E10.0, Nummer 0 → E10.2 |
  | nur Nummer 0 und 8 | E10.0, E11.0 | Nummer 8 → E10.1 |

  Es erscheint nur der Hinweis `addressMismatch` („Es gilt der Adressbereich“), ohne Adressen am Symbol gar keiner. Eigene Dateien sind nicht betroffen, weil wir der Reihe nach und vollständig schreiben. Die Tests prüfen diesen Fall deshalb nicht.
  **Vorschlag:** Bei einem Bereich, dessen Kanäle gleich breit sind, die Stelle aus `Number` × Breite berechnen, sonst je Art nach `Number` sortieren. Widerspricht eine lesbare Adresse am Symbol, gilt das Symbol. ADR 0057 („Adressen“), Hinweistext und den vorhandenen Test zum Widerspruch anpassen, beide Fälle als Test.

- **W2 Dünn besetzte Excel-Datei belegt 4 GB und hält Main über 5 s an** (io, import-export; `packages/io/src/import/xlsx.ts:268`). Jede Zeile wird bis zur belegten Spalte mit `null` aufgefüllt, `maxCells` zählt aber nur belegte Zellen. Nachgestellt mit `readTable` (Artikelimport) im Electron-Programm als Node-Prozess: 20 Blätter, je 100 000 Zeilen, eine Zelle in Spalte 200.

  | Datei | Dauer | längste Blockade von Main | Speicher |
  |---|---|---|---|
  | 10 MB | 16 s | 5,3 s | 4,1 GB |
  | 19 MB | 19 s | 5,5 s | 4,2 GB |

  Unter reinem Node endet die 19-MB-Datei an der Speichergrenze des Workers. Ein Absturz von Main trat nicht auf, ist auf Rechnern mit wenig Speicher aber zu erwarten (vermutet). Beschriftungen gehen über denselben Leser, geben aber nur die Einträge an Main.
  **Vorschlag:** Aufgefüllte Plätze auf `maxCells` anrechnen. Test mit einer Zelle in Spalte 200 je Zeile.

- **W3 Kleine DXF-Datei hängt den Worker auf** (io, import-export; `packages/io/src/dxf/entities.ts:230`). In `mtextShape` sucht jede Gruppe 21 mit `num(pairs, 11)` wieder von vorn, die Laufzeit wächst quadratisch. Nachgestellt mit einem einzigen MTEXT:

  | Datei | Lesezeit |
  |---|---|
  | 0,1 MB | 0,7 s |
  | 0,2 MB | 2,9 s |
  | 0,4 MB | 23,8 s |

  Ab etwa 1,5 MB greift erst das Zeitlimit von fünf Minuten (hochgerechnet). So lange warten alle anderen Importe und Exporte, abbrechen lässt sich nichts.
  **Vorschlag:** Den Wert der Gruppe 11 in derselben Schleife merken. Test mit 100 000 Paaren und Zeitgrenze.

- **W4 Rückfrage beim JSON-Export verschweigt das Löschen** (desktop, schematic-editor; `apps/desktop/src/main/exchange/projectJsonFolder.ts:128`, Text `dialog.exchange.overwrite.message`). Zu entfernende Seiten zählen als „überschrieben“: „{{count}} vorhandene Datei(en) werden überschrieben.“ Nachgestellt: Eine eigene Datei `pages/notizen.json` steht auf der Löschliste, die Rückfrage meldet nur eine überschriebene Datei. Ebenso verschwinden alle Seiten eines anderen Projekts, wenn es denselben Namen trägt und im selben Ordner liegt. Das Löschen selbst entspricht ADR 0054, der Anwender erfährt es aber erst danach („{{removed}} entfernt“).
  **Vorschlag:** Eigene Rückfrage mit Ordnername und beiden Zahlen („n werden überschrieben, m Seitendateien gelöscht“). Dazu nur Dateien löschen, deren Inhalt die Form einer Seitendatei hat (`page` und `objects`).

- **W5 Formeln und Fehlerwerte in der Beschriftungsmappe verfälschen Texte** (io, import-export; `packages/io/src/labels/read.ts:53` und `:93`). Der XLSX-Leser meldet Formeln ohne gespeicherten Wert, der Beschriftungsleser übergeht diese Warnung. Nachgestellt am Text „Taster Aus“:

  | Zelle „Text“ | Vorschau |
  |---|---|
  | Formel ohne gespeicherten Wert | wird geändert in (leer) |
  | Fehlerwert | wird geändert in `#NAME?` |

  Es ist kein Konflikt, „Übernehmen“ schreibt es ohne weitere Auswahl. Solche Dateien entstehen etwa durch Skripte; Excel selbst speichert den Wert normalerweise mit. In einer langen Liste (Anzeige höchstens 500 Zeilen) fällt es nicht auf.
  **Vorschlag:** Beide Fälle als Problem mit Blatt und Zeile ablehnen. Dafür muss der Leser die Zelle kennzeichnen, die Zahl je Blatt genügt nicht.

## Hinweise

**Datensicherheit**
- **N1 Abgebrochener erster JSON-Export sperrt den Ordner** (desktop, schematic-editor; `projectJsonFolder.ts:78`). `project.json` kommt zuletzt. Bricht der erste Export vorher ab, lehnt jeder weitere mit „enthält fremde Dateien“ ab (nachgestellt). ADR 0054 verspricht, dass ein erneuter Export es behebt. Vorschlag: den Ordner annehmen, wenn er nur `data/` und `pages/` mit erwarteten Namen enthält, sonst Text und ADR anpassen.
- **N2 Ordnerwahl beim JSON-Export** (desktop; aus dem Code). Wer den vorhandenen Ordner `X.ecadjson` selbst wählt, bekommt darin einen zweiten `X.ecadjson`. Naheliegender Fehlgriff beim zweiten Export. Endet der gewählte Ordner auf `.ecadjson`, ihn selbst als Ziel nehmen oder nachfragen.
- **N3 Abbruch des Seitenexports nennt keine Zahl** (desktop; `ExchangeHost.tsx:114`, aus dem Code). Schon geschriebene Seiten bleiben, die Meldung lautet nur „Export abgebrochen.“ Der Plan (T5) verlangt die Zahl.

**DXF**
- **N4 Steuerzeichen und halbe Ersatzpaare kommen durch** (core, core-engine; `packages/core/src/exchange/dxfImport.ts:272`). `\U+0007` im Layernamen, `%%000` und `\U+D800` im Text landen im Projekt (nachgestellt). Ein Layer kann auch nur aus Leerzeichen bestehen. Beim Import entfernen bzw. durch „0“ ersetzen.

**Worker und Exportauftrag**
- **N5 Worker bleibt nach einem Fehler beim Berichts-PDF bestehen** (desktop; `reportFiles.ts:141`, `worker/client.ts:114`). Scheitert `pdfAppend`, gilt der Auftrag im Client weiter als offen und die Ruhezeit läuft nie an (nachgestellt). Im Fehlerfall `pdfAbort` senden.
- **N6 Neu geladenes Fenster lässt den Auftrag stehen** (desktop; aus dem Code). Nach einem Neuladen oder Absturz des Renderers meldet jeder Export bis zu zehn Minuten `exportBusy`. Den Auftrag bei `did-start-navigation` und `render-process-gone` beenden.
- **N7 Kanäle in Ordnung.** Alle zehn neuen Kanäle laufen über dieselbe Absenderprüfung und strenge Validatoren. Pfade bleiben in Main, Dateinamen je Seite sind geprüft, Token und Reihenfolge ebenso.

**Rechtliches**
- **N8 Auflagen des AutomationML e. V. erfüllt.** `NOTICE` nennt Verein, Spezifikation und Version. Im Repo liegt keine Bibliotheksdatei. Der Vergleich aller geänderten Dateien mit Dokumenten und Bibliothek (Folgen von acht Wörtern) findet nur Übereinstimmungen in der AR-APC-Golden-Datei und einem AR-APC-Test. Die Stichproben daraus sind Kopfangaben und Attributnamen, also erlaubte Bezeichnungen. Klassendefinitionen des Vereins fehlen.
- **N9 `NOTICE` fehlt im gebauten Programm** (desktop; `electron.vite.config.ts` kopiert nur die Schriftlizenz). Spätestens mit dem Installationspaket beilegen.
- **N10 Hersteller und Zusagen in Ordnung.** Die Stichwortsuche findet nichts von EPLAN oder WSCAD, nur AutoCAD als Bezeichnung des DXF-Stands. Der Dialog sagt ausdrücklich, dass die AR-APC-Datei mit keinem SPS-Programm erprobt ist.

**Tests und Dokumentation**
- **N11 Was die Golden-Dateien nicht belegen.** DXF- und AR-APC-Golden bestätigen den eigenen Schreiber. Unabhängiger sind die handgeschriebenen Fremddateien, das handgeschriebene Förderband-Modell und die Rechenbeispiele. Die Beschriftungsmappe habe ich mit openpyxl geöffnet, geändert, gespeichert und fehlerfrei zurückgelesen. Offen bleiben ein CAD-Programm, echtes Excel und ein SPS-Programm (Anwender, siehe Risiken im Plan).
- **N12 Doku nachziehen** (Orchestrator). `docs/ARCHITECTURE.md` nennt M9 noch „geplant“, in `docs/FEATURES.md` sind die M9-Zeilen offen.
- **N13 Architektur und Leistung in Ordnung.** io bleibt ohne Dateizugriff, core ohne XML, der JSON-Import nutzt `applyChanges` ohne eigenen Schreibweg. 99 000 DXF-Linien: Lesen 0,2 s, Planen 0,2 s. 20 000 Beschriftungen: Vorschau 0,05 s. 200 000 AML-Verbindungen: 0,4 s.

## Bedingungen für die Freigabe
1. W1 beheben, ADR 0057 anpassen (plc-io).
2. W2, W3 und W5 beheben (import-export).
3. W4 beheben (schematic-editor), dabei möglichst N1 und N2.
4. Je Befund ein Regressionstest mit dem beschriebenen Fall, danach `pnpm run ci` und E2E.
5. N3 bis N6 möglichst noch in M9, den Rest in STATUS.md aufnehmen (Orchestrator).

**Nicht freigegeben**, bis die Bedingungen 1 bis 4 erfüllt sind.

## Nicht geprüft
- Gesamter Vitest-Lauf, Typprüfung, Lint, Build, E2E, Worker im gebauten Programm, Aussehen der Dialoge.
- Öffnen der DXF-, Excel- und AR-APC-Dateien in fremden Programmen (Ausnahme: openpyxl).
- PNG-Ausgabe, Breitentabelle des Schriftfelds und Berichts-XLSX nur überflogen bzw. nicht im Einzelnen gelesen.
- Absturz mitten im Schreiben nur durch Abbruch nach zehn Dateien nachgestellt, nicht durch Beenden des Prozesses.

## Nachprüfung
Stand: 2026-12-23, Diff `09fa320..0157c0f`, nur gelesen. Alle Fälle mit den ursprünglichen Skripten gegen den neuen Stand wiederholt, dazu 23 gezielte Vitest-Dateien (304 Tests grün). Nicht ausgeführt: gesamter Vitest-Lauf, `pnpm typecheck`, `pnpm lint`, Build, E2E.

| Befund | Stand | Beleg |
|---|---|---|
| W1 Adressen AR APC | behoben | Kanäle 2, 1, 0: E10.2, E10.1, E10.0. Nur Kanal 0 und 8: E10.0 und E11.0. Neuer Fall bei Unterbaugruppen, siehe W6. |
| W2 dünn besetzte Excel-Datei | behoben | 10-MB-Datei mit 20 Blättern: Ablehnung `tooManyCells` nach 0,3 s, Main höchstens 12 ms blockiert, 129 MB Speicher (vorher 16 s, 5,3 s, 4,1 GB). |
| W3 MTEXT | behoben | 0,4 MB in 33 ms (vorher 23,8 s). |
| W4 Rückfrage beim JSON-Export | behoben | Eigene `pages/notizen.json` bleibt liegen und wird in der Rückfrage genannt. Überschriebene und gelöschte Dateien stehen getrennt da, ein anderes Projekt wird gemeldet. |
| W5 Formeln und Fehlerwerte | behoben | Beide Fälle werden mit Blatt und Zeile abgelehnt. |
| N1 abgebrochener Erstexport | weitgehend behoben | Nach zehn geschriebenen Dateien geht der nächste Export. Sind nur die leeren Ordner `data/` und `pages/` entstanden, bleibt der Ordner gesperrt (nachgestellt), siehe N14. |
| N2 Ordner selbst gewählt | behoben | Er wird selbst zum Ziel, kein zweiter darin (nachgestellt). |
| N3 Zahl beim Abbruch | behoben | Am Code geprüft, die Meldung nennt die Zahl der geschriebenen Dateien. |
| N4 Zeichen aus DXF | behoben | Steuerzeichen und halbe Ersatzpaare entfallen, ein leerer Layername wird „0“. |
| N5 Worker nach Fehler | behoben | Der Worker endet nach der Ruhezeit. |
| N6 neu geladenes Fenster | behoben | Am Code geprüft: `abortAll` bei Neuladen und Absturz, auch während `begin`. |
| N9 `NOTICE` im Programm | behoben | Am Code geprüft: `LICENSE.txt` und `NOTICE.txt` unter `licenses/`. Den Build selbst habe ich nicht geprüft. |

**Neue Fehler durch die Korrekturen gesucht**
- **JSON-Ordner ohne `project.json`: in Ordnung.** Ordner mit fremder Datei, fremdem Unterinhalt oder JSON anderer Form werden abgelehnt und bleiben unverändert (vier Fälle). Heißt eine fremde Datei wie eine Datendatei und enthält eine Liste, gibt es vor dem Überschreiben die Rückfrage; nach „Abbrechen“ ist nichts verändert. Reihenfolge: planen, fragen, schreiben, löschen, zuletzt `project.json`. Planen bei 500 Seiten (15 MB): 0,7 s, Main höchstens 30 ms am Stück.
- **Gemischte Baugruppen: in Ordnung.** Digital und analog in einer Richtung, durchlaufende Nummern (Ausgänge 8 bis 15) und Längen in Byte ergeben keine Adresse, mit Hinweis. Zwei Unterbaugruppen mit je eigenem vollem Bereich stimmen.
- **`maxCells`: in Ordnung für übliche Tabellen.** 40 000 × 45 zu einem Drittel gefüllt und 100 000 × 20 gehen. 50 000 × 45 zu einem Drittel gefüllt wird jetzt abgelehnt, siehe N15.
- **Seitenbaum: in Ordnung.** Code und Bildschirmfotos der QA (1600 × 1000 und 1280 × 720, viele Seiten, eingeklappt) zeigen beide Bereiche bedienbar und getrennt rollend.

**Vor der Freigabe zu beheben**
- **W6 Unterbaugruppe ohne Adresse bekommt den Bereich einer anderen** (io und core, plc-io; `apcRead.ts`, `addresses`, und `apcResolve.ts`, `rangeAddresses`). Der Leser legt Adressbereiche und Kanäle aller Unterbaugruppen zusammen. Danach ist nicht mehr bekannt, wozu ein Bereich gehört. `Address` und `Length` sind nach dem Dokument optional (Tab. 6), die Dateien sind also zulässig. Nachgestellt, ohne Adressen am Symbol und ohne jeden Hinweis:

  | Unterbaugruppe 1 | Unterbaugruppe 2 | Ergebnis |
  |---|---|---|
  | 4 Eingänge, keine Adresse | 4 Eingänge, Start 20, Länge 8 | 1 → E20.0 bis E20.3, 2 → E20.4 bis E20.7 (richtig: keine, E20.0 bis E20.3) |
  | 8 Eingänge, keine Adresse | 8 Eingänge, Start 20, ohne Länge | 1 → E20.0 bis E20.7, 2 → E21.0 bis E21.7 |

  Der Fehler bestand schon vor den Korrekturen und fiel mir beim ersten Durchgang nicht auf.
  **Vorschlag:** Trägt eine Unterbaugruppe den Bereich und liegen Kanäle derselben Richtung außerhalb von ihr ohne eigenen Bereich, für diese Richtung keine Bereiche übernehmen, mit Hinweis. Ein Bereich an der Baugruppe selbst gilt weiter für alle. Beide Fälle als Test.

**Hinweise (blockieren nicht)**
- **N14 Leere Ordner nach sehr frühem Abbruch** (`projectJsonFolder.ts`, `isAbortedExport`). `files > 0` weist einen Ordner mit nur leerem `data/` und `pages/` ab. Leere Ordner enthalten nichts Schützenswertes und können angenommen werden.
- **N15 Meldung bei zu vielen Zellen** (`articleImport.ts`, aus dem Code). Der Artikelimport ersetzt den Grund durch „Die Datei konnte nicht gelesen werden.“ Seit W2 trifft das auch große, dünn besetzte Tabellen. `tooManyCells` durchreichen, der Text dafür ist vorhanden.

**Excel:** Laut Orchestrator wurden die Mappen mit Excel 16 geöffnet, geändert, sortiert und fehlerfrei zurückgelesen. Damit ist dieser Punkt aus N11 erledigt; selbst geprüft habe ich ihn nicht.

**Noch nicht geprüft:** die Aufteilung zu langer Zellen im Stücklisten-Export (Worktree `m9-fix-bom`, nicht in main).

**Ergebnis:** W1 bis W5 sind behoben. **Nicht freigegeben**, bis W6 mit Regressionstest behoben ist, die Änderung aus `m9-fix-bom` geprüft ist und `pnpm run ci` sowie E2E auf dem Endstand grün sind.

## Zweite Nachprüfung
Stand: 2026-12-23, Diff `0157c0f..eaa70bd`, nur gelesen. Eigene Skripte und 13 gezielte Vitest-Dateien (165 Tests grün). Gesamter Vitest-Lauf, Typprüfung, Lint, Build und E2E laufen beim Orchestrator.

| Befund | Stand | Beleg |
|---|---|---|
| W6 Unterbaugruppe ohne Adresse | behoben | Beide Fälle (mit und ohne Länge): keine Adresse, `addressUnreadable` je Kanal. |
| Lange Zellen in Berichten (QA-Befund 1) | behoben | Siehe unten. |
| N14 leere Exportreste | behoben | Leere `data/` und `pages/` werden angenommen (nachgestellt). Fremde Inhalte lehnt der Test weiter ab. |
| N15 Meldung beim Artikelimport | behoben | Eigene Texte mit Grenze und Abhilfe; der Test prüft die Anzeige in beiden Sprachen. |

**W6, eigene Suche:** 40 000 zufällige Baugruppen mit ein bis drei Unterbaugruppen und bekannter richtiger Adresse (digitale Eingänge, ohne Adressen am Symbol).
- Trägt jede Unterbaugruppe ihren eigenen Bereich oder nur ein Teil von ihnen, entsteht keine falsche Adresse.
- Es bleibt nicht zu viel leer. Bei vollständig beschriebenen Kanälen und Länge in Bit bekommen alle Kanäle die richtige Adresse, wenn der Bereich an der Baugruppe steht und die Unterbaugruppen einen Platz nennen oder durchlaufend zählen, ebenso bei je eigenem Bereich.
- Leer bleiben, wie in ADR 0057 beschrieben: Längen in Byte, mehrere Unterbaugruppen mit eigenem Bereich ohne Länge, neu ab 0 zählende Unterbaugruppen ohne Platz.
- Eigene Dateien haben keine Unterbaugruppen; ihre Rundlauftests sind grün.

**Lange Zellen:** Stückliste des Beispielprojekts mit 800 und 3000 zusätzlichen gleichen Geräten, deutsch und englisch.
- 31 Zeilen werden zu 32 bzw. 35. Alle Kennzeichen stehen in unveränderter Folge in CSV und XLSX (zurückgelesen), keines fehlt oder ist zusätzlich doppelt.
- Menge (3065,5) und Preis (147 535,86) sind vor und nach der Teilung gleich.
- Der PDF-Export läuft durch, auf den Berichtsseiten fehlt kein Kennzeichen. Lesbar sind so lange Zellen dort nicht, weil sie auf die Spaltenbreite gestaucht werden. ADR 0053 nennt das; für lange Aufzählungen bleibt Excel oder CSV der Weg. Ein Umbruch in der Zelle wäre eine spätere Verbesserung (STATUS).

**Hinweis (blockiert nicht)**
- **N16 Teilweise beschriebene Unterbaugruppen mit gemeinsamem Bereich** (io, plc-io; `packages/io/src/plc/apcRanges.ts`, `assignable`). Führt die Datei nicht alle Kanäle auf und steht der Bereich an der Baugruppe, kann noch eine falsche Adresse ohne Hinweis entstehen. Nachgestellt mit Start 100, Länge 24: Unterbaugruppe 1 (16 Eingänge) nennt nur 8 bis 15, Unterbaugruppe 2 (8 Eingänge) nur 0 bis 3. Die zweite erhält E100.0 bis E100.3, richtig wäre E102.0 bis E102.3. Das betrifft nur unvollständige Dateien und nur Kanäle ohne Adresse am Symbol. Bei vorhandenen Kanälen zeigt die Vorschau die geänderte Adresse, bei neu angelegten nicht (`contracts/plcExchange.ts`, `PlcImportItem`).
  **Vorschlag:** Bei mehreren Unterbaugruppen mit Kanälen den Bereich der Baugruppe nur übernehmen, wenn eine genannte Länge genau der Summe der Kanalbreiten entspricht. Fehlt die Länge, ist der Fall nicht erkennbar; das in ADR 0057 als Grenze nennen.

**Weiter offen, für STATUS.md:** N16, lange Zellen im PDF, Versuche des Anwenders mit einem CAD- und einem SPS-Programm.

**Ergebnis: Freigabe**, unter der Bedingung, dass `pnpm run ci` und E2E auf dem Endstand grün sind.
