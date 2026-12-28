# Review M11 – Erweiterungen (erster Gang)

Stand: 2026-12-28, Diff `8f74ecc..db00275`. Nur gelesen und mit Wegwerftests geprüft, diese sind nicht Teil des Commits. Grundlage: `docs/plans/M11.md`, ADR 0004 und 0065–0070, Contracts, CLAUDE.md. **Nicht enthalten:** T10 (Oberfläche für Plugins und Skripte, Beispiel-Plugin), folgt im zweiten Gang.

Ausgeführt: gesamter Vitest-Lauf (6609 grün, 3 übersprungen), `pnpm typecheck`, `pnpm lint` und `format:check` grün, Build, eigene Angriffe auf die Sandbox in der gebauten App, eigene Versuche in core. Nicht ausgeführt: die vorhandenen E2E-Tests.

## Ergebnis
**Nicht freigegeben.** Ein kritischer Befund: Ein Plugin ohne jedes Recht legt das Programm still (K1). Dazu vier wichtige Befunde (W1 bis W4). Einen Ausbruch aus der Sandbox, einen Weg an Dateien oder ins Netz und einen Datenverlust beim Öffnen älterer Projekte habe ich nicht gefunden.

## Kritisch

- **K1 Große gültige Nachrichten legen Main still** (desktop, schematic-editor; `apps/desktop/src/main/plugins/sandboxManager.ts:177–192`, `sandboxMessage.ts:30–69`). Main zählt nur Nachrichten je Sekunde (2 000), nicht deren Größe oder Rechenzeit. Jede darf 4 MB haben und wird im Hauptthread geparst und durchlaufen, noch vor der Rechteprüfung. Eine abgelehnte Anfrage hat keine Folge.
  **Ausgeführt:** Plugin ohne Rechte, das `document.edit` mit einer Liste aus 1,3 Millionen leeren Listen schickt und jeweils auf die Ablehnung wartet.

  | Messung | Ergebnis |
  |---|---|
  | Prüfung einer solchen Nachricht (3,9 MB) | 213 ms, also höchstens rund 5 je Sekunde; die Grenze 2 000 greift nie |
  | Kleiner Aufruf App-Fenster → Main in Ruhe | 1 ms |
  | derselbe Aufruf während des Angriffs | 1,0 s, 3,1 s, 12,0 s, der nächste nach 30 s noch offen |
  | Ende durch eine Grenze | keines in über 2 Minuten, dann habe ich die App beendet |

  Speichern, Menü und „Abbrechen“ laufen über denselben Prozess (gelesen; „Abbrechen“ in diesem Zustand nicht eigens gemessen). Der Anwender kann das Programm nur noch hart beenden. ADR 0068 verlangt das Gegenteil: Ein Plugin darf das Programm nicht anhalten und muss sich abbrechen lassen. Die vorhandene Prüfung „Nachrichtenflut“ schickt nur kleine Nachrichten.
  **Vorschlag:** Zusätzlich ein Budget für Bytes und für verbrauchte Rechenzeit je Zeitfenster, Überschreitung → `protocol`. Die Tiefe vor dem Parsen am Text prüfen und die Zahl der Werte begrenzen, wie in `readMacro.ts`. Viele abgelehnte Anfragen ebenfalls beenden. Den Fall oben als E2E-Test.

## Wichtig

- **W1 Gewöhnliches Einfügen macht aus Übersichts- und Fluidlinien elektrische Leitungen** (core, core-engine; `packages/core/src/commands/clipboard.ts:428`, Gegenstück `macro/insert.ts:46`). Makros lehnen das ab, mit der Begründung, „aus einer Übersichtslinie würde sonst unbemerkt eine Leitung“. Kopieren und Einfügen prüft es nicht.
  **Ausgeführt:**

  | Kopiert | Eingefügt in Stromlaufplan |
  |---|---|
  | `-Q1` und `-M1` mit Linie aus dem Übersichtsplan | Netzliste vorher leer, danach Netz `-Q1`/`-M1`, in beiden Kennzeichen-Arten |
  | Linie und Unterbrechungsstelle `24V` aus dem Fluidplan | `24V` steht als elektrisches Netz in der Netzliste und verbindet sich mit jeder gleichnamigen Stelle |

  Es erscheint kein Hinweis.
  **Vorschlag:** Dieselbe Prüfung wie bei Makros in `planPaste`, mit demselben Grund. Test je Richtung.

