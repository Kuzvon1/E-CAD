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
