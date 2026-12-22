# Review M7 – SPS und Buskomponenten

Stand: 2026-12-22, Diff `354f6db..da090f6` (T1–T8, 220 Dateien). Der Reviewer-Agent hat nur gelesen und Verdachtsfälle mit Wegwerftests in einem eigenen, inzwischen entfernten Worktree geprüft. Grundlage: `docs/plans/M7.md`, ADR 0039–0044, `contracts/plc*.ts`, CLAUDE.md.

Auf `da090f6` selbst ausgeführt: `pnpm typecheck` und `pnpm lint` grün. Im Gesamtlauf von `vitest` fiel aus dem Projektbestand nur eine Zeitmessung auf (`packages/reports/test/netBenchmark.test.ts`, 10,42 ms statt höchstens 10 ms, unter paralleler Last); allein ausgeführt ist sie grün. E2E habe ich auftragsgemäß nicht ausgeführt.

Nicht gemeldet, weil noch in Arbeit: E2E G2, Begrenzung langer Symboltexte, Anschlussnamen am Relaissymbol, Vorlage Wechslerrelais.

## Ergebnis
**Freigabe unter Bedingungen.** Kritische Befunde gibt es nicht. W1 bis W4 vor dem Abschluss beheben, jeweils mit Regressionstest (Bedingungen am Ende).

Gut gelöst:
- Migration 8 ist additiv, das Literal ist eingefroren. Backup, v7→v8, v1→v8 und die eingefrorene v8-Fixture sind getestet.
- Alle Invarianten werden beim Schreiben und beim Laden über dieselben Funktionen geprüft.
- Vorschau und Importbefehl laufen durch dieselbe Funktion. Gelöscht wird beim Import nie, fehlerhafte Dateien werden ganz abgelehnt.
- Die Leser für CSV und AML sind eng: keine DTD, keine Entitäten, begrenzte Tiefe, Größe und Elementzahl.
- Die Golden-Tabellen werden in core, io, reports und desktop gegen dieselben Dateien geprüft.

## Kritisch
Keine.

## Wichtig

- **W1 Die Kanalbelegung nennt falsche Geräte, sobald 24 V oder 0 V über eine Sicherung geführt sind** (Paket core, plc-io; `packages/core/src/plc/assignments.ts:171` und `:182`). Gesperrt sind nur Netze mit **direktem** Potenzial. Hinter einer Sicherung oder einem Automaten beginnt ein neues Netz, an dem das Potenzial nur weitergegeben ist. Dieses Netz wird durchsucht, obwohl es ein Versorgungsstrang ist. Abgesicherte Steuerspannung ist der Normalfall. Mit Wegwerftests nachgestellt:

  | Schaltung | Soll | Ist |
  |---|---|---|
  | Relaisausgang: 13 an 24 V hinter -F1, 14 an -K2; am selben Strang hängt -P1 | -K2 | -K2, -P1 |
  | wie oben, 14 über Öffner -K7 an -K2 | -K2 | nur -P1 |
  | wie oben, ohne -P1, aber -S5 schaltet -K9 vom selben Strang | -K2 | -K2, -K9 |
  | Relaisausgang an Lüfter (Feldrolle `null`), am Strang hängt -P1 | keines | -P1 |
  | zwei Analogeingänge, `1-`/`2-` und die Sensoren -B1/-B2 an 0 V hinter einem Automaten | je Kanal ein Sensor | beide Kanäle: -B1, -B2 |
  | Digitaleingang überwacht den Ausgang von -F1 | keines | alle Kontakte am Strang (-S1, -K5) |

  Die Belegungsliste, das Fenster und die CSV zeigen das falsche Gerät ohne Warnung. Auch der Funktionstext wird daraus abgeleitet. Weil ein Gerät gefunden wurde, schweigt zusätzlich `plc.channelWithoutDevice`. Die vorhandenen Tests decken nur direkt angeschlossene Potenziale ab.
  **Vorschlag:** Versorgungsnetze vorab bestimmen: von allen Netzen mit direktem Potenzial aus nur über Schutz- und Trennorgane weitergehen (`fuse`, `fuseDisconnector`, `circuitBreaker`, `residualCurrentDevice`, `residualCurrentBreakerOvercurrent`, `motorProtectiveSwitch`, `mainSwitch`, `loadBreakSwitch`, `terminalFuse`) und diese Netze wie direkte Potenziale sperren. Nicht pauschal `propagatedPotentialIds` sperren, denn das Potenzial läuft auch durch Taster und Kontakte. Probeweise umgesetzt: alle sechs Fälle liefern das Soll, die SPS-Tests in core und reports (Suche, Fixture, Regeln, Berichte) bleiben grün. Die Tabelle oben als Tabellenfälle übernehmen und ADR 0041 ergänzen.

