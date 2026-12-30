# ADR 0014 – Symbolformat und Speicherung von Symbolen

Status: angenommen (M2, 2026-12-19) – Punkte „Quelle der Wahrheit JSON“, „Kopie im Projekt“, „Anschlussraster 4 mm“ und „Lizenz der Bibliothek“ werden dem Anwender zur Bestätigung vorgelegt (siehe docs/plans/M2.md, offene Entscheidungen).

## Kontext
M2 verlangt ein Symbolformat „JSON+SVG“ mit Anschlusspunkten und Varianten (0/90/180/270°, gespiegelt), eine Bibliothek mit mindestens 150 selbst gezeichneten Symbolen nach IEC 60617, einen Symbol-Editor und die Abnahme „Symbolbibliothek lädt validiert (Schema-Test)“. Herstellerformate und -symbole sind ausgeschlossen (CLAUDE.md). Bildschirm und PDF (M9) sollen dieselben Zeichenbefehle nutzen (ADR 0007). Projekte müssen über Programmversionen hinweg gleich aussehen (Grundsatz aus ADR 0012).

Fragen:
1. Ist SVG oder JSON die Quelle der Geometrie?
2. Wie werden Drehungen/Spiegelungen abgebildet?
3. Verweist ein Projekt auf die Bibliothek oder trägt es eine Kopie?
4. In welchem Raster liegen Anschlusspunkte?
5. Unter welcher Lizenz steht die Bibliothek?

## Entscheidung
**1. JSON ist die Quelle, SVG wird erzeugt.** Ein Symbol besteht aus denselben Grundformen wie die Seitenobjekte (Linie, Polylinie, Rechteck, Kreis, Bogen, Text) in lokalen Koordinaten (1/100 mm, ganzzahlig, y nach unten, Ursprung = Einfügepunkt), dazu Anschlusspunkte und Textplatzhalter (Contract `packages/core/src/contracts/symbol.ts`). SVG-Dateien entstehen daraus (Katalog, Golden-Dateien, Dokumentation), werden aber nie eingelesen.
Begründung: SVG-Pfade (Bezier, Transformationen, CSS) müssten geparst, vereinfacht und auf unsere Zeichenbefehle abgebildet werden; das ist fehleranfällig und nicht deterministisch. Die JSON-Grundformen gehen 1:1 in die Display-Liste und später ins PDF, Anschlusspunkte sind exakt. Die ROADMAP-Formulierung „JSON+SVG“ ist damit erfüllt (JSON als Format, SVG als erzeugte Ansicht).

**2. Varianten = Transformation der Instanz.** Eine Instanz speichert `rotation` ∈ {0, 90, 180, 270°} und `mirrored`; Reihenfolge Spiegeln (an der lokalen y-Achse) → Drehen → Verschieben. Texte bleiben lesbar (`keepUpright`: 180° wird zu 0°, 270° zu 90°, Ausrichtung entsprechend getauscht). Damit ergeben sich je Symbol 8 Lagen ohne zusätzliche Zeichnungen; 90°-Schritte halten alle Koordinaten ganzzahlig. Unterschiedliche Zeichnungen derselben Funktion (z. B. einpolig/allpolig) sind eigene Symbole mit `representation` (`multiLine` in M2, `singleLine`/`overview` ab M11).

**3. Kopie im Projekt.** Beim ersten Platzieren kopiert core die Definition als `ProjectSymbol` (Tabelle `project_symbol`, Migration 3, ADR 0015) ins Projekt; Instanzen verweisen per `symbolId`. Eindeutig je (`libraryId`, `key`): weitere Instanzen nutzen dieselbe Kopie. Eine neuere Bibliothek ändert alte Projekte nicht; „Symbole aus Bibliothek aktualisieren“ ist ein ausdrücklicher, undo-fähiger Befehl. Projektdateien sind dadurch eigenständig (Weitergabe ohne Bibliothek, gleiche Darstellung in jeder Version). Eigene Symbole aus dem Symbol-Editor haben `libraryId = 'project'`.

**4. Anschlussraster 4 mm.** Die mitgelieferte Bibliothek legt alle Anschlusspunkte auf ein 4-mm-Raster (`SymbolDefaults.connectionGrid` = 400), passend zum Standard-Seitenraster aus ADR 0008. Platziert man Symbole im Seitenraster, liegen alle Anschlüsse auf Rasterpunkten (Voraussetzung für Leitungen in M3). Innere Grafik ist frei, empfohlen im 0,5-mm-Raster. Eine Bibliothek gibt ihr Raster in `connectionGrid` an; der Validator prüft Anschlüsse gegen dieses Raster.

**5. Lizenz der Symboldaten: Empfehlung CC0 1.0** (Code von `packages/symbols` bleibt Apache-2.0). Symbole landen als Kopie in Kundenprojekten und auf gedruckten Plänen; CC0 vermeidet jede Frage nach Namensnennung oder NOTICE-Pflicht für diese Ausgaben und ist mit Apache-2.0 verträglich. Die Lizenzkennung steht in der Bibliotheksdatei (`license`) und in `packages/symbols/library/LICENSE`. Wird vom Anwender bestätigt.