- **W2 Ein fremdes Makro kann ein mitgeliefertes Symbol dauerhaft austauschen** (core und desktop, core-engine mit import-export; `clipboard.ts:459–468`, `commands/devices.ts:65`, `App.tsx:632`). Symbole im Makro tragen eine Bibliotheks-ID, die niemand mit dem Katalog vergleicht. Fehlt das Symbol im Projekt noch, gilt ab dann die Fassung aus dem Makro.
  **Ausgeführt:** Makrodatei, in der `ecad.iec60617` / `contact.no` die Zeichnung und Funktionsart des Öffners trägt, Revision 999. Die Prüfung nimmt sie an. Wer danach im selben Projekt den Schließer aus der Bibliothek platziert, bekommt einen Öffner (`contactNC`). „Symbole aus Bibliothek aktualisieren“ hilft nicht, weil es nur höhere Revisionen anbietet (gelesen).
  **Vorschlag:** Bei Bibliotheks-IDs mitgelieferter Bibliotheken die Definition mit dem Katalog vergleichen. Weicht sie ab, die Katalogfassung nehmen oder das Symbol als eigenes Projektsymbol führen und beim Import nennen. core kennt den Katalog nicht, er muss hineingereicht werden.

- **W3 Zeitgrenzen der Sandbox lassen sich umgehen** (desktop, schematic-editor; `sandboxManager.ts:194, 243–249`). Mit nachgestellter Uhr ausgeführt:

  | Verhalten des Plugins | Ergebnis |
  |---|---|
  | schickt ohne laufenden Befehl alle 30 s eine Protokollzeile | nach 24 Stunden nicht beendet, Leerlaufgrenze 60 s |
  | öffnet eine Meldung und rechnet dahinter endlos | nach 3 Stunden nicht beendet, solange die Meldung offen ist |

  Folge: Ein Plugin belegt nach dem Ende seines Befehls weiter Prozessor und einen der vier Plätze, ohne dass der Anwender es merkt.
  **Vorschlag:** Leerlauf ab dem Ende des letzten Befehls zählen, nicht ab der letzten Nachricht. Für offene Meldungen eine eigene, längere Obergrenze oder ein Lebenszeichen verlangen.

- **W4 Grafikkarte ist aus der Sandbox erreichbar** (desktop, schematic-editor; `electronSandbox.ts:118`). **Ausgeführt:** Im Worker liefert `OffscreenCanvas` einen WebGL-Kontext, `navigator.gpu` einen Adapter. ADR 0068 und die Prüfliste nennen das nicht. Den Grafikprozess teilen sich Sandbox und App-Fenster. Ein Plugin könnte ihn auslasten oder zum Absturz bringen, und das Beenden der Sandbox beendet ihn nicht. Diese Wirkung habe ich nicht ausprobiert, weil sie den Rechner des Anwenders stören kann.
  **Vorschlag:** Plugins brauchen keine Grafik: `webgl: false` und WebGPU für das Sandbox-Fenster abschalten, beides in die Prüfliste aufnehmen.

## Hinweise