- **W2 Mit einer deutschen Tabellenkalkulation gespeicherte CSV verändert Anschlussbezeichnungen** (Paket io, import-export; `packages/io/src/plc/csv.ts:74` und `:281-282`). Mehrere Anschlüsse stehen als `9,10` oder `19,20` in einer Zelle. In deutscher Ländereinstellung ist das eine Dezimalzahl; nach dem Speichern steht dort `9,1` bzw. `19,2`. Betroffen sind Karten mit durchnummerierten Anschlüssen (1/2, 3/4, …). Die Umwandlung selbst habe ich nicht in einer Tabellenkalkulation ausgeführt, sondern in der Datei nachgebildet. Folgen:
  1. Bei einer Karte mit zehn Kanälen und Anschlüssen 1–20 lehnt der Leser die ganze Datei mit `duplicateTerminal` ab (nachgestellt). Der Anwender hat diese Spalte nie angefasst.
  2. Gibt es den verkürzten Namen auf der Karte nicht, wird die Änderung als normales `update` angeboten und beim Übernehmen in die Zeichnung geschrieben.

  Damit ist der Hauptzweck der CSV (in der Tabellenkalkulation bearbeiten und zurücklesen) für solche Karten nicht nutzbar.
  **Vorschlag:** Beim Schreiben eine Form wählen, die nicht als Zahl lesbar ist, z. B. ` / ` als Trenner oder den vorhandenen `'`-Schutz auch für Zellen der Form `^\d+,\d+$`. Der Leser versteht weiterhin das Komma. Die gewählte Form einmal in einer echten Tabellenkalkulation öffnen und speichern. Bei ` / ` muss der Leser eindeutig bleiben, weil `/` in Anschlussnamen erlaubt ist. Test: Karte mit Anschlüssen 1–20.

- **W3 Der Import überschreibt den Funktionstext eines vorhandenen Betriebsmittels, ohne es in der Vorschau zu zeigen** (Paket core, plc-io; `packages/core/src/plc/import.ts:400` und `:412`). Gibt es das Betriebsmittel schon, aber noch keine Baugruppe dazu (z. B. lose SPS-Symbole aus M2 oder „Baugruppe löschen, Betriebsmittel behalten“), legt `addAndUpdate` die Baugruppe an und setzt `description` aus der Datei. Die Vorschau meldet nur „neu: Baugruppe“ mit leerer Änderungsliste. Nachgestellt: „Eingänge Antrieb“ wird durch eine AML-Datei mit leerer Beschreibung zu `''`. Undo hilft nur, wenn der Verlust auffällt. Die CSV ist nicht betroffen, sie enthält keine Beschreibung.
  **Vorschlag:** Die Änderung über `diff` in `changes` des `add`-Eintrags aufnehmen (der Dialog zeigt sie dort bereits an) und einen vorhandenen Text nicht durch einen leeren ersetzen. Regressionstest mit dem Fall oben.

- **W4 `plc.typeMismatch` warnt bei richtigen Schaltungen** (Paket core, plc-io; `packages/core/src/plc/assignments.ts:191`, `packages/core/src/rules/check/plcRules.ts:101`). Nachgestellt:
  1. Ein Lichtgitter als Black Box schaltet einen Eingang, parallel liegt eine Meldeleuchte -P1. Befund: „-P1 passt nicht zur Signalart“. Mit einem Näherungsschalter statt der Black Box ist dieselbe Schaltung befundfrei (so in der Fixture).
  2. Ein Eingang liest den Anschluss einer Spule zurück. Befund: „-K1 passt nicht zur Signalart“.

  Der Plan verlangt, Fehlalarme zu vermeiden. Das Fenster „SPS und Bus“ zeigt denselben Hinweis.
  **Vorschlag:** Nicht melden, wenn im durchsuchten Netz ein Gerät ohne eindeutige Funktion (`blackBox`) liegt. Bei Digitaleingängen Spulen und Leuchten nicht als unpassend werten, sondern höchstens als `plc.channelWithoutDevice` (info). Übrig bleiben die klaren Fälle, etwa ein Analogsensor am Digitaleingang.

