# Architektur

Stand: M7 abgeschlossen (SPS und Bus), M8 abgeschlossen (Schaltschrankaufbau), M9 abgeschlossen (Import/Export), M10 abgeschlossen (Regelprüfung, Revisionen, Übersetzungen), M11 abgeschlossen (Makros, Übersichtsplan, Fluidtechnik, Plugins), M12 geplant (Politur, Auslieferung), 2026-12-28. Pläne: `docs/plans/M1.md` … `docs/plans/M12.md`. Entscheidungen im Detail: `docs/adr/`.

## Schichten
```
apps/desktop (Electron main + React renderer)
   │  nutzt
   ▼
packages/render   packages/reports   packages/io
   │                    │                │
   └──────────► packages/core ◄──────────┘
                        │
                  packages/db (SQLite)       packages/symbols (JSON/SVG) ──► packages/core
```
Ab M2 importiert `apps/desktop` auch `@ecad/symbols` (Katalog, Symbol-Editor-Logik). `packages/render` kennt die Bibliothek nicht: Symbole kommen als `ProjectSymbol` aus dem `DocumentState` bzw. als `SymbolDefinition`-Parameter (Vorschau).
Regel: Abhängigkeiten zeigen nur nach unten/zum Kern. `core` kennt weder UI noch Datenbank noch Dateisystem.

## Domänenmodell (Kern)
- `Project` → `Structure` (Anlage =, Ort +, Funktion) → `Page` → `PageObject` (Symbolinstanz, Leitung, Grafik, Text)
- Stand M1 (Contracts `document.ts`, `titleBlock.ts`): `StructureNode` (Aspekt `function` = / `location` +, Baum je Aspekt), `Page` (Art schematic/cover/overview, Funktion+Ort, Nummer je =/+-Kombination, Format A4–A0, Ausrichtung, Vorlage, Raster, Schriftfeldwerte), `Layer` (4 mitgelieferte mit festen IDs + eigene), `PageObject` (line, polyline, rectangle, circle, arc, text, dimension), `TitleBlockTemplate` (eigenes JSON-Format), `ProjectSettings`, `ProjectProperty`. Seitenbaum und Kennzeichnung (`=A1+S1/3`) werden abgeleitet.
- Koordinaten ganzzahlig in 1/100 mm, y nach unten, Winkel in 1/1000 Grad (ADR 0008).
- Stand M2 (Contracts `symbol.ts`, `device.ts`, `deviceModel.ts`, ADR 0014–0016): `ProjectSymbol` (Kopie einer Symboldefinition im Projekt, eindeutig je Bibliothek+Schlüssel), `Device` (Funktion =, Ort +, Produktcode `K1`, Funktionstext, Eigenschaften; Kennzeichen eindeutig) 1:n `SymbolInstanceObject` (Seitenobjekt `symbol`: Lage mit 90°-Drehung/Spiegeln, Rolle `main`/`secondary`, Anschlussnamen, Textlagen). Funktionsdefinitionen (`FunctionKinds`, Daten in `rules/`) bestimmen Kennbuchstaben, Hauptfunktion und Kontaktart. Mitgelieferte Layer ab M2: zusätzlich `symbols`, `deviceTexts`, `connectionNames`.
- Artikel (ab M6, Contracts `articles.ts`, `articleModel.ts`, ADR 0034/0035): Projektartikel `Article` (Kopie aus dem globalen Stamm, Schlüssel Hersteller + Bestellnummer) und Zuordnungen `ArticleAssignment` an Device, Leisteneintrag, Brücke, Klemmentyp oder Kabeltyp (Menge, Variante). Keine Artikelreferenz am Device selbst.
- Stand M3 (Contracts `wiring.ts`, `wireModel.ts`, `connectivity.ts`, ADR 0018–0021): Seitenobjekte `wire` (zwei Anker `WireEnd` an Symbolanschluss/Knoten/Verbinder/frei, innere Knickpunkte, Routing-Modus, Attribute Nummer/Querschnitt/Farbe), `junction` (Knoten, Darstellung auto/Punkt/ohne), `potentialConnector` (verweist auf `PotentialDefinition`), `continuation` (Unterbrechungsstelle mit Bezeichnung); Entität `potential` (Name eindeutig, Art L/N/PE/…). Endpunkte der Leitungen werden aus den Ankern berechnet, nie gespeichert. `Net` (galvanisch) und Potenzial (inkl. Weitergabe über Schaltglieder) sind abgeleitet. Mitgelieferte Layer ab M3: zusätzlich `wires`, `wireLabels`, `connectors`. `ProjectSettings.wires` (Nummerierung, Vorgaben).
- Stand M5 (Contracts `terminals.ts`, `cables.ts`, `connections.ts`, `terminalCableModel.ts`, ADR 0028–0031): Leiste (`TerminalStrip`, Art Klemmenleiste/Steckverbinder) = Zusatzdaten eines `Device` (`-X1`); Einträge `StripEntry` (Klemme mit Typ und Ebenen, Pin, Zubehör) in gespeicherter Reihenfolge; `TerminalType` als Projektdaten; `TerminalBridge` je Ebene (galvanisch). Klemmensymbole sind Darstellungen: `SymbolInstanceObject.stripAssignments` (Anschluss → Klemme/Ebene bzw. Pin, Slots aus rules `resolveStripSlots`). Kabel = Zusatzdaten eines `Device` (`-W1`) mit Adern `CableCore` (Bezeichnung, Farbe IEC 60757, Querschnitt, Rolle Leiter/PE/Schirm), `CableType` als Projektdaten, Zuordnung `WireObject.cableCoreId`, Darstellung `cableDefinition` (Seitenobjekt, Layer `cables`). Punkt-zu-Punkt-Verbindungen (`DerivedConnectionModel`) werden abgeleitet (ADR 0030).
- SPS und Bus (ab M7, Contracts `plc.ts`, `plcModel.ts`, ADR 0039–0043): `PlcStation` (Steuerung oder dezentrale Station) → `PlcModule` = Zusatzdaten eines `Device` (`-A2`) mit Rack/Steckplatz → `PlcChannel` (Signalart, Adresse als Byte/Bit, Symbolname, Anschlüsse). SPS-Symbole sind Darstellungen: `SymbolInstanceObject.channelAssignments` (Anschluss → Kanal). `BusNetwork`/`BusNode` = Netzwerk und Teilnehmer. Sensor/Aktor je Kanal wird abgeleitet.
- Schaltschrank (ab M8, Contracts `cabinet.ts`, `cabinetModel.ts`, ADR 0045–0047): `Cabinet` (Ort +) → `CabinetSurface` (Montageplatte, Tür, Seitenwand) → `CabinetRail`, `CabinetDuct`; `CabinetPlacement` = Lage eines `Device` auf Schiene oder Fläche, in wirklichen Maßen. `CabinetViewObject` (Seitenobjekt) zeigt eine Fläche maßstäblich. Bauteilmaße kommen aus dem Projektartikel.
- Stand M4 (Contracts `crossReference.ts`, `crossReferenceModel.ts`, ADR 0025–0027): Strompfad = Spalte der Feldeinteilung der Rahmenvorlage (optional `zones.columnCount`), Pfadnummer `Seite.Pfad`, Referenz `/5.3` bzw. `=A2/5.3`. `CrossReferenceModel` (abgeleitet, nie gespeichert, inkrementell über `CrossReferenceEngine`): Haupt- ↔ Nebendarstellungen eines Betriebsmittels mit Kontaktpolen (NO/NC/CO, Haupt-/Hilfsstrom), Kontaktspiegel unter dem Hauptsymbol, Unterbrechungsstellen gleicher Bezeichnung, benachbarte Potenzialverbinder. Gespeichert werden nur `ProjectSettings.crossReferences` und der Layer `crossReferences` (Migration 5).
- Alle Änderungen laufen über `Command`s, die Vorher/Nachher-`ChangeSet`s erzeugen; Undo = Inverse, Persistenz = dieselben ChangeSets (ADR 0009)

