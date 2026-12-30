# Review M14 – Artikel mit Funktionen

# Erster Gang

Stand: 2026-12-30, Diff `c222f59...4d91d97`. Grundlage: Vorgabe M14, `docs/plans/M14.md`, ADR 0085–0091 mit Nachträgen. Versuche mit Wegwerftests, nicht Teil des Commits.

**Ausgeführt**
- Vorhandene Vitest-Dateien der betroffenen Bereiche (core, db, io, symbols, Desktop): 90 Dateien, 1 701 Tests grün, 1 übersprungen.
- Vorschlag gegen eine vollständige Suche: 6 000 Zufallslisten (1 701 mit Deckung), keine Abweichung, Überschuss immer richtig.
- Vorauswahl im Stamm (SQL) gegen die Rechnung über alle Artikel: 400 Anfragen an 400 Artikel mit Zubehör, gleiche Treffer und gleiche Reihenfolge.
- Kurzschreibweise: bis zu 4 000 Zufallslisten mit Sonderzeichen in beiden Sprachen, schreiben und lesen ergibt dasselbe.
- Tausch auf 1 496 Zufallsgeräten, Auszählung doppelter Namen.
- Alle 28 Vorlagen gezeichnet, dazu gezielte Einzelfälle zu K1 und W1 bis W3.

**Nicht ausgeführt:** gesamte Testsuite, typecheck, lint, E2E, Fensterläufe, verbindliche Zeitmessungen. Oberfläche, IPC und Migrationen habe ich gelesen und nur über die vorhandenen Tests geprüft.

## Ergebnis
**Nicht freigegeben.** Ein kritischer Befund: Bei Geräten ohne Kontakte (Netzteil, Motor, Sensor) können Anschlüsse vertauscht auf das Blatt kommen, ohne Meldung. Datenverlust habe ich nicht gefunden.

## Kritisch

- **K1 Anschlüsse von Netzteil, Motor und Sensor werden vertauscht gesetzt** (`packages/core/src/deviceFunctions/pool.ts:146`, `freeSlot`; angewendet in `naming.ts:86` und beim Tausch über `planNames.ts`). **Nachgewiesen** mit `placeDeviceFromArticle`, `placeSymbol` und `planArticleSwap`.
  - Ablauf: Ein Artikel nennt die Anschlüsse in anderer Reihenfolge als das Schaltzeichen. Beim Einfügen bekommt der erste Anschluss des Zeichens den ersten Namen des Artikels, der zweite den zweiten und so weiter.

  | Eingabe am Artikel | Anschlüsse am Schaltzeichen | Danach heißen sie |
  |---|---|---|
  | `Netzteil +/-/L/N` | L, N, +, - | +, -, L, N |
  | `@motor U1/V1/W1/U2/V2/W2` | U1, V1, W1, W2, U2, V2 | U1, V1, W1, U2, V2, W2 |
  | `@proximitySensor(-) 1/3/4` | 1, 4, 3 | 1, 3, 4 |

  - Folge: Am Eingang des Netzteils steht `+`, am Schaltausgang des Sensors steht `3`. Beim Motor sind die Wicklungsenden vertauscht. Motor und Sensor sind dabei in der Reihenfolge eingegeben, in der man sie üblicherweise aufzählt.
  - Keine Regel meldet es. Die Belegung gilt als richtig (`matched`), weil sie die Reihenfolge der Namen nicht ansieht.
  - Der Artikeleditor zeigt es auch nicht: Die Vorschau blendet die Namen aus (`shapeOf`). Das Handbuch nennt keine Reihenfolge.
  - Auch der Tausch ist betroffen: Ein richtig gezeichnetes Netzteil `L/N/+/-` wird bei einem Artikel `+/-/L1/N` in `+/-/L1/N` umbenannt, die Umbenennung ist vorausgewählt.
  - Vorschlag: Ohne Kontaktart zuerst jeden Namen dem Anschluss geben, der im Schaltzeichen gleich heißt. Nur was übrig bleibt, der Reihe nach zuordnen. Dieselbe Funktion für Vergabe, Vorschau und Tausch. Bleibt mehr als ein Name ohne Gegenstück, sollte die Oberfläche die Zuordnung zeigen. Im Editor die Namen am Schaltzeichen zeigen. Test über alle mitgelieferten Schaltzeichen ohne Kontakte, je mit gemischter Reihenfolge.