**Makros**
- **N1 Gleichnamiges Potenzial anderer Art** (`macro/insert.ts:357`; ausgeführt). Ist `N` im Projekt als PE angelegt, hängt sich der Neutralleiter des Makros daran. Der Plan sagt nur „vorhanden“. Abweichende Art nennen, wie bei Artikeln. Gewöhnliches Einfügen verhält sich ebenso.
- **N2 Zwei Betriebsmittel auf ein Ziel** (`macro/insert.ts:143`; ausgeführt). Zwei Geräte des Makros lassen sich an dasselbe vorhandene hängen, auch ein Motor an ein Schütz. Der Dialog bietet nur gleiche Kennbuchstaben an, zwei Schütze auf eines bleiben möglich. Doppeltes Ziel ablehnen.
- **N3 Import nennt nur den neuen Namen** (`macroExchange.ts:91`; gelesen). Bei gleicher ID fragt der Dialog mit dem Namen aus der fremden Datei. Dass dabei ein anders benanntes eigenes Makro ersetzt wird, steht nicht da, und die alte Fassung geht nicht in den Papierkorb. Beide Namen zeigen.
- **N4 Sehr große Makros** (`MacroLibraryDialog.tsx:164–178`; ausgeführt). Mit 5 000 Betriebsmitteln dauert ein Plan 1,4 s. Der Dialog rechnet zwei je Eingabe, das Fenster steht so lange. Übliche Größen sind nicht betroffen.

**Fachrichtung**
- **N5 Einpolige Symbole im Stromlaufplan** (`SymbolLibraryPanel.tsx:82`; ausgeführt). Der Contract erlaubt sie dort, Suche und Kategorie bieten sie an. Einpolig gezeichnet zählt die Linie als eine Leitung in der Netzliste. Im Browser auf elektrischen Seiten ausblenden oder kennzeichnen.
- **N6 Plugin setzt Querschnitt und Farbe auf Fluidlinien** (`plugin/edit.ts:127`; ausgeführt). Das Eigenschaftenfenster verbietet es. Netzliste und Berichte bleiben unberührt. Angleichen.

**Sandbox und Ablage**
- **N7 Protokollzeilen gelten je Instanz** (`sandboxManager.ts:223`; ausgeführt). Die Hülle zählt je Befehl neu, Main nicht: Beim zweiten Befehl mit 1 500 Zeilen fehlen 1 000 ohne Meldung.
- **N8 Start und Entfernen gleichzeitig** (`extensionHandlers.ts:45`; gelesen). Wird während `plugins.load` entfernt oder das Projekt gewechselt, startet die Sandbox danach trotzdem. Das Zeitfenster ist sehr klein. Nach dem Laden erneut prüfen.

**Übriges**
- **N9 Contract und Umsetzung weichen ab** (`extensionModel.ts:28`, `documentIpc.ts:116`; gelesen). `ExtensionMenuCommands` wird nirgends benutzt, der Menübefehl heißt `insertMacro` statt `manageMacros`. Mit T10 angleichen.
- **N10 Lizenzhinweis in `packages/symbols/README.md:6`** nennt nur `library/`, nicht `libraries/`. Die Lizenzdatei und die Angaben in den drei Manifesten sind vorhanden.

## Geprüft und in Ordnung
- **Sandbox:** Einstellungen des Fensters wie in ADR 0004, eigene Sitzung je Start, Absender nur das Hauptframe der eigenen Startseite. Andere Kanäle nehmen nur das App-Fenster an (gelesen). Rechte kommen aus der Ablage in Main, nie aus dem Worker.
- **Ablage der Plugins:** ID ohne Pfadteile und Gerätenamen, Verknüpfungen abgelehnt. Der Start liest einmal, prüft die Prüfsumme und führt genau diese Bytes aus. Ein Austausch nach der Zustimmung startet nicht. Texte im Zustimmungsdialog lassen keine Steuerzeichen zu.
- **Netze:** Seiten anderer Fachrichtungen liefern einen leeren Graphen. Stellen, die Seitenobjekte direkt lesen, per Suche ermittelt und die betroffenen gelesen: Verbindungen, Querverweise, Nummerierung, Kabelwerkzeuge, Regeln, Berichte und Vergleich fragen die Fachrichtung ab. Außer W1 kein Weg in die Netzliste gefunden.
- **Makrobezüge:** Kabel mit neuen Adern, paarweise Unterbrechungsstellen umbenannt, Leisten erweitert und im Plan genannt, Kanäle und Rollen geprüft. Ein ChangeSet, ein Undo, Freigabesperre über denselben Weg wie sonst.
- **Makrobibliothek:** überschreibt nur Dateien mit gelesener, gleicher ID, schreibt atomar, löscht in den Papierkorb.
- **Migration 11:** ändert keine Zeile, Umsetzschritt 10 → 11 ohne Inhalt, Tests für v1 bis v11 und für einen abgelegten Stand aus M10.
- **Kontaktkorrektur:** 62 geänderte Symbole Feld für Feld mit M10 verglichen. Geändert sind nur Zeichnung, Revision und bei 36 die Textplatzhalter. Anschlüsse, Durchgänge, Brücken und Funktionsarten sind gleich, jede Revision ist gestiegen.
- **Recht:** Wortsuche nach Herstellern und Bussystemen ohne Treffer in Symbolen und neuen Texten, keine Normtexte, keine neuen Abhängigkeiten.