## Persistenz
- Schema v13 (Migration 13, ADR 0095, M15): Tabellen `image_blob` (Bilddaten nach Prüfsumme) und `revision_state_image`; Seitenobjekt `image` und Bilder in Vorlagen nennen nur den Verweis. JSON-Ordner mit `images/`. Symbolbibliotheken liegen in `<userData>/symbol-libraries/`, nie im Projekt.
- Schema v12 (Migration 12, ADR 0090, M14): keine neuen Tabellen; `ArticleData.functions`, `TerminalType.levelFunctions`, `SymbolDefinition.pathContactKinds` im JSON, `ProjectSettings.crossReferences.contactMirrorFreeContacts`. Artikelstamm Stand 2 (Zählspalten für den Vorschlag), Makros `formatVersion` 2.
- Schema v11 (Migration 11, ADR 0070, M11): keine neuen Tabellen, nur neuer Stand wegen neuer Seiten-, Funktions- und Darstellungsarten. Makros (`<userData>/macros/`), Plugins (`plugins/`) und Skripte (`scripts/`) liegen im Benutzerordner, nie im Projekt.
- Schema v10 (Migration 10, ADR 0064): Tabellen `custom_rule`, `rule_exception`, `revision`, `translation`; `revision_state` (gepackte Stände, keine Entität); `ProjectSettings.ruleCheck`, `.revisions`, `.languages`. Ab hier gehört zu jeder Migration ein Umsetzschritt für JSON-Ordner und Stände (`upgradeProjectContent`).
- Schema v9 (Migration 9, ADR 0050, M8): Tabellen `cabinet`, `cabinet_surface`, `cabinet_rail`, `cabinet_duct`, `cabinet_placement`; Spalte `page_object.cabinet_surface_id`; Layer `cabinet`; `ProjectSettings.cabinet`.
- Schema v8 (Migration 8, ADR 0044): Tabellen `plc_station`, `plc_module`, `plc_channel`, `bus_network`, `bus_node`; `channelAssignments` in `page_object.data`; `ProjectSettings.plc`.
- Schema v7 (Migration 7, ADR 0038, geplant M6): Tabellen `article`, `article_assignment` (je Besitzerart eine Fremdschlüsselspalte, CHECK), `report_template`, `report_definition`; `ProjectSettings.articles`. Berichtsseiten werden nicht gespeichert, nur Definitionen.
- Artikelstamm (ab M6, ADR 0034/0038): eigene SQLite-Datei `<userData>/articles.ecadparts` (`application_id` „ECAP“, eigene Migrationskette), nur Main, Transaktionen direkt auf der Datei.
- Schema v6 (Migration 6, ADR 0031): Tabellen `terminal_type`, `terminal_strip`, `strip_entry`, `terminal_bridge`, `cable_type`, `cable`, `cable_core`; Spalte `page_object.cable_core_id`; `stripAssignments` in `page_object.data`; Layer `cables`; `ProjectSettings.terminals`/`.reports`. Berichte werden nicht gespeichert.
- Schema v5 (Migration 5, ADR 0026): Layer `crossReferences`, `ProjectSettings.crossReferences`. Querverweise selbst werden nicht gespeichert.
- Schema v4 (Migration 4, ADR 0018): Tabelle `potential`, Spalten `from_object_id`/`to_object_id`/`potential_id` (Fremdschlüssel) an `page_object`, drei Layer, `ProjectSettings.wires`.
- Schema v3 (Migration 3, ADR 0015): `project_symbol`, `device`, Spalten `symbol_id`/`device_id` an `page_object`, neue Layer, `ProjectSettings.designation`.
- `.ecad` = SQLite-Datei (`node:sqlite`, ADR 0002), Tabellen pro Entität, `PRAGMA application_id = 0x45434144`, Schemaversion in `PRAGMA user_version`, Protokoll in `schema_migrations`, Migrationen als TS-Module (ADR 0006)
- App arbeitet auf einer Arbeitskopie, Speichern schreibt atomar zurück (Temp im Zielordner + Rename), Backup vor dem ersten Überschreiben einer migrierten Datei (ADR 0003)
- JSON-Ordner `*.ecadjson` für Git (ab M9, ADR 0054): eine Datei je Seite, deterministisch, ohne Zeitstempel; Import als neues Projekt über `diffSnapshots` und `applyChanges`. M9 ändert das Schema nicht.

## Rendering (ADR 0007)
- `DocumentState` → `buildPageDisplayList` (render/scene, rein, DOM-frei) → `PageDisplayList` (Zeichenbefehle je Objekt, ganzzahlig gerundet) → Backends: Canvas 2D (Bildschirm), SVG (Golden/Diagnose), PDF (ab M5 io `writePdf`, eigener Writer, ADR 0033).
- Berichtsseiten (ab M5): `ReportPageLayout` → render `buildReportPageDisplayList` (Rahmen wie Schaltplanseiten + Inhalt `source.type = 'report'`) → dieselben Backends. Schriftmaß gemeinsam: `StandardFontMetrics.capHeightRatio`. Querverweis-Items tragen ab M5 `DisplayItem.role = 'crossReference'`.
- Bildschirm: Culling über R-Baum (ADR 0011), Batching gleicher Stile, getrennte Canvas-Ebenen Szene/Overlay, LOD nur im Bildschirm-Backend, Frames nur bei Änderung.
- Golden-Tests vergleichen die Display-Liste als JSON (bytegleich) auch über Speichern/Laden; E2E vergleicht Canvas-Pixel vor/nach Neuladen.
- WebGL ist ein mögliches späteres Backend hinter derselben Display-Liste (neues ADR).

## Symbole (ab M2, ADR 0014, 0017)
- Eigenes JSON-Format aus Grundformen (Quelle), SVG wird erzeugt. Anschlüsse im 4-mm-Raster, Varianten = Drehen/Spiegeln der Instanz.
- Mitgelieferte Bibliothek `ecad.iec60617` in `packages/symbols/library/` (ein JSON je Symbol), Teil des Renderer-Bundles; weitere Bibliotheken per Import (`*.ecadlib.json`, Main-Dialog, Prüfung in core).
- Beim Platzieren wird die Definition ins Projekt kopiert; `layoutSymbolInstance` (core) ist die eine Stelle für Hüllkörper, Hit-Test, Fang und Zeichnen.
- Eigenschaftenfenster und Betriebsmittel-Navigator sind abgeleitete Abfragen in core (`inspector.ts`), die UI zeigt sie generisch.

## Leitungen und Netze (ab M3, ADR 0018–0024)
- Leitung = Seitenobjekt mit ausdrücklichen Ankern; verbunden ist nur, was verankert ist (Kreuzung ≠ Verbindung). Abzweig = Knoten (Befehl teilt die Leitung). Seitenübergreifend nur über Namen: gleiche Unterbrechungsstellen-Bezeichnung, gleiche Potenzialdefinition.
- Routing: eigene A*-Suche auf dem Seitenraster in `packages/core/src/routing` (rein, ohne Dokumentmodell); `buildRouteRequest` sammelt Hindernisse über PageQueries. `auto`-Leitungen werden beim Verschieben neu geroutet, `manual` per Gummiband nachgeführt.
- Bestehende Befehle (Verschieben, Transformieren, Löschen, Zwischenablage, Projektsymbole aktualisieren) führen Leitungen mit (`WireConsistencyAffectedCommands`).
- Elektrische Bedeutung der Anschlüsse: optionale Symbolfelder `bridgedConnections` (gleiches Netz, z. B. Klemme) und `potentialPaths` (Potenzialdurchgang, z. B. Kontakt), Standard aus rules/ (`resolveBridgedConnections`, `resolvePotentialPaths`).
- Netze: `computeConnectivity` (Union-Find, Referenz) und `ConnectivityEngine` (Seiten-Cache, inkrementell), im Renderer neben PageQueries gepflegt. Netzliste `ecad-studio.netlist` v1 kanonisch serialisiert (ohne IDs/Zeitstempel/Koordinaten), Golden-Dateien von Hand (standards-expert).
- Regelprüfung Basis in `packages/core/src/rules/check` (`runRuleCheck`, 17 Codes, i18n `ruleCheck.<code>`), auf Befehl, nicht gespeichert.
- Austauschdateien werden beim Import ladetolerant geprüft (unbekannte Felder entfernen mit Warnung, ADR 0023).