## Wichtig

- **W1 Vertauschter Wechsler wird nicht gemeldet** (`packages/core/src/deviceFunctions/match.ts:96`, `sameNames`). **Nachgewiesen.**
  - Ablauf: Artikel `W 11/12/14`, am Blatt heißt der Öffner `14` und der Schließer `12`. Oder `11` steht nicht am gemeinsamen Anschluss.
  - Folge: Status `matched`, keine Meldung. Für einen einzelnen Öffner mit den Namen `11/14` gilt dasselbe laut ADR 0086 als falsche Kontaktart und wird gemeldet.
  - Dazu passt ein Tippfehler am Artikel: `W 11/14/12 21/24/22` wird angenommen. Ein gezeichneter Wechsler `11/12/14` gilt daran als richtig, der nächste wird mit vertauschten Seiten gesetzt (`21/24/22`).
  - Vorschlag: Bei Wechslern die Stelle der Namen vergleichen. Gleiche Namen an anderer Stelle belegen den Kontakt, gelten aber als `kindMismatch`. ADR 0086 anpassen. Im Editor bei Endziffern 1/4/2 nachfragen.

- **W2 Tausch gibt derselben Spule zwei Bezeichnungen** (`packages/core/src/deviceFunctions/planNames.ts:52`, Schleife über `open`). **Nachgewiesen.**
  - Ablauf: Die Spule ist zweimal gezeichnet, beide `A1/A2` (zum Beispiel nach dem Duplizieren einer Seite). Neuer Artikel mit Spule `1/2`.
  - Folge: Die erste heißt danach `1/2`, die zweite weiter `A1/A2`. Der Dialog nennt die zweite „nicht abgedeckt“, die Prüfung meldet danach nichts.
  - `getRequiredPoles` berücksichtigt diesen Fall schon (`withoutRepeatedDevices`), der Tausch nicht.
  - Vorschlag: Weitere Darstellungen ohne Kontakt mit gleicher Art und gleichen Namen bekommen dieselbe Umbenennung.

- **W3 Falsche Warnung bei Wahlschaltern mit gemeinsamem Anschluss** (`packages/core/src/deviceFunctions/stock.ts:65`, `duplicates`; `rules/check/articleFunctions.ts`, `checkArticleDuplicateConnectionName`, Zeile 129). **Nachgewiesen.**
  - Ablauf: Schalter mit drei Stellungen, gemeinsamer Anschluss `1`, Ausgänge `2`, `3`, `4`. Am Artikel geht das nur als drei Funktionen `1/2`, `1/3`, `1/4`; genau so sieht es `findShared` vor.
  - Folge: Alles ist richtig gezeichnet und belegt. Trotzdem erscheint `article.duplicateConnectionName` für `1`. Der Anwender kann die Warnung nur als Ausnahme wegklicken.
  - Vorschlag: Innerhalb eines Stücks nicht melden, wenn die Funktionen nur einen Teil ihrer Namen teilen. Ganz gleiche Kontakte und Doppelungen zwischen Artikeln oder Stücken weiter melden.

## Hinweise

