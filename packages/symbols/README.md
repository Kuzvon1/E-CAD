# @ecad/symbols

Symbolbibliothek `ecad.iec60617` (selbst gezeichnet, JSON-Format, SVG wird daraus erzeugt) mit Katalog,
SVG-Ausgabe und Strukturprüfung. Format: `packages/core/src/contracts/symbol.ts`, Entscheidung: ADR 0014.

Lizenz: Code Apache-2.0; die Symboldaten unter `library/` (`library/LICENSE`) und `libraries/`
(`libraries/LICENSE`) stehen unter CC0 1.0.

## Mitgelieferte Bibliotheken (M11, ADR 0067)

`builtinLibraries` (`src/libraries.ts`): `ecad.iec60617` (`library/`) sowie `ecad.fluid`, `ecad.process` und
`ecad.building` (`libraries/<name>/`). `ecad.fluid` und `ecad.process` (M11 T5): siehe unten.

`ecad.building` (M11 T2): 15 Geräte einpolig (`single-line`) und 5 allpolig für den Stromlaufplan (`multi-line`,
Schlüssel `ml.*`), Funktionsarten `buildingBus*` (Tabelle in `test/building.test.ts`). Der Busanschluss `+`/`-` liegt
rechts, die Gerätetexte links. Schalt-, Dimm- und Jalousieaktor tragen eigene `potentialPaths` vom Eingang zum
Ausgang (Schaltweg wie bei einem Kontakt, ADR 0019); Kontakte im Sinn der Querverweise sind sie nicht.
Golden-Dateien: `test/golden/building/`, Übersicht `catalog.svg` darin.

## Fluidtechnik und Verfahrenstechnik (M11 T5)

`ecad.fluid` (56 Symbole, `representation: fluid`) aus `scripts/fluid.mjs` und `scripts/fluid-valves.mjs`,
`ecad.process` (20, `representation: process`) aus `scripts/process.mjs`. Golden-Dateien:
`test/golden/fluid/` und `test/golden/process/`, Übersicht je `catalog.svg`.

- Wegeventile: Felder 8 mm hoch, 8 mm breit, bei 5 Anschlüssen 12 mm (sonst lägen die äußeren Anschlüsse im
  4-mm-Abstand auf den Feldkanten; Abweichung von ADR 0067). Die Leitungen enden am Ruhefeld (rechts bei zwei,
  Mitte bei drei Stellungen). 2/2, 3/2, 5/2, 5/3 tragen Zahlen (1 bis 5, Steueranschlüsse 14 und 12), 4/2 und
  4/3 Buchstaben (P, T, A, B). `test/fluidValves.test.ts` liest Durchgänge, Sperren und Betätigungen aus der
  Zeichnung.
- Magnetventile tragen `fluidDirectionalValve`; die Spule ist `solenoidValveCoil` im Stromlaufplan.
- Messstellen: Die Buchstaben (PI, TIC) stehen im Platzhalter `technicalData`
  (`device.property.technicalData`), nicht im Kennzeichen.

### Quellen und Belegstand

Alle Zeichnungen sind eigene. Die Normen (ISO 1219-1, ISO 10628-2, IEC 62424) sind kostenpflichtig und lagen nicht
vor; Herstellerunterlagen wurden nicht als Vorlage benutzt. „belegt“ heißt: eine der genannten öffentlichen Seiten
(abgerufen 2026-12-23) stützt die Aussage. Die **Gestalt** der Zeichen ließ sich dort nirgends nachlesen und ist in
allen Gruppen unbelegt (allgemeine Kenntnis, fachlich zu prüfen).