## Hinweise

**Datensicherheit und Modell**
- **N1 Migration 8 und Laden in Ordnung.** Die Tabellen entsprechen ADR 0044, zusätzlich gibt es einen Teilindex auf `controller_id`. Die Migration importiert nur den Typ aus core. `plc` ist ladetolerant, Entitäten und Zuordnungen sind streng. Eindeutige Werte sind im `ChangeWriter` tauschfähig.
- **N2 Kaskaden, Undo und Zwischenablage in Ordnung.** Gelöschte Betriebsmittel nehmen Baugruppe, Kanäle und Teilnahmen mit. Einfügen behält die Zuordnung nur im selben Projekt mit `keep` und nur, wenn sie noch gültig ist. Die Zufallsfolgen (4 × 300 Schritte) prüfen jeden Zustand durch Neuladen und Undo/Redo bytegleich.
- **N3 Kanal eines Mehrkanalsymbols löschen** löst die Zuordnung aller Kanäle dieses Symbols (`plcSupport.ts`, `unassignChannel`). Das folgt aus der Invariante. Die Rückfrage könnte sagen, dass auch die übrigen Kanäle betroffen sind (desktop).

**Adressen**
- **N4 Überlappung richtig umgesetzt.** Bit im Wort, dezentrale Station, zweite Steuerung sowie getrennte Ein- und Ausgänge sind getestet. Vorprüfung, Regel und Bericht nutzen dieselben Funktionen.
- **N5 Konfliktliste wächst quadratisch** (`assignments.ts:87-118`). Es entsteht ein Eintrag je Kanalpaar. Gemessen, je 16 Kanäle mit gleichen Adressen:

  | Baugruppen | Konflikte | Regelprüfung |
  |---|---|---|
  | 60 | 28 320 | 0,15 s |
  | 250 | 498 000 | 2,1 s |
  | 500 | 1 996 000 | 11 s |

  Realistisch ist das kaum, eine absichtlich gebaute Importdatei kann die Oberfläche so aber lahmlegen. Vorschlag: je Adresse eine Gruppe melden oder die Zahl begrenzen (plc-io).
- **N6 Adressübersicht zeigt Lücken nicht.** „Von/Bis“ sind kleinste und größte Adresse je Baugruppe. E0.0 und E10.0 erscheinen als durchgehender Bereich. Optional in Teilbereiche trennen (reports-bom).

**Import und Austausch**
- **N7 Aufwand des Imports wächst quadratisch** (`import.ts:105`, Ursache `commands/builder.ts:306-312` und `:476`: jede Abfrage durchläuft alle Einträge des Entwurfs). Gemessen: 960 Kanäle rund 0,05 s, 4 000 Kanäle 0,45–0,6 s, 10 000 Kanäle 2,7–3,9 s für die Vorschau und noch einmal rund 3–3,5 s für die Übernahme, jeweils im Renderer. Bis 4 000 Kanäle vertretbar. Vorschlag: Einträge im `ChangeBuilder` je Art führen (core-engine).
- **N8 Vorschau kennt zwei Grenzen nicht.** Ergeben vorhandene und neue Kanäle mehr als 256 je Baugruppe, zeigt sie „100 neu“, die Übernahme scheitert dann mit `tooMany`. Es geht nichts verloren. Doppelte Adressen nach dem Import nennt sie ebenfalls nicht, erst die Projektprüfung meldet sie (plc-io).
- **N9 Neuer Busteilnehmer legt Betriebsmittel und Strukturknoten an** (`import.ts:509`). Die Vorschau nennt nur den Teilnehmer. Ein Tippfehler im Kennzeichen erzeugt so ein zusätzliches Betriebsmittel. Dasselbe gilt für Strukturknoten neuer Baugruppen. Im Eintrag erwähnen (plc-io).
- **N10 Kanalreihenfolge wird nicht abgeglichen.** Abweichende Reihenfolge in der Datei bleibt ohne Meldung unberücksichtigt. In ADR 0042 als Grenze nennen.
- **N11 Roundtrip-Tests aussagekräftig, mit einer Lücke.** io prüft Fixture und Zufallsmodelle in allen Dialekten, Sprachen und Schreibweisen, core den Weg über ein leeres Projekt mit Undo. Der Fall „mit der Tabellenkalkulation gespeichert“ ist nur nachgebildet und enthält keine Zahlenpaare in der Anschlussspalte (siehe W2).
- **N12 CAEX-Kopf entspricht ADR 0042.** Namensraum, Reihenfolge der Elemente, Pflichtattribute, Alias der Basisbibliothek und Rollenpfade stimmen mit der dortigen Tabelle überein. Eine Prüfung gegen das Schema fehlt weiterhin; auch ich habe sie nicht durchgeführt. Für M9 vormerken.