- **N1 Tausch vergibt Namen, die ein nicht abgedeckter Kontakt schon trägt** (`planNames.ts:18`, `present`; nachgewiesen). In 186 von 1 496 Zufallsfällen hatten danach zwei Kontakte einen gemeinsamen Namen. `device.duplicateConnectionName` meldet das, der Dialog nicht. In einem zweiten Versuch waren 27 von 110 solchen Umbenennungen vermeidbar, weil ein anderer Kontakt derselben Art frei war. Vorschlag: Namen nicht abgedeckter Kontakte meiden, sonst in der Vorschau darauf hinweisen.
- **N2 Artikel mit Zubehör, aber ohne Funktionen verbrauchen die Grenze der Vorauswahl** (`packages/db/src/articleLibrary/session.ts:437`, `listCandidates`; nur gelesen). Sie zählen zu den 20 000 Kandidaten und fallen erst danach weg. In einem großen Stamm ohne gepflegte Funktionen können passende Artikel fehlen; der Hinweis „abgeschnitten“ erscheint. Vorschlag: Artikel ohne Angabe schon in der Abfrage auslassen, die leere Liste („hat keine“) mit Zubehör aber behalten.
- **N3 Vorlage auf Auswahl bricht zwischen zwei Blöcken ab** (`ApplyTemplateDialog.tsx:133`; nur gelesen). Scheitert ein späterer Block, sind die früheren geschrieben. Der Dialog zeigt nur den Fehler, nicht die Zahl der schon geänderten Artikel. Verloren geht nichts.
- **N4 `docs/STATUS.md` ist veraltet**: Dort steht M14 noch in Aufgabe T1, `FEATURES.md` nennt alles fertig. Beim Abschluss nachziehen.

## Geprüft und in Ordnung
- **Datenverlust:**
  - `functions` ist in allen festen Feldlisten enthalten; ein vergessenes Feld wäre ein Übersetzungsfehler. Fehlend, leer und gefüllt bleiben getrennt.
  - Eine Preisliste ohne Angabe behält die Funktionen im Stamm. Beim Abgleich mit dem Stamm behält die Projektkopie ihre. Einfügen und Makro lassen die Projektkopie unverändert und weisen auf Abweichungen hin.
  - Migration 12 ergänzt nur eine Einstellung. Stamm Stand 2 lässt die Datensätze unberührt, auch ungültige; Kopie und Wiederherstellung sind getestet. Makro 1 wird gelesen, 2 geschrieben. Neuere Dateien werden abgelehnt und bleiben unverändert.
  - Vorhandene Fixtures sind unverändert. Von den Golden-Dateien änderten sich nur `projectJson` (vom Plan genannt) und der Symbolkatalog (neues Zeichen 97/98).
- **Zuordnung:** Vorrat, Menge, Zubehör, halbe Wechsler, Zeitkontakte und mehrpolige Hauptkontakte entsprechen ADR 0086 und 0087. Vergabe, Vorschlag und Tausch benutzen dieselbe Vergleichstabelle. Ein Wechsler `11/12/14` landet richtig am Schaltzeichen.
- **Schutzleiterebene:** wird nur ausgewertet, wenn der Klemmentyp Ebenen unterscheidet; sonst wie bisher (gelesen, Tests grün).
- **Kontaktspiegel:** Teilrechnung gleich voller Rechnung, auch bei Leiste, Variante und Artikelwechsel (vorhandener Zufallstest).
- **IPC:** Der neue Kanal prüft Felder, Grenzen und Doppel streng und baut die Daten neu auf. Keine Pfade, kein neuer Netzzugriff.
- **Leistung:** Vorschlag mit 20 000 Kandidaten 0,33 s (vorläufig, der Rechner war nicht frei).
- **Rechtliches:** keine Herstellernamen, Normtexte, Anwendernamen oder Benutzerpfade in den geänderten Dateien und Commit-Texten gefunden (Textsuche, auch in den Binärfixtures; Bilder nicht einzeln angesehen). Vorlagen sind neutral.

## Bedingungen für die Freigabe
1. K1 behoben, mit Test über alle Schaltzeichen ohne Kontakte, für Einfügen, Ziehen aus der Liste und Tausch.
2. W1, W2 und W3 behoben, je mit Test; ADR 0086 und 0089 sowie das Handbuch passen danach.
3. N1 bis N4 beheben oder in STATUS als offen eintragen.

**Entscheidung: nicht freigegeben.**

---

# Zweiter Gang

Stand: 2026-12-30, Diff `4d91d97..8f5d9e7`, dazu alle Befunde des ersten Gangs. Versuche mit Wegwerftests, nicht Teil des Commits. Bei W5 lief zum Vergleich auch der Stand des ersten Gangs.

