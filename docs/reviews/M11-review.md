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