## Querverweise und Pfade (ab M4, ADR 0025–0027)
- Pfade: rules/ `computePagePaths`/`getPathAt` aus `computeFrameLayout` (gleiche Funktion für den Platzhalter `{column}` der Leitungsnummer). Pfadreferenz: rules/ `formatPathReference` (Struktur nach Regel `differing`).
- Pole: rules/ `resolveContactPoles` (aus Kontaktart und Potenzialdurchgängen).
- Modell und Engine: `packages/core/src/crossReference` (`computeCrossReferences`, `createCrossReferenceEngine`, `layoutCrossReferences`, `hitTestCrossReference`). Die Engine liefert je Commit die Objekte, deren Anzeige sich geändert hat – auch auf anderen Seiten.
- Darstellung: render zeichnet `CrossReferenceLayout` als eigenes Item je Quellobjekt auf dem Layer `crossReferences`; der Hüllkörper des Symbols in PageQueries bleibt unabhängig von anderen Seiten. Lage aus dem Symbolplatzhalter `crossReference` oder Standardlage; je Instanz verschiebbar über reservierte `textPlacements`-Schlüssel.
- Navigation: Doppelklick auf einen Querverweis bzw. „Querverweis folgen“ → `revealObject`; Verlauf Zurück/Vor im EditorController.

## Klemmen, Stecker, Kabel und Berichte (ab M5, ADR 0028–0033)
- Netze: Anschlüsse gleicher Klemme/Ebene (über alle Darstellungen), Stift↔Buchse desselben Pins und Brücken werden in der seitenübergreifenden Zusammenführung vereinigt; Netzliste fasst Leistenanschlüsse zu einem Knoten je Klemme/Ebene/Seite zusammen (erste Darstellung koordinatenfrei; Anschlüsse ohne galvanische Verbindung im Symbol, z. B. Sicherungsklemme, bleiben nach Ober-/Unterseite getrennt; ADR 0020 Nachtrag M5-Review).
- Verbindungen: core `computeConnections` (rein, auf Anforderung): Leitungskomponenten über Knoten und Unterbrechungsstellen, Endpunkte Anschluss/Potenzialverbinder/offen, Kette in Tiefensuche bei > 2 Endpunkten, Brücken als Verbindungen, Ader je Verbindung. Seite intern/extern und Kabelseiten aus rules/.
- Querverweise lassen Leisten- und Kabel-Devices aus.
- Berichte (`packages/reports`, rein): Modell (`TerminalPlanModel`, `CablePlanModel`, `ConnectionListModel`) → `ReportTable` (formatiert, Texte aus eigenem Katalog de/en) → `ReportPageLayout[]` (Seitenmodell im Zeichenbereich der Rahmenvorlage) → render. CSV: `ReportTable` → `CsvTable` → io `serializeCsv` (Dialekt `excelDe`/`rfc4180`).
- Export: Renderer baut die Seiten, Main schreibt PDF/CSV über IPC `report:*` (streng validiert, Pfad nur aus dem Speichern-Dialog, atomar), Schrift Noto Sans aus den App-Ressourcen; CSV-Dialekt über `report-preferences:*` (ADR 0033 Nachtrag).
- In M5 sind Berichte eine Ansicht (Berichtsfenster, live berechnet) mit Export; Berichtsseiten im Seitenbaum folgen in M6 auf demselben Seitenmodell (ADR 0032).

## Artikel, Stückliste und Berichtsseiten (ab M6, ADR 0034–0038)
- Stamm ↔ Projekt: Der Stamm (Main, db `createArticleLibraryStore`) liefert Datensätze über IPC `article-library:*`; Befehle in core kopieren sie als `Article` ins Projekt (`assignArticle`, `upsertProjectArticles`). Abgleich nur ausdrücklich (`diffProjectArticles`).
- Import: Main liest die Datei (Grenzen), io `parseCsvFile`/`readXlsxFile` (eigener ZIP-/XML-Leser, `inflateRawSync` injiziert, ADR 0037) → `TabularWorkbook` → Assistent im Renderer (nur Vorschauzeilen, Token) → io `mapArticleRows` → db `upsert` in einer Transaktion.
- Auflösung: core `resolveArticleUsages` (rein): eigene Zuordnungen, Vererbung Klemmentyp → Klemme (Endplatte über `endPlate`), Kabeltyp → Kabel (`perCableLength`), Zubehör eine Ebene, Variantenregel. Geld/Mengen ganzzahlig (1/10 000 bzw. 1/1000), Zeilensumme mit BigInt.
- Berichte: neue Arten `billOfMaterials`, `deviceList`, `tableOfContents`, `coverSheet` (bom.ts). Neue Stufe `applyReportTemplate` (Filter, Gruppierung, Sortierung, Spalten, Summenzeilen) zwischen Tabelle und Seitenlayout; Standardvorlagen im Code von reports, eigene als Projektdaten und `*.ecadreport.json`.
- Berichtsseiten: gespeicherte `ReportDefinition` (Abschnitt vorn/hinten), Seiten berechnet (`buildReportPageSet`, Inhaltsverzeichnis mit Fixpunkt), Kennung je Bericht (`STL/1`), Blattzählung über `ProjectPageOrder` (`SceneContext.pageNumbering`). Desktop rechnet nach Commits entprellt nur betroffene Definitionen neu (`ReportKindDependencyMap`).
- Suchen/Ersetzen: core `searchProject`/`createReplaceCommand` (kein Regex, ersetzt nur freie Texte, ein ChangeSet).
- Ebene-Schreibweise der Klemmen an einer Stelle (rules `formatStripEntryLevelName`, `ActiveStripLevelSuffixMode`), Mehrstockklemmen immer mit Suffix (Anwender 2026-12-21).

## SPS und Bus (ab M7, ADR 0039–0044)
- Fachlogik in `packages/core/src/plc` (rein): Adressen formatieren/lesen, Slots, Feldrollen, Vorlagen, `checkPlcPlacement`, `computePlcAssignments` (aus `ConnectivityModel`, nie gespeichert), Austauschmodell und Importplan.
- Die Netzberechnung bleibt unverändert; Baugruppen sind wie Leisten und Kabel von Querverweisen ausgenommen.
- Berichte `plcAssignmentList`, `plcAddressOverview`, `busNodeList` auf der Pipeline aus ADR 0032/0036.
- Austausch: core `buildPlcExchange` → IPC `plc:export` → Main: Prüfung, io `writePlcCsv`/`writePlcAml` → Dialog. Rückweg `plc:import` → io-Leser → Vorschau `planPlcImport` im Renderer → `createPlcImportCommand` (ein Undo-Schritt).

## Schaltschrankaufbau (ab M8, ADR 0045–0050)
- Fachlogik in `packages/core/src/cabinet` (rein, nichts davon gespeichert): `resolveCabinetDeviceSize`, `computeCabinetLayout` (Lagen, Schienenbelegung, Befunde), `checkCabinetPlacement` (Vorschau), `createDuctNetwork` (Wege), `computeCabinetWiring` (Verdrahtungsliste, geschätzte Längen, Füllgrad).
- Darstellung: core `layoutCabinetView` → render (`src/cabinet`) → Display-Liste → Canvas, SVG, PDF. Aufbaufenster und Seite nutzen dieselbe Funktion. Maßzahlen kommen aus dem Modell, nicht vom Blatt.
- Berichte `cabinetWiringList`, `cabinetLabelList`, `cabinetDuctList` auf der Pipeline aus ADR 0032/0036. PDF und CSV über die vorhandenen Kanäle `report:*`.
- Regeln `cabinet.*` übernehmen die Befunde aus `computeCabinetLayout`; Kollisionen sperren keinen Befehl.

## Import/Export und Austausch (ab M9, ADR 0051–0057)
- Projekt-PDF: Seiten in `ProjectPageOrder`, Lesezeichenbaum aus reports `buildProjectBookmarks`, io `createPdfWriter` schreibt seitenweise.
- DXF: io `writeDxf` aus der Display-Liste (jede Seitenart, Montagefläche 1:1); io `readDxf` → `DxfDrawing` → core `planDxfImport`/`createDxfImportCommand`. Import liefert nur Grafik, nie Leitungen.
- Bilder: SVG aus render im Worker, PNG vom Canvas-Backend im Renderer.
- Excel: io `writeXlsx` für Berichte (reports `reportTableToXlsx`) und die Beschriftungsmappe (core `buildLabelExchange`, `planLabelImport`, Schlüssel = ID).
- AutomationML für SPS-Programme (ADR 0057): core `buildPlcApc` → `PlcApcModel` → io `writePlcApc`; zurück io `readPlcAmlAny` (Profil am Inhalt erkannt) → core `resolvePlcApc` → `PlcExchangeModel` → Vorschau und Befehl aus M7. Das eigene Profil (ADR 0042) bleibt Vorgabe.
- Fachlogik ohne Formatwissen in `packages/core/src/exchange`, Bytes nur in io.