**Ausgeführt**
- K1: 88 mitgelieferte Schaltzeichen ohne Kontakte, je 8 Reihenfolgen: Einfügen, ein fremder Name dabei, Tausch.
- Tausch und Kopien auf 1 200 Zufallsgeräten, dazu 400-mal Makro oder Zwischenablage am vorhandenen Gerät (814 Kopien) und 2 253 Wahlschalter mit gemeinsamem Anschluss.
- Datenverlust diesmal ausgeführt statt gelesen, siehe unten.
- Vorhandene Vitest-Dateien der betroffenen Bereiche: 76 Dateien, 1 356 Tests grün, 1 übersprungen.

**Nicht ausgeführt:** gesamte Testsuite, typecheck, lint, E2E, Fensterläufe, Zeitmessungen. Die Dialoge habe ich nur gelesen, ihre Rechnungen ausgeführt.

## Ergebnis
**Nicht freigegeben.** Kein kritischer Befund mehr und kein Datenverlust. Es bleiben drei wichtige: W4 und W5 sind durch die Korrekturen neu entstanden, W6 ist der Rest von K1.

## Befunde des ersten Gangs

| Befund | Stand |
|---|---|
| K1 vertauschte Anschlüsse | behoben, wenn die Namen im Schaltzeichen vorkommen: 704 Einfügungen ohne Fehler, auch mit einem fremden Namen und beim Tausch. Bei mehreren fremden Namen bleibt W6 |
| W1 vertauschter Wechsler | behoben, alle drei falschen Lagen werden gemeldet. `W 11/14/12` wird richtig gesetzt. Folgefehler: W4 |
| W2 zweite Spule | behoben, beide heißen danach `1/2`. Folgefehler: W5 |
| W3 gemeinsamer Anschluss | behoben. Ganz gleiche Kontakte und gleiche Namen zwischen zwei Artikeln werden weiter gemeldet |
| N1 vergebene Namen | behoben: vermeidbare Doppelungen 7 → 0. Unvermeidbare (93) nennt jetzt der Dialog (gelesen) |
| N2 Vorauswahl | behoben: 20 050 Artikel mit Zubehör ohne Angabe verdrängen nichts mehr |
| N3 Abbruch der Vorlage | behoben (gelesen, neuer Test grün) |
| N4 `STATUS.md` | offen, gehört zum Abschluss |

## Wichtig

- **W4 Zeitwechsler in anderer Reihenfolge lässt sich nicht mehr einfügen** (`packages/symbols/src/functionSymbols.ts:79`, `isTimedChangeover`). **Nachgewiesen.**
  - Ablauf: Am Artikel steht `W 15/18/16`. Der Vorrat rechnet jetzt nach den Ziffern, also `15/16/18` und Zeitwechsler. Die Wahl des Schaltzeichens liest weiter die eingegebene Reihenfolge und nimmt den gewöhnlichen Wechsler. Beides passt nicht zusammen.
  - Folge: `Gerät einfügen` und die Geräteliste melden „kein Schaltzeichen“. Import und Editor sagen dagegen, das Programm richte sich nach den Ziffern.
  - Vorschlag: `changeoverByDigits` auch bei der Wahl des Schaltzeichens anwenden.

- **W5 Tausch gibt mehreren gleichen Geräteteilen denselben Namen** (`packages/core/src/deviceFunctions/planNames.ts:81`, `repeatedDevices`). **Nachgewiesen, durch die Korrektur von W2 neu.**

  | Dreimal gezeichnet, Vorgabe gleich | Artikel | erster Gang | jetzt |
  |---|---|---|---|
  | Sicherung 1-polig | `Sicherung 1/2 3/4 5/6` | 1/2, 3/4, 5/6 | 1/2, 1/2, 1/2 |
  | Leuchte | `Leuchte 1/2; Leuchte 3/4; Leuchte 5/6` | 1/2, 3/4, 5/6 | 1/2, 1/2, 1/2 |

  - Der Dialog zeigt `3/4` und `5/6` als frei. `device.duplicateConnectionName` meldet die Doppelung; sie bestand allerdings schon vor dem Tausch.
  - Betroffen sind alle Teile ohne Kontakt, die beim Zeichnen ihre Vorgabe behalten, zum Beispiel eine Sicherungsgruppe oder eine Signalsäule.
  - Vorschlag: Eine weitere Darstellung bekommt zuerst eine eigene freie Funktion. Nur wenn keine passende frei ist, gilt sie als Wiederholung der ersten. Die Spule aus W2 bleibt damit richtig. Test mit beiden Fällen.