## Bedingungen für die Freigabe
1. K1 behoben, mit E2E-Test großer gültiger Nachrichten.
2. W1 bis W4 behoben oder vom Anwender ausdrücklich verschoben. W3 und W4 gehören mit K1 in einen Zug.
3. Zweiter Gang für T10: Vermittler (Rechte, `Busy`, `Conflict`, Antwortgröße), Darstellung fremder Texte, Beispiel-Plugin.

# Zweiter Gang

Stand: 2026-12-28, Diff `db00275..626bb37` (T10, T12 Teil b und alle Korrekturen). Wegwerftests sind nicht Teil des Commits.

Ausgeführt: gesamter Vitest-Lauf (6685 grün, 3 übersprungen), `pnpm typecheck`, `pnpm lint` und `format:check` grün, Build, eigene Angriffe in der gebauten App, alle vorhandenen E2E-Tests (127 von 128 grün). Rot ist nur `m3-check` „Leistung“: Bildabstand 55,5 ms statt 50 ms, die Zeichenzeit liegt innerhalb der Grenze. Laut UEBERGABEN.md reißt dieser Wächter auf dem Rechner auch mit dem Stand von M10.

## Ergebnis
**Noch nicht freigegeben.** Der kritische Befund K1 ist in der gemeldeten Form behoben, W1 bis W4 auch. Drei wichtige Befunde sind offen: Ein Plugin mit Leserecht hält die Oberfläche über große Antworten an (W5), Änderungen gehen bei offenem Dialog still verloren (W6), das Skriptfenster verwirft ungespeicherten Text (W7).

## Nachprüfung

| Befund | Stand | Gegenprobe |
|---|---|---|
| K1 | behoben für Nachrichten aus der Sandbox, Rest siehe W5 | Derselbe Angriff: Ende mit `protocol`, ein kleiner Aufruf an Main höchstens 17 ms. Vier Instanzen zugleich mit gültigen Tabellen knapp unter den Grenzen: höchstens 30 ms, Abbruch aller vier in 32 ms |
| W1 | behoben | Alle 25 Paare aus Stromlaufplan, Übersicht, Übersichtsplan, Fluidplan und Fließbild, je Linie, Unterbrechungsstelle und Text: Nur Gleichbedeutendes geht, Text immer. Duplizieren bleibt überall möglich |
| W2 | behoben | Gefälschte Funktionsart: wird eigenes Projektsymbol mit Hinweis, der Schließer aus der Bibliothek bleibt ein Schließer. Nur gefälschte Zeichnung: Es gilt die Katalogfassung |
| W3 | behoben | Protokollzeilen verlängern den Leerlauf nicht mehr. Endlosschleife hinter offener Meldung endet nach 12 s (nachgestellte Uhr) |
| W4 | behoben, Grenze siehe unten | `OffscreenCanvas`, `createImageBitmap` und `navigator.gpu` fehlen. Weitere Worker aus `worker.js`, `main.js` und einem Blob sind gesperrt |
| N1, N2, N3, N6, N8, N9, N10 | behoben | gelesen, Tests vorhanden |
| N5 | behoben | gelesen; einpolige Symbole nur noch auf „Übersicht“ und im Übersichtsplan im Angebot |
| N7 | behoben | drei Läufe mit je 1 500 Zeilen kommen vollständig an |
| N4 | offen | zwei Pläne je Eingabe wie bisher, hinnehmbar |