```
Export  Renderer: DocumentState festhalten ─export:begin─► Main: Dialog, Token
                  je 20 Seiten Display-Listen ─export:append─► Main: prüfen ─► Worker: io/render
                  Lesezeichen ─export:finish─► Worker: Bytes ─► Main: atomar schreiben
Import  Main: Dialog, Größe prüfen, lesen ─► Worker: io-Leser ─► Renderer: Vorschau (core plan…) ─Command─► wie M1
JSON    Main: Flush, loadDocument ─► Worker: writeProjectJson ─► Main: Ordner schreiben (kein Weg über den Renderer)
```

## Qualität, Revisionen, Teamarbeit (ab M10, ADR 0058–0064)
- Regelprüfung: `evaluateRules` legt Projekteinstellungen, eigene Regeln (deklarativ, ohne Programmcode und ohne reguläre Ausdrücke) und begründete Ausnahmen um `runRuleCheck`.
- Revisionen: `Revision` ist eine Entität; der Stand bei der Freigabe liegt als gepackter Vollstand nur in der `.ecad`, Schlüssel ist die Prüfsumme. `compareStates` berechnet Änderungen je Betriebsmittel, Leitung und Seite.
- `checkEditAllowed` (core) entscheidet als einzige Stelle über die Freigabesperre.
- Zusammenführen von Kopien und Rollen sind zurückgestellt (ADR 0061, 0062).
- Mehrsprachigkeit: Wörterbuch je Projekt; `localizeDocument` liefert ein Dokument mit ersetzten Texten für Zeichnung, Schriftfeld, Berichte und Export. Befehle arbeiten nie darauf.

```
Freigabe        Renderer ─revision:archive-state─► Main: Flush, loadDocument ─► Worker: JSON, SHA-256, gzip ─► db revision_state
                Prüfsumme ─► Command releaseRevision ─► wie M1
Vergleich       revision:load-state ─► Worker: entpacken, umsetzen ─► Renderer: compareStates ─► Fenster, Bericht
```

## Erweiterungen (ab M11, ADR 0065–0070)
- **Fachrichtung:** Die Seitenart entscheidet, ob eine Seite elektrisch ausgewertet wird (`getPageDiscipline`, einzige Stelle). `singleLine`, `fluid` und `process` gehen nie in Netze, Verbindungen, Kontaktspiegel und Nummerierung ein; `overview` bleibt elektrisch. Wer Seitenobjekte direkt liest, muss danach fragen.
- Ein Betriebsmittel hat Darstellungen in mehreren Fachrichtungen, aber höchstens eine Hauptdarstellung; eine elektrische geht vor.
- **Makros:** `ClipboardPayload` mit Platzhaltern und Wertesätzen; `insertMacro` läuft über `planPaste`. Fremde Dateien prüft der Worker.
- **Plugins und Skripte:** Fremdcode läuft im Web Worker eines versteckten Fensters mit eigener Sitzung, ohne Node, Netz, Dateien und Oberfläche. Lesen über flache Datensätze, Ändern über eine feste Liste von Operationen, die core zu einem Command zusammenfasst.
- Mitgelieferte Bibliotheken: `ecad.iec60617`, `ecad.fluid`, `ecad.process`, `ecad.building`.

```
Makro    Bibliothek ─macro:get─► Renderer: Werte, planMacroInsert (Vorschau) ─Command insertMacro─► wie M1
Plugin   Worker im Sandbox-Fenster ─plugin-sandbox:message─► Main: Absender, Form, Rate, Recht
         ─plugin:message─► Renderer broker: Recht, Zustand ─► core: Datensätze | ein Command ─► DocumentAdapter.execute ─► wie M1
         Antwort ─plugin:send─► Main ─► Sandbox;  Abbruch, Zeit, Speicher: Main beendet den Prozess
```

## Datenfluss Artikel und Berichtsseiten (ab M6)
```
Renderer: Artikelstamm-Fenster ─article-library:search/get-by-keys─► Main ─► db ArticleLibrarySession (articles.ecadparts)
          Zuordnen ─Command assignArticle (ArticleData aus dem Stamm)─► DocumentEditor ─ChangeSet (article + articleAssignment)─► wie M1
          Import ─article-library:import-open─► Main: Dialog, io parse ─Token+Vorschau─► Assistent ─import-preview/apply─► Main: io mapArticleRows, db upsert
          Commit ─(entprellt, betroffene Definitionen)─► core resolveArticleUsages + reports buildReportPageSet ─► Seitenbaum „Berichte“ + Vorschau (render)
          Datenblatt ─article:open-datasheet─► Main: Prüfung, Rückfrage, shell.openExternal
```

## Berechnungen
- Netzliste, Querverweise, Regelprüfung: reine Funktionen auf einem Modellschnappschuss, in Worker ausführbar (Worker erst bei Bedarf, M12)
- Inkrementell: Änderungsmenge → betroffene Seiten/Netze/Querverweise neu berechnen (Netze: Seiten-Cache + billige seitenübergreifende Zusammenführung, ADR 0019)

## Pakete und Grenzen (Stand M5; M6 bis M9 ändern keine Grenzen, io bleibt ohne Node-APIs)
| Paket | Name | Darf importieren | Darf NICHT | Inhalt M0 |
|---|---|---|---|---|
| `packages/core` | `@ecad/core` | nichts (nur eigene Dateien) | Node-APIs, Dateisystem, DB, Electron, React, andere `@ecad/*` | `src/contracts/` (Typen + Konstanten); Domänenlogik ab M1 |
| `packages/db` | `@ecad/db` | `@ecad/core`, `node:*` (inkl. `node:sqlite`) | Electron, React, `@ecad/desktop` | `createProjectStore` (implementiert `ProjectStore`), Migrationen, Fixtures |
| `packages/render` | `@ecad/render` | `@ecad/core` | Electron, `@ecad/desktop`; in `src/scene/**` und `src/svg/**` zusätzlich keine DOM-Globals (ESLint) | ab M1: Szenenaufbau, Canvas-2D-/SVG-Backend, Kamera, PageRenderer |
| `packages/symbols` | `@ecad/symbols` | `@ecad/core` | Electron, `@ecad/desktop`, `@ecad/render`, Node-APIs zur Laufzeit (nur Tests/Skripte) | ab M2: Bibliothek (JSON je Symbol), Katalog/Suche, SVG-Ausgabe, Symbol-Editor-Logik (`src/editor`) |
| `packages/reports` | `@ecad/reports` | `@ecad/core` | Electron, `@ecad/desktop`, Node-APIs zur Laufzeit | ab M5: Berichtsmodelle, Tabellen, Seitenlayout, Textkatalog de/en |
| `packages/io` | `@ecad/io` | `@ecad/core` (`types: []`, keine Node-APIs: Schrift und Kompression werden übergeben) | Electron, `@ecad/desktop`, `@ecad/render` (Schriftmaß kommt aus den Contracts) | ab M5: PDF-Writer (TrueType-Teilmenge), CSV-Serializer, Export-Validatoren |
| `apps/desktop` | `@ecad/desktop` | alle `@ecad/*`, Electron, React | – (Renderer: kein Node, kein Electron, kein `@ecad/db`) | Main, Preload, Renderer, i18n, Logging, E2E |

Die Grenzen sind in `eslint.config.js` per `no-restricted-imports` erzwungen; `@ecad/core` hat zusätzlich `types: []`, sieht also keine Node-Typen.

Interne Pakete werden als TypeScript-Quelltext konsumiert (`exports` → `src/index.ts`), gebündelt wird nur die App (ADR 0001).