- **W6 Unsichere Zuordnung wird beim Einfügen verschwiegen** (`packages/core/src/deviceFunctions/naming.ts:65`, `nameFromStock` verwirft `uncertain`). **Nachgewiesen, Rest von K1.**
  - Ablauf: Eine Tabelle mit `@proximitySensor(-) BN/BU/BK` einlesen, dann das Gerät einfügen. Das Schaltzeichen hat die Anschlüsse 1, 4, 3.
  - Folge: Der Schaltausgang heißt `BU`, Minus heißt `BK`. Ebenso landet bei `Netzteil +V/-V/L1/N1` das `+V` am Eingang. Keine Meldung beim Import, beim Einfügen oder in der Prüfung. Nur der Artikeleditor und der Tausch weisen darauf hin. Wer importiert, öffnet den Editor oft nicht.
  - Vorschlag: `uncertain` bis zum Dialog `Gerät einfügen` und zur Statuszeile durchreichen. In der Importvorschau wie bei den Wechslern zählen und nennen.

## Hinweise
- **N5 Vertauschte Pole einer dreipoligen Sicherung werden gemeldet** (`connectionPlaces.ts`, `isMisplaced`; nachgewiesen). Stehen am Blatt `3/4`, `1/2`, `5/6` nebeneinander, meldet die Regel vertauschte Anschlüsse. Elektrisch ist das gleichwertig, und beim dreipoligen Schalter bleibt es ohne Meldung. Ganze Pole sollten tauschbar sein.
- **N6 Von Hand vertauschte Anschlüsse bei zweipoligen Zeichen bleiben unbemerkt**, auch wo die Seite zählt: Lichtschranken-Sender 1/3 und Gleichstrommotor A1/A2 (nachgewiesen). Gesetzt werden sie richtig. Im Handbuch 21 nennen.

## Datenverlust, diesmal ausgeführt
- **Projekte Stand 1 bis 11:** alle elf geöffnet, gespeichert, neu geöffnet. Das Öffnen ändert die Datei nicht, die Sicherung ist bytegleich. In den alten Tabellen änderten sich nur Einträge in `file_meta` und `project_settings`. Der Vergleich mit den abgelegten Inhalten zeigt keinen fehlenden Wert; bei Stand 2 bis 8 weicht nur die Zahl der Layer ab. Für Stand 1 gibt es keine Inhaltsdatei, dort zählt der Tabellenvergleich.
- **Stamm Stand 1 → 2:** alle Datensätze und alten Spalten gleich, Kopie bytegleich.
- **Fehler in der Stamm-Migration**, am Anfang und nach der letzten Anweisung: Datei bytegleich wiederhergestellt, danach normal zu öffnen.
- **Prozess hart beendet** während der Migration eines Stamms mit gut 60 000 Artikeln, acht Zeitpunkte, vier davon mit offenem Journal: Danach öffnet jede Datei, wird fertig migriert, alle Datensätze sind gleich.
- **Import über vorhandene Artikel:** Spalte fehlt, Zelle leer, `-`, neue Angabe, Fehler, je in beiden Modi und für fehlend, leer, gefüllt. Alle 30 Fälle wie in ADR 0088.
- **Projektkopie gegen Stamm:** 16 Kombinationen aus fehlend, leer, gefüllt und anders, je für Zuordnen mit beiden Antworten, Aktualisieren und Tausch. Keine Angabe geht ohne Wunsch des Anwenders verloren, Undo stellt den alten Stand her.