## Wichtig

- **W5 Große Antworten halten Oberfläche und Main an** (desktop, schematic-editor; `renderer/plugins/runner.ts:169`, `broker.ts:121`, `sandboxManager.ts` `send`). Die neuen Vorräte messen nur, was aus der Sandbox kommt. Eine Abfrage ist rund 100 Byte groß, die Antwort darf 32 MB haben. Das App-Fenster berechnet sie, misst sie über JSON, Main wandelt sie noch einmal um. 32 Abfragen dürfen gleichzeitig offen sein, nachgeschoben wird sofort.
  **Ausgeführt:** Skript nur mit Leserecht, das `document.query('text')` 30-fach in Schleife ruft, Projekt mit 18 000 Texten zu 700 Zeichen.

  | Messung | in Ruhe | während des Skripts |
  |---|---|---|
  | Reaktion des App-Fensters | 5 ms | 2,9 s im Median, 3,2 s höchstens |
  | kleiner Aufruf an Main | 1 ms | 2,9 s |
  | „Abbrechen“ bis zum Ende | sofort | 34 s |

  Keine Grenze greift, erst nach 10 Minuten die Laufzeit. Das Beispiel ist groß, aber kein böser Wille nötig: Ein ungeschicktes Skript in einem großen Projekt genügt. Anders als bei K1 braucht es das Leserecht, und der Abbruch wirkt am Ende.
  **Vorschlag:** Abfragen je Instanz nacheinander bearbeiten und dazwischen das Fenster atmen lassen. Antwortgröße und Rechenzeit auf denselben Vorrat anrechnen, bei Erschöpfung die nächste Abfrage verzögern statt abbrechen, damit ehrliche Plugins weiterlaufen. „Abbrechen“ im App-Fenster sofort merken und wartende Anfragen verwerfen. Den Fall als E2E-Test.

- **W6 Offene Dialoge überschreiben Änderungen eines Plugins** (desktop, schematic-editor; `EditorController.ts:972`, `usePlugins.ts:81`). `Busy` kennt nur Werkzeuge und Vorschauen der Zeichenfläche, keine Dialoge.
  **Ausgeführt:** Skript läuft, der Anwender öffnet die Seiteneigenschaften, das Skript setzt den Seitentitel und meldet Erfolg. Der Anwender klickt ohne Änderung auf OK: Der alte Titel steht wieder da, ohne Hinweis. Der Seitendialog schreibt alle Felder mit dem Stand vom Öffnen zurück. Andere bearbeitende Dialoge habe ich nicht einzeln geprüft.
  **Vorschlag:** `isBusy` auch bei jedem offenen Dialog außer den Fenstern „Skripte“ und „Erweiterungen“ und den eigenen Fenstern des Plugins. Test mit dem Fall oben.

- **W7 Eine Tabelle schließt das Skriptfenster samt ungespeichertem Text** (desktop, schematic-editor; `App.tsx:699`). `onTable` schließt den Dialog, ohne nach Änderungen zu fragen. „Schließen“ von Hand fragt.
  **Ausgeführt:** Skript gestartet, während es lief weitergeschrieben, dann zeigte es seine Tabelle. Beim nächsten Öffnen stand der alte Text da. Die Tabelle einer anderen laufenden Erweiterung löst dasselbe aus.
  **Vorschlag:** Bei ungespeichertem Text offen lassen und auf die Tabelle hinweisen, oder den Entwurf über das Schließen hinweg behalten.