## Contracts (`packages/core/src/contracts/`)
| Datei | Inhalt |
|---|---|
| `result.ts` | `Result<T,E>`, `Ok`, `Err`, `AsyncResult` – erwartbare Fehler werden zurückgegeben, nicht geworfen |
| `errors.ts` | `ErrorCodes`, `ErrorCode`, `EcadError` (code, messageKey `errors.<CODE>`, params, detail), `EcadResult` |
| `logger.ts` | `Logger`, `LogLevel`, `LogContext`, `LogRecord` |
| `project.ts` | `ProjectInfo`, `ProjectInfoPatch`, `NewProjectInput`, `ProjectInfoLimits`, `Language`, `SupportedLanguages` |
| `migration.ts` | `Migration`, `MigrationContext`, `SqlValue`, `MigrationReport`, `AppliedMigration` |
| `persistence.ts` | `ProjectStore`, `ProjectSession`, `ProjectStoreOptions`, `ProjectStoreFactory`, `SaveOptions`, `SaveReport`, `OpenedProject`, `EcadFile` |
| `ipc.ts` | Kanalnamen (`IpcInvokeChannels`, `IpcSendChannels`, `IpcEventChannels`), Payloads, `ProjectState`, `IpcInvokeMap`, `IpcRequestValidators`, Renderer-API `EcadApi` (`window.ecad`) |
| `geometry.ts` (M1) | `Coord` (1/100 mm, ganzzahlig), `AngleMdeg`, `Units`, `CoordLimits`, `Point`, `Box`, `Size`, `Vec2` |
| `document.ts` (M1) | Seitenformate, Struktur (IEC 81346 Aspekte, Präfixe, Schreibweisen), Layer/Linienarten/Strichmuster, `BuiltinIds`, `Page`, alle `PageObject`-Varianten, `ProjectSettings`, `ProjectProperty`, Limits, `DocumentSnapshot` |
| `titleBlock.ts` (M1) | Vorlagenformat `ecad-studio.title-block` v1: Rahmen, Feldeinteilung, Schriftfeld, Platzhalterquellen, Austauschdatei |
| `changes.ts` (M1) | `EntityTypeMap`, `EntityChange`, `ChangeSet`, Limits |
| `commands.ts` (M1) | `DocumentState`, `Command`, `UndoStack`, `Transaction`, `DocumentEditor`, Ereignisse |
| `query.ts` (M1) | `SpatialIndex`, `TextMetricsProvider`, `PageQueries` (Hüllkörper, Culling, Hit-Test, Rahmenauswahl, Fang) |
| `render.ts` (M1) | `DrawCommand`, `DisplayItem`, `PageDisplayList`, `SceneContext`, `DrawBackend`, `Camera`, `Viewport`, `OverlayState`, `PageRenderer`, `RenderStats` |
| `documentPersistence.ts` (M1) | `ProjectDocumentSession`/`ProjectDocumentStore` (erweitern M0-Contracts abwärtskompatibel), `applyChanges`, `loadDocument`, `createFromTemplate` |
| `symbol.ts` (M2) | Symbolformat (`SymbolDefinition`, Grafik, Anschlüsse, Textplatzhalter, Darstellungsarten), Bibliotheksdatei `ecad-studio.symbol-library` v1, `ProjectSymbol`, `SymbolPlacement` (Transformationsregel), `SymbolCatalog`, `SymbolDraftEditor` |
| `device.ts` (M2) | `FunctionKinds`/`FunctionDefinition`, `Device`, `SymbolInstanceObject`, `DesignationSettings`, Signaturen Auto-BMK/Formatieren/Parsen |
| `deviceModel.ts` (M2) | Erweiterungen für `PageObject`/`EntityTypeMap`/`DocumentState`/`DocumentSnapshot`/`ProjectSettings`/Layer/Fang samt freigegebener Integrationsliste (T1a) |
| `editing.ts` (M2) | `DeviceCommandFactories` (Platzieren, Devices, Transformieren, Einfügen …), `TransformRequest`, `ClipboardPayload` (M3: optional `potentials`), `SymbolInstanceLayout`; `updateProjectSymbolsFromLibrary` übernimmt optional `connectionGrid` (Review-Fix aus M2, vom architect in der M3-Planung bestätigt) |
| `inspector.ts` (M2) | `PropertySheet`/`PropertyField`/`PropertyEdit`, `BuildPropertySheet`, `CreatePropertyEditCommand`, `DeviceTreeNode`, `BuildDeviceTree` |
| `symbolIpc.ts` (M2) | Kanalgruppe `symbol-library:import/export`, `SymbolIpcRequestValidators`, `EcadRendererApiM2` |
| `wiring.ts` (M3) | `WireObject`/`WireEnd`, `JunctionObject`, `PotentialConnectorObject`, `ContinuationObject`, `PotentialDefinition`, Attribute (Farbkürzel, Querschnitt), `WireSettings`/Nummerierung, `SymbolConnectivityFields`, Layouts, rules-Signaturen (Durchgänge, Nummernvorlage) |
| `wireModel.ts` (M3) | Erweiterungen für `PageObject`/`EntityTypeMap`/`DocumentState`/`DocumentSnapshot`/`ProjectSettings`/Layer/Fang samt freigegebener Integrationsliste (T1a) |
| `connectivity.ts` (M3) | `Net`, `ConnectivityModel`, `ConnectivityEngine`, Netzlistenformat `NetlistFile` (kanonisch), Build/Serialize/Validate |
| `ruleCheck.ts` (M3) | `RuleCodes` (17), Schweregrade, `RuleMessage`/`RuleTarget`, `RunRuleCheck`, Budget |
| `routing.ts` (M3) | `RouteRequest`/`RouteResult`, `RouteOrthogonal`, `AdjustRoute`, `SimplifyRoute`, `BuildRouteRequest`, Defaults/Budget |
| `wiringEditing.ts` (M3) | `WiringCommandFactories`, Eingaben/Patches, Nummerierungsanfrage, Pflichten der M1/M2-Befehle (`WireConsistencyAffectedCommands`) |
| `wiringIpc.ts` (M3) | Kanalgruppe `netlist:export`, `WiringIpcRequestValidators`, `EcadRendererApiM3` |
| `crossReference.ts` (M4) | Pfadmodell (`PathColumn`, `PagePathLayout`, `ComputePagePaths`, `GetPathAt`, `FormatPathReference`), Kontaktpole (`ContactPole`, `ResolveContactPoles`), `CrossReferenceModel`/`CrossReferenceEngine`/`CrossReferenceUpdate`, Kontaktspiegel, `LayoutCrossReferences`, `HitTestCrossReference`, `CrossReferenceSettings`, reservierte `textPlacements`-Schlüssel, Budget |
| `crossReferenceModel.ts` (M4) | Layer `crossReferences` (feste ID), Regelcode `device.secondaryWithoutMain`, freigegebene Integrationsliste (T1: Layer + `ProjectSettings.crossReferences`; T5: `RuleCodes`) |
| `terminals.ts` (M5) | `TerminalType`, `TerminalStrip`, `StripEntry` (Klemme/Pin/Zubehör), `TerminalBridge`, `StripPinRef`/`StripAssignments`, `TerminalSettings`, rules-Signaturen (Slots, Namen, Zubehör, Seite intern/extern), `TerminalCommandFactories` |
| `cables.ts` (M5) | `Cable`, `CableCore` (Rollen), `CableType`, `CableDefinitionObject` + Layout, rules-Signaturen (Kurzaufbau, Aderzuordnung), `CableCommandFactories` |
| `connections.ts` (M5) | `ConnectionEndpoint`, `DerivedConnection`, `DerivedConnectionModel`, `ComputeConnections`, Budget |
| `terminalCableModel.ts` (M5) | Integrationsliste (Seitenobjekt `cableDefinition`, Layer `cables`, 7 Entitätsarten, State-/Snapshot-Erweiterung, Textquelle `strip.entryName`, Regelkategorien/-codes, Menübefehle) |
| `reports.ts` (M5) | Berichtsmodelle, `ReportColumnKeys`, `ReportTable`, `ReportPageLayout`/`ReportGraphic`, `CsvTable`, `ReportSettings`, Signaturen Build/Format/Layout/`BuildReportPageDisplayList` |
| `exportFormats.ts` (M5) | CSV-Dialekte, `SerializeCsv`, `PdfDocumentInput`, `WritePdf`, Grenzen |
| `reportIpc.ts` (M5) | Kanalgruppe `report:export-pdf`/`report:export-csv`, Validatoren, `EcadRendererApiM5` |
| `articles.ts` (M6) | `ArticleData`/`Article`, Schlüssel, Einheiten, Geld/Mengen ganzzahlig, Maße, ECLASS-Feld, Datenblatt-Regeln, `ArticleAssignment` (Besitzer, Mengenart, Zweck, Variante), `ArticleSettings`, `ResolveArticleUsages`, `ArticleCommandFactories`, Abgleich |
| `articleLibrary.ts` (M6) | Stammdatei, `ArticleLibraryStore`/`Session` (db), Suche, Upsert, Import-Zuordnung (`ArticleImportMapping`, `MapArticleRows`) |
| `tabularImport.ts` (M6) | Neutrales Tabellenmodell, `ParseCsvFile`, `ReadXlsxFile`, `InflateRawFunction`, Grenzen gegen feindliche Dateien |
| `bom.ts` (M6) | Stückliste (Gruppierung, Summen je Währung), Betriebsmittelliste, Inhaltsverzeichnis, Deckblatt, Budgets |
| `reportTemplates.ts` (M6) | Berichtsvorlage (Spalten, Sortierung, Gruppierung, Filter, Summen, Deckblatt), Datei `ecad-studio.report-template` v1, `ApplyReportTemplate`, `ReportDefinition`, `ProjectPageOrder`/`ProjectPageNumbering`, `BuildReportPageSet`, Abhängigkeiten |
| `articleModel.ts` (M6) | Integrationsliste (4 Entitäten, State-/Snapshot-Erweiterung, `ProjectSettings.articles`, Berichtsarten/Spalten/Zeilenart `sum`, Regelcodes, Menübefehle) |
| `articleIpc.ts` (M6) | Kanäle `article-library:*`, `article:open-datasheet`, `report-template:import/export`, `settings:set-csv-dialect`, `AppSettingsExtensionM6`, `EcadRendererApiM6` |
| `search.ts` (M6) | Suchen/Ersetzen: Bereiche, Treffer, `SearchProject`, `CreateReplaceCommand` |
| `plc.ts` (M7) | Entitäten Station/Baugruppe/Kanal/Netzwerk/Teilnehmer, Adressen und Schreibweisen, `PlcSettings`, Slots, Vorprüfung beim Platzieren, `ComputePlcAssignments`, `PlcCommandFactories`, Navigatorbaum |
| `plcExchange.ts` (M7) | `PlcExchangeModel` (ohne IDs), Importplan/-befehl, CSV-Spalten, AutomationML-Namen, Signaturen der io-Leser/-Schreiber |
| `plcReports.ts` (M7) | Modelle Belegungsliste, Adressübersicht, Busteilnehmer |
| `plcModel.ts` (M7) | Integrationsliste (5 Entitäten, State-/Snapshot-Erweiterung, `ProjectSettings.plc`, `channelAssignments`, Textquellen `plc.*`, Berichtsspalten, Regelcodes, Menübefehle) |
| `plcIpc.ts` (M7) | Kanäle `plc:export`, `plc:import`, `EcadRendererApiM7` |
| `cabinet.ts` (M8) | Entitäten Schrank/Fläche/Schiene/Kanal/Platzierung, `CabinetViewObject`, `CabinetSettings`, `CabinetCommandFactories`, Navigatorbaum |
| `cabinetLayout.ts` (M8) | Abgeleitet: Bauteilmaße, Aufbau und Befunde, Kanalnetz, Verdrahtungsmodell mit Füllgrad, Ansichtslayout, Hit-Test, Budgets |
| `cabinetReports.ts` (M8) | Modelle Verdrahtungsliste, Beschriftungsliste, Kanalbelegung |
| `cabinetModel.ts` (M8) | Integrationsliste (5 Entitäten, Seitenobjekt, Seitenart, Layer, State-/Snapshot-Erweiterung, `ProjectSettings.cabinet`, Berichtsspalten, Regelcodes, `CabinetRuleTarget`, Menübefehle) |
| `projectExport.ts` (M9) | Exportziele und Auftragsgrenzen, `BuildProjectBookmarks`, `PdfWriterSession`/`CreatePdfWriter`, `ValidateDisplayPages` |
| `dxf.ts` (M9) | `WriteDxf`, `ReadDxf`, `DxfDrawing`, Grenzen und Warnungen, Importplan und -befehl |
| `labelExchange.ts` (M9) | `WriteXlsx`, `XlsxSheet`, `ReportTableToXlsx`; Beschriftungsmodell, Importplan/-befehl, Mappe lesen/schreiben |
| `projectJson.ts` (M9) | Ordnerformat `ecad-studio.project-json` v1, `ProjectJsonDataKeys`, Schreiben/Lesen, `DiffSnapshots` |
| `exchangeIpc.ts` (M9) | Kanäle `export:*`, `report:export-xlsx`, `dxf:import`, `labels:*`, `project-json:*`, `EcadRendererApiM9`, Menübefehle |
| `plcApc.ts` (M9) | AutomationML nach AR APC 1.4.0: Dateimodell `PlcApcModel`, Hinweise auf Verluste, `BuildPlcApc`/`ResolvePlcApc` (core), `WritePlcApc`/`ReadPlcAmlAny` (io), Integrationsliste |
| `ruleConfig.ts` (M10) | Neue Regelcodes, `RuleCheckSettings`, `RuleException`, `CustomRule` mit Feldern und Operatoren, `EvaluateRules`, Regeldatei `*.ecadrules.json` |
| `access.ts` (M10) | `CheckEditAllowed` (Freigabesperre) |
| `revision.ts` (M10) | `Revision`, abgelegte Stände (`ArchivedStateStore`), `CompareStates`, Schriftfeldquellen, Berichtsmodelle |
| `translation.ts` (M10) | Wörterbuch, `LocalizeDocument`, Austausch CSV/XLSX, Importplan |
| `qualityModel.ts` (M10) | Integrationsliste (4 Entitäten, State-/Snapshot-Erweiterung, 3 Einstellungsgruppen, Befehle, Berichtsspalten, Menübefehle) |
| `qualityIpc.ts` (M10) | Kanäle `revision:*`, `translation:*`, `rules:*`, Worker-Aufgaben, `UpgradeProjectContent`, `EcadRendererApiM10` |
| `disciplines.ts` (M11) | Fachrichtung je Seitenart, erlaubte Darstellungen und Invarianten, neue Funktionsarten, Linienarten, Regeln für jede Seite, Querverweis-Zusatz `others` |
| `macro.ts` (M11) | Makroformat `ecad-studio.macro` v1, Platzhalter, Wertesätze, `CreateMacro`, `ValidateMacroFile`, `PlanMacroInsert`, `InsertMacro`, Bibliotheksliste |
| `pluginApi.ts` (M11) | Öffentliche Schnittstelle für Plugins und Skripte, Version 1.0.0; ohne Importe, Quelle von `ecad-plugin.d.ts` |
| `plugin.ts` (M11) | Manifest, Rechte, Grenzen, Sandbox-Protokoll, Auswertung in core |
| `extensionIpc.ts` (M11) | Kanäle `macro:*`, `plugin:*`, `script:*`, Sandbox-Kanal, Worker-Aufgabe `readMacro`, `EcadRendererApiM11` |
| `extensionModel.ts` (M11) | Integrationsliste, Menübefehle |
| `shortcuts.ts` (M12) | Tabelle aller Tastenkürzel, Quelle für Menü, Zeichenfläche, Übersicht, Handbuch |
| `cabinetMaterial.ts` (M12) | Schienen und Kanäle in der Stückliste: Merkmal am Projektartikel, Bedarf je Profil, zwei Regelcodes |
| `delivery.ts` (M12) | Integrationsliste, Wiederherstellung, Stand im Worker packen, Diagnosepaket, Selbsttest, Zoom, `help:open-manual`, `EcadRendererApiM12` |
| `contactNumbering.ts` (M13) | `NumberContacts`: Ordnungsziffern der Kontakte, von M14 austauschbar |
| `placementWiring.ts` (M13) | `PlanPlacementWiring` (ein Plan für Vorschau und Befehl), `wirePlacedObjects`, `deleteAndCloseWires`, `sequenceCommands`, Hinweise |
| `textPlacement.ts` (M13) | Verschiebbare Texte: lesen, treffen, verschieben, zurücksetzen |
| `drawingAids.ts` (M13) | Integrationsliste, `AutoConnectDefault`, App-Einstellung, Menübefehle |
| `articleFunctions.ts` (M14) | `ArticleFunction`, Grenzen, `SwapChangeoverOrder`, Kurzschreibweise mit Fehlerstellen, Vorlagen |
| `deviceFunctions.ts` (M14) | Vorrat, Belegung, Vergabe `NameFromStock`, Vorschlag, Tausch, Befehle |
| `articleFunctionAids.ts` (M14) | Integrationsliste, Regelcodes, Menübefehle, Vorauswahl im Stamm, IPC, Budgets |
| `images.ts` (M15) | `ImageRef`, Lage, Seitenobjekt, Vorlagengrafik, Zeichenbefehl, Grenzen, `ReadImage`, `ImageStore`, Kanäle `image:*` |
| `pdfLinks.ts` (M15) | Sprünge je Seite, Ziele in Berichtszellen, Ansicht am Ziel |
| `printing.ts` (M15) | `PlanPrint`, `BuildPrintDocument`, `MeasurePrintFile`, `PrintBackend`, Kanäle `print:*` |
| `templateEditor.ts` (M15) | Entwurf des Schriftfelds, Feldquellen, Wirkung, Passprüfung, `updateTemplate` |
| `userLibraries.ts` (M15) | Symbolbibliotheken im Benutzerordner, Makroangaben, Werkstatt, Zwischenstand, Kanäle `user-library:*`, `macro-draft:*` |
| `pageTabs.ts` (M15) | Reiter: Zustand und Aktionen |
| `outputModel.ts` (M15) | Integrationsliste, Menübefehle, `EcadRendererApiM15`, Budgets |
| `ioWorker.ts` (M9) | Aufgaben, Nachrichten und Client des Main-Workers, Grenzen |
| `circuitFixture.ts` (M3) | Format der Testschaltungen (`*.schematic.json`), `BuildCircuitDocument` (nur Tests/E2E) |
| `documentIpc.ts` (M1) | Kanalgruppe `document:*`, `project:new-from-template`, `title-block:import/export`, Events `document:reset`/`document:flush-requested`/`editor:menu-command`, Send `editor:menu-state`, `DocumentIpcRequestValidators`/`DocumentIpcSendValidators`, `EcadRendererApi` |