## Geprüft und in Ordnung
- **Duplizieren, Einfügen, Makro (`c705636`):** Solange ein passender Kontakt frei ist, bekommt jede Kopie einen eigenen. Von Hand gesetzte Namen blieben in 219 von 219 Fällen erhalten, vorhandene Kontakte unverändert. Doppelte Namen entstehen erst, wenn alle Ordnungsziffern bis 8 vergeben sind, wie in ADR 0081.
- **Tausch:** Alles, was der Plan als übernommen oder umbenannt nennt, ist danach richtig belegt.
- **Gemeinsamer Anschluss:** keine widersprüchlichen oder doppelten Namen an einem Schaltzeichen, beim Setzen, Tauschen und Duplizieren.
- **Vorauswahl:** Unsichere Umbenennungen sind in fünf von fünf Fällen gekennzeichnet, die Spule `1/2` richtig nicht.

## Bedingungen für die Freigabe
1. W4, W5 und W6 behoben, je mit Test; ADR 0089 und das Handbuch passen danach.
2. N4 bis N6 beheben oder in STATUS als offen eintragen.

**Entscheidung: nicht freigegeben.**

---

# Dritter Gang

Stand: 2026-12-30, Diff `8f5d9e7..7bfbcf5`, dazu der Meilenstein als Ganzes. Versuche mit Wegwerftests, nicht Teil des Commits.

**Ausgeführt**
- W4 bis W6, N5 und N6 mit eigenen Fällen.
- Alltägliche Geräte vollständig gezeichnet; Motorabgang vom Zeichnen über Vorschlag, Zuordnen und Hilfsblock bis zum Tausch in beide Richtungen.
- Zufallsrechnung mit 4 000 Geräten, die **zwei Artikel** tragen, zum Teil mit Zubehör. `properties.test.ts` tauscht nur an Geräten mit einem Artikel.
- Vorhandene Vitest-Dateien der betroffenen Bereiche, darunter `properties.test.ts`: 78 Dateien, 1 005 Tests grün.
- 17 neue oder geänderte Handbuchbilder angesehen, Metadaten aller Bilder gelesen.

**Nicht ausgeführt:** gesamte Testsuite, typecheck, lint, Build, E2E, Fensterläufe, Zeitmessungen. Dass die Anwendung mit der neuen Paketliste startet, ist deshalb nur gelesen und über den Wächtertest geprüft.

## Ergebnis
**Freigegeben**, unter der Voraussetzung, dass die vollen Läufe des Orchestrators grün sind. Kein kritischer und kein wichtiger Befund offen, zwei neue Hinweise.

## Befunde des zweiten Gangs

| Befund | Stand |
|---|---|
| W4 Zeitwechsler | behoben: `W 15/18/16`, `18/16/15` und `25/28/26` bekommen das Zeitzeichen mit richtigen Namen |
| W5 gleiche Teile | behoben: drei Sicherungen und drei Leuchten bekommen je eine eigene Funktion. Zwei Zeichnungen einer Spule heißen weiter gleich, wenn der Artikel nur eine hat |
| W6 unsichere Zuordnung | behoben: `BN/BU/BK` und `+V/-V/L1/N1` sind beim Einfügen gekennzeichnet. Dialog, Statuszeile und Importvorschau nennen sie (gelesen) |
| N5 Sicherungspole | behoben: ganze Pole dürfen tauschen, `1/4/3/2` wird weiter gemeldet |
| N6 gerichtete Anschlüsse | behoben für Gleichstrommotor und Lichtschranken-Sender |