## Hinweise
- **N11 Übersetzungsbefehl der Anleitung meldet einen Fehler** (`examples/plugins/funktionstexte/ANLEITUNG.md`; ausgeführt mit dem TypeScript des Projekts). `--module none` ist dort abgekündigt: TS5107, Rückgabewert 2. `main.js` entsteht trotzdem und stimmt bis auf Anführungszeichen und Einrückung überein. Im Projektordner selbst bricht der Befehl ganz ab (TS5112). Menüwege, Knöpfe und Verhalten der Anleitung stimmen sonst mit dem Programm überein.
- **N12 Beispielskript „Motorabgänge“** (`renderer/plugins/examples.ts`; gelesen). Mit mehr als 200 Schaltplanseiten oder Makros wird das Formular abgelehnt (`maxChoices`), eine Kommazahl als Anzahl bricht mit `RangeError` ab. Auswahl kürzen und Anzahl runden.
- **N13 Selbst importierte Bibliotheken** (`commands/builtinSymbols.ts:51`; gelesen). Der Schutz aus W2 gilt nur für mitgelieferte Bibliotheken. Bei einer selbst importierten Bibliothek kann ein Makro weiterhin eine abweichende Fassung mitbringen. Hinnehmbar, im Plan nennen wäre besser.

## T10: geprüft und in Ordnung
- **Vermittler:** Rechte in Main und noch einmal im Fenster, `params` nur über die Prüfung im Kern, `Conflict` unmittelbar vor der Änderung nach dem Laden der Makros. Zu große Antwort ergibt `LimitExceeded`. Eine gesperrte Revision wird im Befehl selbst abgelehnt, daher ohne Rückfrage. Nach Abbruch oder Projektwechsel fasst eine laufende Anfrage nichts mehr an.
- **Fremde Texte:** nur als Text ausgegeben, Meldungen und Formulare immer unter dem Namen der Erweiterung. Beschriftungen für „Rückgängig“ gelten nie als Schlüssel, `&` ist maskiert.
- **CSV:** Formelschutz in jedem Dialekt, nicht doppelt.
- **Fenster:** Jede Meldung hat einen Knopf zum Beenden, höchstens vier laufen zugleich.
- **Gewöhnliches Einfügen und Duplizieren:** Motorabgang mit „behalten“, „neu nummerieren“ und dupliziert ausgeführt, keine neuen Projektsymbole, keine Ablehnung innerhalb derselben Fachrichtung. Einen neuen Fehler durch W1 oder W2 habe ich nicht gefunden.

## Bewusst offene Punkte
- **(a) Abweichendes Symbol unter mitgelieferter ID aus `.ecad` oder JSON-Ordner: hinnehmbar.** Ich teile die Einschätzung. Ein Projekt muss seinen eigenen Stand zeigen, und beim Öffnen umzuschreiben, wäre schlimmer. Zwei Folgen gehören aber in ADR 0014: Wer in einem solchen Projekt das Symbol aus der Bibliothek platziert, bekommt die Fassung des Projekts. Fügt er ein einwandfreies Makro ein, gilt ebenfalls die Fassung des Projekts, ohne Hinweis (ausgeführt). Für M12 empfohlen: Die Prüfung aus W2 gibt es schon, sie könnte im Symbolbrowser und bei „Symbole aus Bibliothek aktualisieren“ abweichende Bedeutung nennen. Kein Hindernis für M11.
- **(b) WebGL nur durch Hülle und CSP gesperrt: hinnehmbar.** Die Hülle kommt von Main und läuft vor dem Fremdcode, Gelöschtes kommt nicht zurück, und einen weiteren Worker lässt die CSP nicht zu (ausgeführt). Es bleibt eine Sperre im selben Prozess. Neue Schnittstellen in Chromium können sie umgehen, deshalb die Prüfliste bei jedem Electron-Wechsel laufen lassen und um die Namen aus der Hülle ergänzen. Das gehört in den Ablauf von M12.