M4-Erweiterungen (optional, rückwärtskompatibel): `titleBlock.ts` (`zones.columnCount?`), `render.ts` (`SceneContext.crossReferences?`, `OverlayState.crossReferenceHover?`/`jumpMarker?`), `documentIpc.ts` (Menübefehle `followCrossReference`, `navigateBack`, `navigateForward`; `EditorMenuState.canFollowCrossReference?`/`canNavigateBack?`/`canNavigateForward?`), `symbol.ts` (Kommentar zur Quelle `crossReference`).

M5-Erweiterungen (optional, rückwärtskompatibel): `render.ts` (`DisplayItemSource` `report`, `DisplayItem.role?`, `StandardFontMetrics`), `editing.ts` (`ClipboardPayload` mit Leisten-/Kabelfeldern).

M6-Erweiterungen (optional, rückwärtskompatibel): `reports.ts` (`ReportRow.values?`, `ReportCellValue`, `ReportPageLayout.definitionId?`/`pageNumbering?`, `ReportTextRotations` = Review M5 N1), `render.ts` (`SceneContext.pageNumbering?`), `terminals.ts` (`StripLevelSuffixModes`, `ActiveStripLevelSuffixMode`, `FormatStripEntryLevelName` = Review M5 N3). Die Desktop-Kanalgruppe `report-preferences:*` (M5) entfällt mit `AppSettingsExtensionM6.csvDialect`.