## Hinweise
- **N7 Zeitrelais mit allgemeiner Spule wird nicht vorgeschlagen** (`packages/core/src/deviceFunctions/match.ts`, `CoilKinds`; nachgewiesen). Gezeichnet sind Zeitrelaisspule und Zeitwechsler, am Artikel steht `Relaisspule A1/A2; W 15/16/18` oder `Spule …`. Der Artikel fehlt im Vorschlag, der Tausch nennt die Spule „nicht abgedeckt“, obwohl sie gleich heißt. Falsch umbenannt wird nichts, die Prüfung bleibt still. Die Kurzschreibweise hat kein Wort für die Zeitrelaisspule, deshalb trifft das viele. Vorschlag: allgemeine Spule auch für Zeitrelaisspulen gelten lassen, oder im Handbuch 21 nennen.
- **N8 Nach einem Tausch meldet die Prüfung nicht abgedeckte Teile ohne Kontakt nicht** (nachgewiesen). Beispiel: eine einpolige Sicherung `3/4` behält ihren Pol, die dreipolige bleibt übrig. Der Tauschdialog sagt „nicht abgedeckt“, danach erinnert nichts mehr daran. Bei Kontakten meldet `article.contactsExceeded` denselben Fall. Das entspricht ADR 0086, steht aber nicht im Handbuch 21.

## Dokumentierte Ausnahmen
Fachlich vertretbar, und das Programm sagt es:
- **Name behält seinen Platz an einer größeren Funktion:** Ein Schließer 11/14 bleibt am Wechsler, der ganze Wechsler ist nicht abgedeckt. Dialog und Prüfung nennen das, bei Teilen ohne Kontakt nur der Dialog (N8). Einen richtigen Namen stillschweigend zu ändern wäre schlechter.
- **Derselbe Name zweimal am Artikel:** `article.duplicateConnectionName` meldet es.
- **Gleiche Teile ohne Kontakt:** Hat der Artikel zwei Spulen, bekommt die zweite Zeichnung die zweite. Ob zwei Zeichnungen dasselbe Teil meinen, kann das Programm nicht wissen; die Vorschau zeigt beide Zeilen.

## Geprüft und in Ordnung
- **Alltag:** Schütz, Not-Halt mit zwei Öffnern, Zeitrelais, FI/LS 4-polig, FI mit N-Pol, LS mit Hilfs- und Wechslerkontakt, Motorschutz, Überlastrelais, Sicherheitsrelais, Wahlschalter und Netzteil 1-phasig: alles belegt, keine falsche Meldung. Ein Netzteil mit PE hat kein Schaltzeichen, wie im Handbuch genannt.
- **Schütz mit Hilfsblock:** Der dritte Kontakt löst die Warnung aus, der Vorschlag nennt den Block, danach ist die Warnung weg. Beim Tausch des Schützes behält der Kontakt am Block seinen Namen. Tragen Schütz und Block gleiche Namen, wird es gemeldet.
- **Zwei Artikel, 4 000 Fälle:** kein richtiger Name des bleibenden Artikels geändert, alles Übernommene danach richtig belegt. Keine Doppelung, außer der Artikel nennt den Namen selbst zweimal. Kein passender Hilfskontakt oder Anschluss frei, während einer als nicht abgedeckt gilt. Undo stellt jeden Namen wieder her.
- **Einfügefolge:** Tausch, Entfernen und Variantenwechsel bestimmen die Funktion am Zeiger neu. Ohne Artikel endet die Folge ohne „fertig“ (gelesen, Tests grün).
- **Import:** Die Symbolbibliothek lädt erst bei der Vorschau. Gleiche Funktionen werden nur einmal gerechnet, die Liste ist begrenzt.
- **Paketliste:** `@ecad/symbols` kommt ins Main-Bundle. Der neue Test vergleicht die benutzten Pakete mit der Liste.
- **Öffentlichkeit:** kein Name und keine private E-Mail des Anwenders, keine Benutzerpfade, keine Herstellernamen in den Dateien des Meilensteins, auch nicht in den Binärfixtures und Commit-Texten. Autor ist überall die anonyme GitHub-Adresse. In den Bildern stehen nur erfundene Firmen („Muster“, „Beispiel AG“, „Beispielwerk“) und „Muster“ als Person. Die Bilddateien enthalten keine Textfelder.

## Vor dem Abschluss
1. Volle Läufe grün, darunter Build und Start der gebauten Anwendung wegen der Paketliste.
2. N7 und N8 beheben oder in STATUS als offen eintragen. Keine Bedingung für die Freigabe.

**Entscheidung: freigegeben.**