| Gruppe | belegt | unbelegt | Quelle |
|---|---|---|---|
| Quellen, Tank, Entlüftung | – | Gestalt, offene/gefüllte Dreiecke | – |
| Pumpen, Verdichter, Motoren | Bauteile als Schaltzeichen geführt | Gestalt, Anschlussnamen | [W1] |
| Zylinder, Schwenkantrieb | einfach-/doppeltwirkend, Federrückhub, Dämpfung als Varianten | Gestalt | [W1], [W3] |
| Wegeventile | Anschlusszahlen 1, 2/4, 3/5, 12/14 und Buchstaben P, A, B, T; Bezeichnung n/m; Betätigungsarten Muskelkraft, Rolle, Feder, Magnet, Druck | Gestalt, Zuordnung der Durchgänge je Stellung, Ruhestellung am rechten bzw. mittleren Feld, Bezeichnung der Mittelstellungen | [W1], [W2], [W3] |
| Druckventile | Druckbegrenzung, Druckregel- und Folgeventil als Schaltzeichen | Gestalt, Anschlussnamen | [W1] |
| Strom- und Sperrventile | Funktion von Wechsel-, Zweidruck-, Schnellentlüftungs- und Rückschlagventil | Gestalt, Anschlussnamen | [W1], [W3] |
| Speicher, Aufbereitung | Filter, Abscheider, Öler, Kühler, Schalldämpfer, Wartungseinheit (Filter, Abscheider, Druckminderer, Manometer, Öler) als Schaltzeichen | Gestalt | [W1] |
| Messen | Manometer, Volumenstrommessung als Schaltzeichen | Gestalt, Druckschalter | [W1] |
| Behälter, Wärmetauscher, Maschinen, Armaturen | Gruppen der Norm und Bauformen (Kreiselpumpe, Behälter) | Gestalt | [W4] |
| Messstellen | Kreis ohne Linie = vor Ort, eine Linie = Hauptwarte, Doppellinie = örtliche Schalttafel (US-Praxis, Sekundärquelle) | Übertragung auf die europäische Darstellung, Gestalt im Übrigen | [W5] |
| Fließrichtungspfeil | – | Gestalt | – |

- [W1] https://de.wikipedia.org/wiki/Liste_der_Schaltzeichen_(Fluidtechnik)
- [W2] https://de.wikipedia.org/wiki/Wegeventil
- [W3] https://en.wikipedia.org/wiki/Pneumatic_circuit
- [W4] https://de.wikipedia.org/wiki/R%26I-Flie%C3%9Fschema
- [W5] https://chenected.aiche.org/2010/09/pid-part-3-symbology-primer

## Schaltglieder (M11, Entscheidung des Anwenders)

- Drehpunkt des beweglichen Schaltstücks unten (y 800), feststehendes Schaltstück oben (y 400), Schließer als
  „\\“. Beim Öffner liegt das Messer rechts („/“): Das
  feste Schaltstück endet in einem kurzen Querstrich nach rechts, den das Messer kreuzt. Der Schütz-Halbkreis
  zeigt beim Öffner nach rechts, Zeitmarken sitzen auf einer kurzen Wirkverbindung links vom Messer.
- Kreuz (Leistungsschalter), Halbkreis (Schütz), Trennstrich und Lasttrennkreis sitzen am feststehenden
  Schaltstück; Zeit- und Voreilmarken am Messer.
- Wechsler, Wahlschalter und `plc.relay.co` sind unverändert: Ihr gemeinsamer Anschluss liegt oben, der
  Drehpunkt deshalb auch. Anschlüsse wurden nicht verschoben.
- Sicherungstrenner: Die Sicherung sitzt über der Trennstelle, der Drehpunkt bei y 1200.
- `test/contactDrawing.test.ts` hält Anschlüsse, Durchgänge, Brücken, Kontaktart und Textplatzhalter gegen den
  Stand davor (`test/fixtures/before-contact-redraw.json`).

## Textlagen (M11)

- Der Querverweis steht bei allen Schaltgliedern 2 mm neben der Grafik.
- Neue Symbole (Übersichtsplan, Gebäudeautomation, Fluid, Verfahren): `scripts/text-placement.mjs` legt
  Kennzeichen, Beschreibung und Anschlussnamen so, dass sie weder auf der geraden Verlängerung eines Anschlusses
  noch auf der Zeichnung liegen (üblich links, bei Symbolen in waagerechten Leitungen mittig darüber oder
  darunter). `test/textPlacement.test.ts` prüft das in Grundlage, ohne Drehung.
- Bestandssymbole sind nicht angepasst: Bei einigen berühren Anschlussnamen die Zeichnung (Spulen, Sicherungen,
  Klemmen), bei `photo.rx` liegt das Kennzeichen auf der linken Leitung.

## Aufbau

- `library/manifest.json`: Bibliotheks-ID, Version, Lizenz, Anschlussraster (400 = 4 mm), alle Kategorien.
- `library/<kategorie>/<schlüssel>.symbol.json`: ein Symbol je Datei, Objektschlüssel sortiert, 2 Leerzeichen.
- `library/<kategorie>/index.ts`: bindet die JSON-Dateien der Kategorie ein (auch leere für spätere Pakete).
- `src/library.ts` (`builtinLibrary`), `src/catalog.ts` (`createSymbolCatalog`), `src/svg.ts`
  (`symbolToSvg`, `catalogToSvg`), `src/check.ts` (`checkSymbolLibrary`).