## Bedingungen für die Freigabe
1. W5, W6 und W7 behoben, je mit Test. Alle drei liegen im selben Paket.
2. N11 und N12 im selben Zug, beide klein.
3. Danach genügt eine Nachprüfung dieser Punkte, kein weiterer voller Gang.

# Nachprüfung

Stand: 2026-12-28, Diff `085e0ae..ab1057b`, nur W5, W6, W7, N11 und N12. Wegwerftests sind nicht Teil des Commits.

Ausgeführt: gesamter Vitest-Lauf (6691 grün, 3 übersprungen), `pnpm typecheck`, `pnpm lint`, `format:check` und Build grün, 38 E2E-Tests zu Plugins, Sandbox, feindlichen Skripten und Oberflächenlücken einschließlich `perf-plugin-flood` grün, dazu eigene Versuche in der gebauten App.

## Ergebnis
**Freigegeben.** W5, W6, W7, N11 und N12 sind behoben. Neu gefunden habe ich drei Hinweise. N14 sollte noch vor dem Abschluss mit hinein: Dort geht weiterhin ungespeicherter Text verloren, allerdings nur auf einem engen Weg.

| Befund | Stand | Gegenprobe |
|---|---|---|
| W5 | behoben | Drei und vier Instanzen zugleich, je 30 Abfragen in Schleife (Texte, Verbindungen, Betriebsmittel), Projekt mit 18 000 langen Texten: App-Fenster höchstens 86 ms, Main höchstens 60 ms, alle vier abgebrochen in 0,3 s. Vorher 3 s und 34 s mit einer Instanz. Vier ehrliche Abfragen zu 20 000 Datensätzen: 1,1 s |
| W6 | behoben | Seitendialog, Projekteigenschaften, Artikelstamm, Schaltschrankaufbau und Symboleditor offen: jedes Mal `Busy`, nichts geändert. Bei offenem Skriptfenster ändert das Skript wie gewünscht |
| W7 | behoben, Rest siehe N14 | Text bleibt nach der Tabelle, in einem zweiten Projekt und nach dem Neustart, mit dem Vermerk „nicht gespeichert“. Drei Entwürfe zu je 1,9 MB überstehen den Neustart |
| N11 | behoben | `tsc -p tsconfig.json` im Projekt und in einem fremden Ordner ohne Fehler, Ergebnis nach Formatierung gleich `main.js` |
| N12 | behoben | 350 Seiten und 350 Makros ergeben je 200 Einträge. Anzahl `2.5`, `0.2`, `-3`, leer und `99` ergibt 3, 1, 1, 1 und 20 |

## Hinweise
- **N14 Beispiel wählen verwirft einen Entwurf** (`ScriptsWindow.tsx`, `loadExample`; ausgeführt). Beispiel speichern, ändern, zu einem anderen Skript wechseln, dasselbe Beispiel noch einmal wählen: Die gespeicherte Fassung erscheint, der geänderte Text ist ohne Rückfrage weg. Früher fragte das Fenster nach. Gibt es zu dem Skript einen Entwurf, sollte ein neues Skript angelegt oder der Entwurf gezeigt werden, wie es `open` schon tut.
- **N15 Ein belastendes Plugin hält andere auf** (`responseBudget.ts`, `run`; ausgeführt). Alle Anfragen teilen sich eine Reihe. Neben drei Angreifern bekam ein kleines Skript in 60 s keine Antwort, nach deren Abbruch lief es in 1 s. Die Oberfläche bleibt frei, und es geht nichts verloren. Reihum je Instanz wäre gerechter.
- **N16 Entwurf ohne Datei lässt sich nicht löschen** (`ScriptsWindow.tsx`, `remove`; ausgeführt). Fehlt die Skriptdatei auf dem Datenträger, meldet „Löschen“ „Das Skript gibt es nicht mehr“, und der Eintrag bleibt. Speichern und dann Löschen hilft. Ist der lokale Speicher voll, gilt ein Entwurf ohne Hinweis nur bis zum Beenden (gelesen).