**Bibliotheksdatei** `*.ecadlib.json` (`SymbolLibraryFile`, Format `ecad-studio.symbol-library` v1): Bibliotheks-ID, SemVer-Version, Name de/en, SPDX-Lizenz, Anschlussraster, Kategorien (Baum), Symbole. Die mitgelieferte Bibliothek `ecad.iec60617` liegt als ein JSON je Symbol in `packages/symbols/library/<kategorie>/` und wird im Code zu einer `SymbolLibraryFile` zusammengesetzt (Teil des Renderer-Bundles, kein Dateizugriff zur Laufzeit). Import/Export weiterer Bibliotheken über Main-Dialoge (`symbolIpc.ts`), Prüfung mit core.

**Validierung („Schema-Test“)** in core (`validateSymbolDefinition`, `validateSymbolLibraryFile`): Pflichtfelder, Muster und Limits (`SymbolLimits`), Ganzzahligkeit, Koordinatenbereich, Anschlüsse auf dem Raster, eindeutige Anschluss-IDs/Slot-Schlüssel/Symbolschlüssel, bekannte Funktion und Kategorie, Name de/en nicht leer, mindestens eine Grafik. Dieselbe Prüfung gilt beim Laden eines Projekts (ProjectSymbol), beim Import und im Test der gesamten Bibliothek. Eine JSON-Schema-Datei für Dritte kann aus dem Contract später erzeugt werden (M9), sie ist nicht die Prüfinstanz.

**Versionierung:** Formatversion (Datei), SemVer je Bibliothek (Inhalt), `revision` je Symbol (≥ 1, steigt bei sichtbarer Änderung). Anschluss-IDs eines Symbols werden nie umgedeutet (Leitungen ab M3 verweisen darauf).

## Folgen
- Keine SVG-Parser-Abhängigkeit; Symbole sind diff-freundlich (ein JSON je Symbol, stabile Schlüsselreihenfolge).
- Der Szenenaufbau (render) braucht keinen Bibliothekszugriff: alles Nötige steht im `DocumentState` (`projectSymbols`).
- Projektdateien wachsen um die benutzten Definitionen (typisch einige kB je Symbol, einmal je Projekt).
- Ein Bibliotheks-Update erreicht bestehende Projekte nur über den Aktualisieren-Befehl (gewollt; Anzeige „neuere Revision verfügbar“ im Bibliotheksbrowser).
- Formatänderungen am Symbol-JSON sind Dateiformatänderungen (es liegt in `project_symbol.definition`): nur additiv bzw. mit Migration.

## Nachtrag (M2 T5d): optionales Feld `contactKind`

Anlass: Fachprüfung E1 (`docs/reviews/M2-symbol-fachpruefung.md`). Öffner-Varianten von Sensoren und Schaltern teilen sich die Funktionsart mit der Schließer-Variante; die Funktionstabelle gibt dort fest `NO` vor.

- `SymbolDefinition.contactKind?: 'NO' | 'NC' | 'CO'`. Optional und rückwärtskompatibel: Fehlt das Feld, gilt weiter `FunctionDefinitions[functionKind].contactKind`. Ein gesetztes Feld überschreibt diesen Standard. `formatVersion` bleibt 1 (rein additiv, alte Dateien bleiben gültig, ältere Programmstände lehnen Definitionen mit dem Feld wegen `unknownField` ab).
- Auflösung an genau einer Stelle: `resolveContactKind(def)` in `@ecad/core` (`rules/contactKind.ts`). Auswertungen (Anschlussnamen, Kontaktspiegel, Netzliste) sollen diese Funktion nutzen, nicht die Tabelle direkt.
- Validierung in `symbolValidate.ts`: Wert muss aus `ContactKinds` stammen, sonst `INVALID_SYMBOL_LIBRARY` (`invalidEnum`).
- Persistenz und Render: `project_symbol.definition` speichert die Definition als kanonisches JSON, das Feld wird unverändert durchgereicht (keine Migration nötig). Render nutzt das Feld nicht.
- Bibliothek: `*.nc`-Varianten von `prox.*`, `photo.3w`, `pressure/temperature/level/flow.switch` setzen `NC`; zusätzlich tragen `switch.general` (NO), `switch.general.nc` (NC), `switch.key` (NO), `switch.rotary` (NO) und `switch.selector.2pos` (CO) die Kontaktart, die ihre Anschlussnummern zeigen.

Hinweis (M11): Darstellungsarten `fluid` und `process` sowie drei weitere mitgelieferte Bibliotheken: ADR 0066, 0067.

## Nachtrag M11 (Review, 2026-12-28): abweichende Symbole aus Projektdateien

Makros und die Zwischenablage gleichen Symbole mitgelieferter Bibliotheken mit dem Katalog ab. Das Öffnen einer `.ecad`-Datei und der JSON-Import tun das nicht: Eine Projektdatei zeigt immer ihren eigenen Stand, und ältere Bibliotheksfassungen weichen berechtigt ab.

Folge: Bringt eine Projektdatei unter einer mitgelieferten ID eine andere Fassung mit, benutzen auch das Platzieren aus der Bibliothek und ein eingefügtes Makro in diesem Projekt diese Fassung, ohne Hinweis. Eine Anzeige dafür ist für M12 vorgesehen.

Hinweis (M15): Importierte Bibliotheken liegen dauerhaft im Benutzerordner (ADR 0097).