- `scripts/generate-library.mjs`: erzeugt die Symbole der Kategorien general, contacts, switches,
  pushbuttons, coils, protection samt `index.ts` (`node packages/symbols/scripts/generate-library.mjs`). Die Kategorie `single-line` kommt
  aus `scripts/single-line.mjs`, die Gebäudeautomation aus `scripts/building.mjs`. Die Kategorie `plc` überschreibt
  das Skript nicht: Ihre Kanaltexte (M7) kennt es nicht.
- `test/golden/<schlüssel>.svg`, `test/golden/catalog.svg` (Übersicht zur Sichtprüfung). Neu erzeugen mit
  `ECAD_UPDATE_GOLDEN=1 pnpm exec vitest run packages/symbols`, danach die Diffs ansehen.

## Zeichenregeln

- Alle Symbole sind eigene Zeichnungen nach der allgemeinen Gestalt der Schaltzeichen. Nichts wird aus
  fremden Bibliotheken, Katalogen oder Herstellerdaten übernommen oder nachgezeichnet.
- Koordinaten in 1/100 mm, y nach unten. Allpolige Darstellung senkrecht, Strom von oben nach unten.
- Ursprung ist der obere Anschluss (bei Blöcken der obere linke Anschluss).
- Anschlüsse liegen im 4-mm-Raster. Grafik liegt im 0,5-mm-Raster (Texte ausgenommen).
- Linienbreite Standard (`null`). Wirkverbindungen und mechanische Kopplungen sind gestrichelt.
- Mehrpolige Symbole haben 8 mm Polabstand; die Pole bekommen fortlaufende Anschlussnamen 1, 2, 3, ...
- Textplatzhalter `designation` links neben dem Symbol (rechtsbündig, mittig), `description` darunter.
  Symbole ohne Betriebsmittel (Erde, Schirm, Grafik) haben keine Platzhalter.
- Standard-Anschlussnamen wie in der Praxis üblich: Spule A1/A2, Schließer 13/14, Öffner 21/22,
  Wechsler 11/12/14, Hauptkontakte 1/2, 3/4, 5/6.

## Hinweise zur Fachprüfung (T4b/T5d)

- Optionales Feld `contactKind` je Symbol überschreibt die Kontaktart der Funktionstabelle (ADR 0014, Nachtrag);
  Auswertung über `resolveContactKind` aus `@ecad/core`.
- Leuchtdrucktaster sind kein eigenes Symbol: ein Betriebsmittel (`push.no` bzw. `push.nc`) mit der Leuchte
  `lamp.*` als zweiter, sekundärer Darstellung. Das Datenmodell erlaubt mehrere Symbole je Betriebsmittel.
- `switch.main.*` und `switch.loadbreak.3p` sind gezeichnet gleich (Trennmarke); sie unterscheiden sich über die
  Funktionsart (`mainSwitch`/`loadBreakSwitch`). Ein Lastschaltzeichen fehlt bewusst, bis der Anwender die Form prüft.
- Kanalnummern der SPS-Blöcke zählen ab 1 (`plc.di.4`: 1…4).
- Textplatzhalter einzelner Symbole (Wechsler, `photo.rx`) sind nach links verschoben, damit sie Anschlussnummern nicht überdecken.
- Elektrische Bedeutung der Anschlüsse (ADR 0019, M3 T6): Brücken und Potenzialdurchgänge kommen aus dem Standard in
  core `rules/connectivityRules.ts`. Ausdrücklich gesetzt (`bridgedConnections`/`potentialPaths`, Tabelle
  `connectivity` im Generator) nur bei `transformer.current` (Primärleiter = Brücke) und den 2-Leiter-Näherungsschaltern
  `prox.*.2w.*` (Durchgang wie ein Kontakt). `test/connectivity.test.ts` prüft das Ergebnis für jedes Symbol.

## Querverweise (M4 T4, ADR 0026/0027)

- Platzhalter `crossReference` (Quelle `crossReference`, 2 mm, linksbündig, mittig) rechts neben der Grafik an allen
  Symbolen mit Kontaktart, an Spulen, Leuchten (Leuchtdrucktaster) und `switch.selector.3pos`. Er legt nur die Lage
  des berechneten Querverweises fest; core und `symbolToSvg` zeichnen ihn nicht (Golden-Dateien unverändert). Der
  Kontaktspiegel unter Spulen braucht keinen Platzhalter (Lage nach ADR 0027, Offset `textPlacements.contactMirror`).