**Electron und IPC**
- **N13 In Ordnung.** `plc:export` und `plc:import` laufen über `registerInvoke` mit Absenderprüfung und strengem Validator, das Modell prüft core. Pfade bleiben in Main, geschrieben wird atomar, die Größe wird vor und nach dem Lesen geprüft. Die Überschreib-Rückfrage gilt jetzt auch bei ergänzter Endung (Review M6 N8). Das Parsen läuft synchron in Main (Review M6 N5, für M9 geplant).

**Leistung**
- **N14 Belegung schnell genug.** 10 000 Kanäle ohne Zeichnung brauchen rund 30 ms, das Budget mit 2 000 verdrahteten Kanälen ist getestet. Berichte rechnen verzögert und einmal je Seitensatz, die Regelprüfung einmal je Lauf.
- **N15 SPS-Baum wird nach jeder Änderung neu gebaut, auch wenn der Reiter nicht sichtbar ist** (`PlcNavigator.tsx:22`; alle Reiter bleiben eingehängt). Nicht gemessen. Nur bei sichtbarem Reiter rechnen (schematic-editor).

**Oberfläche und Vorlagen**
- **N16 Anschlussfeld trennt an Leerzeichen** (`PlcModuleDetail.tsx:295`). Das Muster erlaubt Leerzeichen im Namen (`A 1`, etwa aus einem Import). Beim Bearbeiten der Zelle werden daraus zwei Anschlüsse. Nur am Komma trennen und mit Komma anzeigen (schematic-editor).
- **N17 Vorlage für Widerstandsfühler fehlt** (`presets.ts:66`). Alle Analogvorlagen haben zwei Anschlüsse; für ein Symbol mit mehr Anschlüssen muss der Anwender die Kanaltabelle anpassen (plc-io).

**Architektur, i18n, Rechtliches**
- **N18 In Ordnung.** Keine neue Abhängigkeit, Paketgrenzen durch ESLint bestätigt. de und en haben dieselben Schlüssel, alle geprüften Gründe, Felder, Problemcodes, Befehls- und Regeltexte sind vorhanden. Eine Stichwortsuche im Diff findet keine Hersteller- oder Protokollmarken und keine Herstellerformate; Protokollnamen sind freier Text.

## Bedingungen für die Freigabe
1. W1 beheben, die sechs Fälle als Tests aufnehmen, ADR 0041 ergänzen (plc-io).
2. W2 beheben, Golden-CSV anpassen, einmal in einer echten Tabellenkalkulation prüfen (import-export).
3. W3 beheben (plc-io).
4. W4 beheben (plc-io).
5. N5, N7 und N15 mit den Messwerten als bekannte Grenzen in STATUS.md aufnehmen, falls sie nicht in M7 behoben werden (Orchestrator).

## Nachprüfung
Stand: 2026-12-22, Diff `8be2ab2..dadd3d1`, nur gelesen, Verdachtsfälle mit Wegwerftests geprüft. Auf `dadd3d1` sind `vitest` (241 Dateien, 3863 Tests), `pnpm typecheck` und `pnpm lint` grün; E2E nicht ausgeführt.