M9-Erweiterungen (optional, rückwärtskompatibel): `exportFormats.ts` (`PdfBookmark.children?`), `tabularImport.ts` (`TabularImportLimits.maxCells`).

M14-Erweiterungen (optional, rückwärtskompatibel): `articles.ts` (`ArticleData.functions?`), `crossReference.ts` (`ContactMirror.free?`), `editing.ts` (`PlaceSymbolInput.preferredFunctions?`), `articleLibrary.ts` (`ArticleImportRowError.position?`/`notation?`), `terminals.ts` (`levelFunctions?`), `wiring.ts` (`pathContactKinds?`).

M15-Erweiterungen (optional, rückwärtskompatibel): `render.ts` (`PageDisplayList.links?`, `SceneContext.links?`), `projectExport.ts` (`CreatePdfWriter` mit `pageIds?`, `images?`), `reports.ts` (`ReportRow.targets?`, `ReportFormatOptions.links?`, `ReportPageLayout.links?`), `editing.ts` (`ClipboardPayload.images?`), `titleBlock.ts` (`TitleBlockTemplateFile.images?`), `projectJson.ts` (`ProjectJsonContent.images?`).

Contracts ändert nur der architect (oder in Absprache mit ihm); jede Änderung wird hier nachgetragen.

## Prozesse und Datenfluss (M0)
```
┌──────────────── Renderer (sandbox, React) ────────────────┐
│ UI, i18next (de/en)                                        │
│ ruft nur window.ecad.* (EcadApi)                           │
└───────────────▲───────────────────────────┬───────────────┘
   events:      │ project:state-changed     │ invoke: project:new/open/save/save-as/close/
   settings:changed                         │         update-info/get-state, settings:*
                │                           │ send:   log:write
┌───────────────┴──── Preload (CJS, contextBridge) ─────────┐
│ exponiert eingefrorenes EcadApi, keine Logik               │
└───────────────▲───────────────────────────┬───────────────┘
                │                           ▼
┌────────────────────────── Main (ESM) ─────────────────────────────────┐
│ ipc/        Handler + Validatoren (IpcRequestValidators), Sender-Check │
│ project/    ProjectController: Dirty-Rückfragen, Dialoge, Menü-Aktionen│
│             arbeitet NUR gegen ProjectStore/ProjectSession (Contract)  │
│ composition.ts  einzige Stelle, die @ecad/db importiert:               │
│             createProjectStore({ workDir, appVersion, logger })        │
│ logging/, i18n/, menu/, settings/                                      │
└───────────────────────────────────┬───────────────────────────────────┘
                                    ▼
┌──────────────── @ecad/db (node:sqlite) ────────────────┐
│ ProjectStore → ProjectSession (Arbeitskopie in workDir) │
│ Migrationen, atomares Speichern, Backup                 │
└─────────────────────────────────────────────────────────┘
```
- Menü (nativ, Main) und Renderer-Buttons lösen dieselben Controller-Aktionen aus; nach jeder Zustandsänderung sendet Main `project:state-changed`.
- Rückfragen (ungespeicherte Änderungen, Überschreiben, externe Änderung) laufen als native Dialoge in Main; Abbruch → `CANCELLED`.
- Dateipfade kommen nur aus Main-Dialogen, nie aus dem Renderer.

## Datenfluss Dokument (ab M1, ADR 0013)
```
Renderer: UI-Werkzeug ─Command─► DocumentEditor (core) ─onStateChanged─► PageQueries (R-Baum) + PageRenderer (render)
                                     │ onCommitted (ChangeSet)
                                     ▼ Warteschlange, streng nacheinander
          window.ecad.document.applyChanges ──IPC──► Main: Validierung (core validateChangeSet)
                                                        └─► ProjectDocumentSession.applyChanges (db, 1 Transaktion, dirty)
Main ─document:reset─► Renderer holt document:get-snapshot ─► createDocumentState ─► editor.reset
Main ─document:flush-requested─► Renderer (Rollback offener Transaktion, Warteschlange leeren) ─flush-completed─► Main speichert
```
- Das Modell lebt im Renderer (interaktiv, synchron); die Arbeitskopie in Main ist die Wahrheit. Abweichung → Resync.

## Datenfluss Symbole (ab M2)
```
Renderer: @ecad/symbols Katalog ─SymbolDefinition─► Command placeSymbol (core) ─ChangeSet (projectSymbol + device + symbol)─► wie M1
Main: symbol-library:import/export (Dialog, Größenprüfung, core validateSymbolLibraryFile) ◄─► Renderer-Katalog (nur Sitzung)
```

## Datenfluss Leitungen und Netze (ab M3)
```
Renderer: Leitungswerkzeug ─Fang (PageQueries) ─► buildRouteRequest + routeOrthogonal (Vorschau im Overlay)
          Klick ─Command drawWire─► DocumentEditor ─onStateChanged─► PageQueries + PageRenderer + ConnectivityEngine
          Netz hervorheben / Regelprüfung / Netzliste: aus ConnectivityEngine.get() (rein, im Renderer)
          Netzliste exportieren ─netlist:export─► Main: validateNetlistFile, serializeNetlist, Speichern-Dialog
```