- `contactKind` neu gesetzt (Tabelle `contactKinds` im Generator): Hauptbahnen von Leitungsschutz-, Fehlerstrom-,
  Motorschutz-, Haupt-, Lasttrenn- und Sicherungstrennschaltern sowie Überlastrelais als Schließer (Hauptstrom),
  SPS-Relaisausgänge `plc.relay` (Schließer) und `plc.relay.co` (Wechsler).
- `test/contactPoles.test.ts` prüft die erwarteten Pole (Art, Haupt/Hilfs, Anschlussbezeichnungen) je Symbol gegen
  `resolveContactPoles` aus core.

## Klemmen und Steckverbinder (M5 T7, ADR 0028)

- Platzhalter `entryName` (Quelle `strip.entryName`, 2,5 mm, linksbündig, mittig) rechts neben der Grafik an allen
  Symbolen mit Klemmen- oder Pinfunktion (core `TerminalFunctionKinds`, `ConnectorPinFunctionKinds`), auf Höhe der
  Klemmstelle (Kreis, Stift bzw. Buchse). Er zeigt die zugeordnete Klemme bzw. die Pins (core `resolveStripEntryText`)
  und wird in der SVG-Ausgabe wie die Gerätetexte als Schlüsselname gezeichnet (Golden-Dateien bewusst geändert).
  Jeder Platzhalter erhöht die Revision um 1.
- Neu: `terminal.triple` (Dreistockklemme, 3 Ebenen), `plug.4p` und `socket.4p` (Pins 1–4, 8 mm Polabstand).
- `test/stripSlots.test.ts` prüft die Slots (`resolveStripSlots`) für jedes Symbol der Bibliothek gegen eine Tabelle:
  Sicherungsklemme (Durchgang, keine Brücke) = eine Ebene, Doppel-/Dreistock = 2/3 Ebenen, Stecker/Buchsen = je Pin
  ein Slot; alle anderen Symbole haben keine Slots.

## SPS-Kanalsymbole (M7 T4, ADR 0039)

- Die 14 Kanalsymbole (alle `plc.*` außer `plc.supply`) zeigen je Kanal-Slot die Adresse (`plc.address.<n>`), die
  Einkanalsymbole zusätzlich Symbolname (`plc.tagName.1`) und Kommentar (`plc.comment.1`).
- Lage auf der anschlussfreien Seite (Eingänge unten, Ausgänge oben, Relaisausgänge unter dem Kasten rechts neben dem (rechten) unteren Anschluss); bei mehreren Kanälen
  steht die Adresse senkrecht unter bzw. über dem jeweiligen Anschluss. Ohne Zuordnung bleiben die Texte leer.
- Symbolname und Kommentar werden am Symbol umbrochen und mit „…“ gekürzt (core `symbols/plcTextWrap.ts`); die
  Anschlussnamen der Relaisausgänge stehen über `nameLabel` neben der Leitung, außerhalb des Kastens.

## Übersichtsplan (M11 T2)

- Kategorie `single-line` (Version 1.1.0), Schlüssel `sl.*`, `representation: singleLine`, ohne Anschlussnamen und
  ohne Kontaktart. Jedes Symbol trägt die Hauptfunktion des Betriebsmittels (`test/singleLine.test.ts`).
- Sammelschiene, Stromwandler und Leiterzahl 2 bis 5 und n sitzen als Brücke in der Linie.
- SPS-Station und Verteiler tragen `blackBox` (keine SPS-Kanäle, Kennbuchstabe A).
- Übersicht: `test/golden/catalog-single-line.svg`; `catalog.svg` zeigt weiter die übrigen Symbole.

## Funktionen am Artikel (M14 T3, ADR 0085)

- Neu: `contact.thermal.no` (Thermo-Schließer 97/98, Funktionsart `thermalContactNO`), Bibliothek 1.3.0. Das ϑ steht wie
  beim Thermo-Öffner auf der Seite des Schaltmessers, beim Schließer also links. Übrige Symbole unverändert.
- `resolveFunctionSymbols` (`src/functionSymbols.ts`): Schaltzeichen je Funktion eines Artikels. Bevorzugtes, wenn es
  passt, sonst nach Funktionsart und Polzahl, sonst je Pol ein einpoliges, sonst `null`. Fachliche Festlegungen und
  Unsicheres: `docs/reviews/M14-funktionen.md`.