**Behoben:** W1 bis W4, N3, N5, N7 bis N9, N15 und N16; N10 steht als Grenze in ADR 0042. N11 ist durch eine in Excel gespeicherte Fixture geschlossen. Die sechs Schaltungen aus W1 liefern das richtige Gerät. Ein Feldgerät wird auch bei Sicherung vor dem Aktor, M-schaltendem Ausgang mit eigener Sicherung, Motorschutzschalter vor dem Relaisausgang und Sicherungsklemme vor oder hinter dem Sensor gefunden. Der CSV-Roundtrip mit 4 000 Zufallsmodellen aus kritischen Zeichen ist in allen Dialekten ohne Abweichung; Werte mit führendem `'` lässt das Modell nicht zu. Der Import von 10 000 Kanälen braucht für Vorschau und Übernahme je höchstens 0,15 s, auch bei lauter gleichen Adressen.

**Neu, vor der Freigabe zu beheben:**
- **W5 Endlosschleife beim Umbruch des Kanalkommentars** (core, `packages/core/src/symbols/plcTextWrap.ts:88-92`, Breite aus `:121-122`). Passen nur ein bis zwei Zeichen in die Zeile, wird `part` leer, die Schleife kommt nicht voran und der Speicher läuft voll. Seit der Nachbesserung hängt die Breite linksbündiger Texte von ihrer x-Lage ab. Nachgestellt: Projekt mit gültigem Symbol, `plc.comment.1` linksbündig bei x = 14 mm, Kommentar „Folgeband freigeben“. Das Projekt lädt, das Zeichnen des Symbols endet mit „out of memory“. Die mitgelieferten Symbole sind nicht betroffen, wohl aber eigene oder importierte, etwa eine Kopie des Relaissymbols mit nach rechts verschobenem Text. Mit sehr großer Schrift gab es den Fehler schon vorher. Vorschlag: je Durchlauf mindestens ein Zeichen abtrennen, bei leerer Zeile abbrechen und die Breite nach unten begrenzen (ab x = 19 mm ist sie null oder negativ). Die Mindestlänge allein reicht nicht, bei x = 24 mm bleibt die Schleife hängen. Tests: x = 14, 19 und 24 mm sowie größte Schrifthöhe.

**Hinweise (blockieren nicht):**
- **N19 Geschaltete 24 V bleiben eine Grenze der Suche.** Hinter einem Not-Halt-Schütz tritt der Fehler aus W1 weiter auf: Relaisausgang an -K1, am geschalteten Strang hängt -P1, Ergebnis „-K1, -P1“; mit Verriegelungskontakt nur „-P1“. Abhilfe für den Anwender, geprüft: am geschalteten Strang ein eigenes Potenzial (z. B. `24V_NA`) setzen. In ADR 0041 und STATUS.md nennen.
- **N20 Trennschalter als Handüberbrückung.** Liegt ein Lasttrennschalter von 24 V direkt auf dem Ausgangsnetz, gilt dieses als Versorgung und die Spule wird nicht mehr gefunden (Info `plc.channelWithoutDevice`). Selten, kein falsches Gerät.
- **N21 Leerer Funktionstext in der AML-Datei** wird bei vorhandenen Baugruppen weder übernommen noch gemeldet, der Eintrag zählt als unverändert (`import.ts:476`). Bei Stationen wird die Beschreibung dagegen geleert und angezeigt. Vereinheitlichen oder in ADR 0042 nennen.
- **N22 Warnung `charactersLost`** erscheint auch bei eigenen Exporten im Dialekt `rfc4180` (ohne BOM), wenn ein Text ein echtes „?“ enthält (`csv.ts:283`). Nur ein Hinweis, der Import läuft.

**Ergebnis:** Freigabe, sobald W5 mit Regressionstest behoben ist.

**Nachtrag Orchestrator (2026-12-22):** W5 behoben (`plcTextWrap.ts`: jeder Durchlauf trennt mindestens ein Zeichen ab, Abbruch bei leerer Zeile, Mindestbreite 8 mm), Regressionstest in `packages/core/test/plcSymbolText.test.ts` mit x = 14, 19, 24 mm und 100 mm Schrifthöhe. Damit ist die Bedingung für die Freigabe erfüllt.