## Datenfluss Querverweise (ab M4)
```
Renderer: DocumentEditor ─onStateChanged(delta)─► CrossReferenceEngine.update ─► { all | changedObjectIds }
          EditorController ─► render buildAffectedItems (Querverweis-Items der geänderten Objekte, SceneContext.crossReferences)
          Doppelklick ─hitTestCrossReference─► revealObject (Seite, Zentrieren, Auswahl, jumpMarker) + Verlauf
          kein IPC: nichts davon wird gespeichert
```

## Datenfluss Berichte (ab M5)
```
Renderer: Berichtsfenster ─(offen, nach Commit entprellt)─► computeConnectivity/computeConnections (core)
          reports build*/formatReportTable/layoutReportPages ─► render buildReportPageDisplayList ─► Canvas (Vorschau)
          Export PDF ─report:export-pdf (Display-Listen)─► Main: io validate + writePdf(Schrift aus Ressourcen, zlib) ─► Dialog
          Export CSV ─report:export-csv (CsvTable, Dialekt)─► Main: io validate + serializeCsv ─► Dialog
```

## Zeichnen ohne Handarbeit (ab M13, ADR 0081–0084)
```
Vorschau   Teil am Cursor ─► planPlacementWiring(Zugriff, Teile) ─► Overlay (Auftrennung, neue Leitungen)
Klick      sequenceCommands( placeSymbol ─► wirePlacedObjects ─ derselbe planPlacementWiring ) ─► ein ChangeSet, ein Undo
Zugriff    PageQueries (R-Baum, objectIdsInBox) + ConnectivityEngine (Potenziale, auch weitergegebene)
Kontakte   placeSymbol, assignDevice, Einfügen, Seite duplizieren ─► rules numberContacts ─► connectionNames
Texte      getMovableTexts (vorhandene Layouts) ─► Treffer, Umriss im Overlay ─► moveText beim Loslassen
```
- Dateistand bleibt 11; „automatisch verbinden“ steht in `settings.json`, nicht im Projekt.

## Artikel mit Funktionen (M14, geplant, ADR 0085–0091)
```
Eingabe    Editor / Vorlage / Importspalte (Kurzschreibweise) ─► ArticleData.functions ─► Stamm ─► Kopie im Projekt
Vorrat     wirksame Zuordnungen + Zubehör × Menge ─► resolveDeviceStock ─► Pole in fester Reihenfolge
Belegung   gezeichnete Pole ─(gleiche Namen)─► computeDeviceOccupancy ─► Regeln, Navigator, Kontaktspiegel (frei)
Vergabe    numberNewContacts ─► Vorrat? nameFromStock : numberContacts (M13)
Vorschlag  Bedarf (Renderer) ─IPC─► Main: Vorauswahl im Stamm ─► suggestArticles (core)
Tausch     planArticleSwap ─► Vorschau und swapArticle (ein ChangeSet)
```
- Nichts davon wird gespeichert außer den Funktionen am Artikel. Wechsler: Artikel 11/12/14, Pole 11/14/12, umgesetzt nur in `swapChangeoverOrder`.

## Ausgabe, Vorlagen, Bibliotheken (M15, ADR 0092–0099)
```
Druck      Blätter ─► core planPrint ─print:append (Display-Listen)─► Worker: render buildPrintDocument (HTML mit SVG)
           ─► unsichtbares Fenster, eigene Sitzung, ohne Skript ─► print (Drucker) | printToPDF (Druckdatei, Prüfweg)
Sprünge    layoutCrossReferences.hitRegions | ReportRow.targets ─► PageDisplayList.links ─► io: Ziel über pageIds, sonst weg
Bild       image:import ─► Main: Dialog ─► Worker: io readImage (prüfen, bereinigen) ─► image_blob ─► Command mit ImageRef
           Anzeige: image:get ─► createImageBitmap ─► Zwischenspeicher;  Aufräumen nur beim Öffnen
Vorlage    Entwurf mit eigenem Undo ─► getUsage, checkFit ─► Command updateTemplate (ein ChangeSet)
Bibliothek nach dem ersten Bild user-library:list ─► Worker prüft ─► CatalogStore
Makro      openMacroWorkshop ─► eigenes Dokument im Speicher, eigener DocumentAdapter ─► closeMacroWorkshop ─► macro:save
Reiter     PageTabs (Seite, Kamera, Auswahl) ─► eine Zeichenfläche, ein Undo-Verlauf
```
- Bilddaten stehen nie im Dokumentmodell; wer sie braucht, holt sie über die Prüfsumme.
- `webContents.print` ruft nur `main/printing/backend.ts` auf, Tests ersetzen es.

## Auslieferung (ab M12, ADR 0071–0080)
```
pnpm dist      out/ ─► app.asar ─► electron-builder ─► ECAD Studio.exe (Fuses gesperrt) ─► Setup.exe (NSIS, je Benutzer)
pnpm dist:e2e        dasselbe app.asar ─► electron.exe (für Playwright)
Start          Schemata app + ecad-plugin anmelden ─► crashReporter (ohne Versand) ─► Wiederherstellung? ─► Datei aus der Aufrufzeile?
Oberfläche     app://ecad/index.html (IPC)   app://ecad/manual.html (ohne Preload)
Selbsttest     ECAD Studio.exe --self-test=<Datei> ─► Ergebnis als JSON, Rückgabewert 0/1
```
- Arbeitskopie `<id>.sqlite` mit Begleitdatei `<id>.session.json`; nur Main bietet die Wiederherstellung an.
- Freigabe: Der Worker liest die Arbeitskopie selbst, Main liest das Dokument dafür nicht mehr.
- Zoomen und Verschieben zeigen während der Geste ein fertiges Bild; danach das volle Bild aus der Display-Liste.
- Bäume und lange Listen hängen nur sichtbare Zeilen ein.

## Offene Entscheidungen (ADR nötig)
- Verbindungsreihenfolge an Knoten: Standard in ADR 0030 (Kette in Tiefensuche); Potenziale im Schrank als vorgeschlagene Kette (ADR 0049), von Hand festgelegte Folge bei Bedarf. Querverweis-Anzeige an Unterbrechungsstellen: entschieden in ADR 0026
- Berichtsseiten im Seitenbaum, Berichtsvorlagen: entschieden in ADR 0036; Seitenüberschreibung intern/extern je Klemme (bei Bedarf)
- Pfadeinteilung je Seite unabhängig vom Rahmen (ADR 0025, nur bei Bedarf); Kontaktbelegung frei/belegt: entschieden in ADR 0086, 0091
- Netzberechnung im Worker: nein, rund 15 ms je Änderung bei 500 Seiten (ADR 0076)
- Renderer: entschieden in ADR 0007 (Canvas 2D + Display-Liste)
- Exakte Textmetrik der gebündelten Schrift in core (statt Näherung) – bei Bedarf; Schriftfeldfelder ab M9 mit Breitentabelle in render
- Benutzerordner für Symbolbibliotheken: entschieden in ADR 0097; System-Zwischenablage: bei Bedarf
- Seitenweises Nachladen: nicht nötig bis 500 Seiten (ADR 0076)
- Mehrbenutzer: zurückgestellt (ADR 0061, 0062)
- Plugin-Sandbox: entschieden in ADR 0068; läuft aus einem asar (Versuch M12), gesperrte Fuses noch zu prüfen (T3)
- db in Worker/Utility-Prozess auslagern (wenn synchrone SQLite-Zugriffe die UI spürbar blockieren)
- Wiederherstellung nach Absturz: entschieden in ADR 0073
- Paketierung und Fuses: entschieden in ADR 0071; Code-Signatur offen (kein Zertifikat); Aktualisierung: Konzept in ADR 0079

## Führung und Tutorial (ADR 0100)
- Führung: `renderer/tour` (`tourSteps.ts` Schritte und Lage der Karte, `TourHost.tsx` Ablauf). App-Einstellung `tourSeen`, Kanal `settings:set-tour-seen`, Menübefehl `showTour`; Contract `contracts/tour.ts`.
- Tutorial: Kapitel `docs/handbuch/de/tutorial-*.md` im Handbuchfenster, von `e2e/tutorial.e2e.ts` vollständig nachgespielt.
