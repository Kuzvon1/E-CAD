# M2 T4b: Fachprüfung der Symbolbibliothek `ecad.iec60617`

Prüfgegenstand: alle 176 Symbole unter `packages/symbols/library/**` (Stand `main` 5584f9b).
Prüfer: standards-expert. Umsetzung der Befunde: T5d (symbol-librarian). Diese Datei ändert keine Symbole.

## Vorgehen und Grenzen

- Jedes Symbol wurde als gerendertes Golden-SVG (`packages/symbols/test/golden/*.svg`) angesehen und gegen die
  JSON-Daten (Anschlussnamen, Lage, Funktionsart) gelesen. Zusätzlich skriptgestützte Prüfung von
  Anschlussraster, doppelten Anschlussnamen, Nullängen-Linien und Sonderzeichen.
- Maßstab ist die allgemeine Gestalt der Schaltzeichen nach IEC 60617, die Anschlussnummern-Praxis nach
  EN 50005 / IEC 60445 und die Kennbuchstaben-Systematik nach IEC 81346-2. Normtexte lagen nicht vor und werden
  nicht wiedergegeben. Wo ich mir bei Detailformen der Norm nicht sicher bin, steht der Punkt als **Hinweis**
  mit der Bitte um Gegenprüfung durch den Anwender. Nichts hier ist als „normkonform“ belegt.
- Herstellerdaten und -symbole wurden nicht angesehen.

Stufen: **Fehler** = fachlich falsch. **Abweichung** = unüblich oder irreführend, sollte korrigiert werden.
**Hinweis** = Geschmack, Ergänzung oder nicht belegbar.

## Ergebnis in Kürze

| Stufe     | Anzahl Befunde | betroffene Symbolschlüssel |
| --------- | -------------- | -------------------------- |
| Fehler    | 1              | 9                          |
| Abweichung | 13            | siehe Liste                |
| Hinweis   | 28             | siehe Liste                |

Keine Zeichnung ist grundsätzlich falsch. Die Anschlussnummern der Schütz-, Hilfs- und Hauptkontakte,
Spulen, Motoren (inklusive Motor mit 6 Anschlüssen) und Sensoren entsprechen der Praxis. Die Mängel liegen bei
Metadaten (Kontaktart), Lesbarkeit (Textplatzhalter, sehr kleine Marken) und einzelnen unüblichen Formen.

## Fehler

### E1 Öffner-Varianten von Sensoren/Schaltern sind als Schließer klassifiziert

Betroffen: `prox.cap.2w.nc`, `prox.cap.3w.nc`, `prox.ind.2w.nc`, `prox.ind.3w.nc`, `photo.3w.nc`,
`pressure.switch.nc`, `temperature.switch.nc`, `level.switch.nc`, `flow.switch.nc`.

Die Zeichnung zeigt einen Öffner, aber `functionKind` (`proximitySensor`, `photoelectricSensor`,
`pressureSwitch`, `temperatureSwitch`, `levelSwitch`, `flowSwitch`) trägt in `functionDefinitions.ts` fest die
Kontaktart `NO`. Alle Auswertungen über die Kontaktart (Auto-Anschlussnamen 13/14 gegen 21/22, spätere Netzliste,
Kontaktspiegel) sind für diese neun Symbole falsch.

Vorschlag: Die Kontaktart gehört an das Symbol, nicht an die Funktion. Bevorzugt ein optionales Feld
`contactKind` an `SymbolDefinition` (Abstimmung mit core-engine, Vertragsänderung) oder je Öffner eigene
Funktionsarten (`proximitySensorNC`, …) analog zu `pushbuttonNC`. T5d allein kann das nicht beheben. Bis dahin
ist die Tabelle für diese Gruppen nicht verlässlich. Zugleich prüfen: `switch.general`, `switch.general.nc`,
`switch.key`, `switch.rotary`, `switch.main.*`, `switch.loadbreak.3p` haben gar keine Kontaktart (`selectorSwitch`,
`keySwitch`, `rotarySwitch`, `mainSwitch`), obwohl `switch.general(.nc)`, `switch.key`, `switch.rotary` 13/14 bzw.
21/22 führen (siehe H2).

## Abweichungen

| Nr  | Schlüssel                                                                              | Befund                                                                                                                                                                                                                                                                                                                               | Korrekturvorschlag                                                                                                                                                                                                                                                                                          |
| --- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | `capacitor.polarized`                                                                  | Anschlüsse heißen 1/2, die Polarität steht nur als „+“-Text in der Grafik. Beim Verdrahten und in der Netzliste ist die Polung nicht erkennbar. `battery.*` benutzt dagegen `+`/`-`.                                                                                                                                                  | Anschlüsse `+` (oben) und `-` (unten) benennen.                                                                                                                                                                                                                                                             |
| A2  | `contact.power.nc`                                                                     | Leistungsöffner nutzt `contactNC` (Buchstaben K/KF), der Leistungsschließer `powerContactNO` (Q/QA). Gleiche Funktion, verschiedene Kennbuchstaben.                                                                                                                                                                                  | Entweder Funktionsart `powerContactNC` mit Q/QA ergänzen (Abstimmung T4/core) oder den Leistungsöffner bewusst wie die Hilfskontakte führen und das dokumentieren.                                                                                                                                          |
| A3  | `junction.branch`                                                                      | Gefüllter Punkt mit Ring (Ø 4 mm) ist kein gebräuchliches Zeichen für einen Abzweig und hat keinen Anschluss. Daneben ist `junction.dot` mit Ø 2 mm recht groß.                                                                                                                                                                      | `junction.branch` entfernen oder als einfachen Punkt führen. `junction.dot` auf Radius 0,5 bis 0,6 mm verkleinern (Punkt gut sichtbar, aber nicht größer als der Anschlusskreis).                                                                                                                            |
| A4  | `push.lit.nc`, `push.lit.no`                                                           | Ein Symbol enthält Taster (Kennbuchstabe S) und Leuchte (H) mit Anschlüssen X1/X2. Ein Betriebsmittel hat aber ein Hauptsymbol und einen Kennbuchstaben. Die Leuchte ist nicht eigenständig platzierbar, die Netzliste ordnet X1/X2 dem Taster zu. Die fehlende Kopplung (gestrichelt) ist für sich genommen üblich.            | Variante bevorzugen: Leuchtdrucktaster als **ein Betriebsmittel mit zwei Teilsymbolen** (`push.no`/`push.nc` plus `lamp`, beide Rolle `main`/`secondary` desselben Betriebsmittels, Leuchte mit Kennbuchstabe des Betriebsmittels). Dann die zusammengesetzten Symbole entfernen oder als „Gruppe“ kennzeichnen. |
| A5  | `photo.rx`, `contact.co`, `contact.co.ondelay`, `contact.co.offdelay`                  | Der Textplatzhalter `description` überlappt mit Anschlussnummern (bei `photo.rx` Anschluss 4, bei den Wechslern 12/16/26).                                                                                                                                                                                                           | `description`-Slot für diese Symbole um etwa 4 mm nach links oder unter das Symbol verlegen.                                                                                                                                                                                                                |
| A6  | `plc.di`, `plc.di.4`, `plc.di.8`, `plc.do`, `plc.do.4`, `plc.do.8`, `plc.counter`      | Kanalzählung uneinheitlich: Blöcke zählen ab 0 (0…3, 0…7), die Einzelkanäle heißen 1. Der Auftrag der Bibliotheksautoren sah 1…8 vor.                                                                                                                                                                                                | Eine Zählweise für alle. Empfehlung: ab 1 (1…4, 1…8), da die Kanalnummer sich ohnehin per `connectionNames` auf die reale Adresse umstellen lässt. Einzelkanal bleibt 1.                                                                                                                                     |
| A7  | `switch.main.1p`, `switch.main.3p` (und `switch.loadbreak.3p`)                         | Hauptschalter und Lasttrennschalter unterscheiden sich nur durch die Trennstriche. In der Praxis ist der Hauptschalter ein Lasttrennschalter. Zeichen für Trennfunktion fehlt am Hauptschalter, das Zeichen für Lastschalten fehlt in beiden.                                                                                         | Trennmarke auch an den Hauptschalter. Zusätzlich bei beiden die Marke für Lastschaltvermögen prüfen (Gegenprüfung durch Anwender, siehe H5). Funktion `mainSwitch` bleibt (QB).                                                                                                                              |
| A8  | `contact.no.early`, `contact.nc.late`                                                  | Die Marken sind Kreise mit Radius 0,5 mm (Ø 1 mm bei 0,25 mm Linie) und kaum lesbar, kleiner als die Anschlusskreise. Außerdem fehlen die Gegenstücke (nacheilender Schließer, voreilender Öffner).                                                                                                                                  | Marken auf Radius ≥ 0,8 mm vergrößern, Gegenstücke ergänzen oder bewusst weglassen. Zuordnung gefüllt/leer siehe H6.                                                                                                                                                                                         |
| A9  | `breaker.1p`, `breaker.2p`, `breaker.3p`, `breaker.4p`, `motor.protector.3p`, `rcbo.*`, `rcd.*` | Auslösekreuz nur 2 mm groß und liegt auf dem Drehpunkt, sitzt dadurch optisch im Blattanfang. Bei `breaker.1p` gibt es eine Linie der Länge 0 (gestrichelte Kopplung von (-2,6) nach (-2,6)).                                                                                                                                      | Kreuz auf 3 bis 4 mm vergrößern und auf die Blattmitte setzen. Nulllange Linie entfernen (Strukturprüfung um „keine Linie mit Länge 0“ erweitern).                                                                                                                                                         |
| A10 | `generator.3ph`                                                                        | Anschlüsse `U`, `V`, `W`; Motoren und Frequenzumrichter-Ausgang der Bibliothek nutzen U1/V1/W1 bzw. U/V/W. Für Drehstrommaschinen sind U1/V1/W1 üblich (gilt für Generator wie Motor).                                                                                                                                                | Auf `U1`, `V1`, `W1` umbenennen.                                                                                                                                                                                                                                                                            |
| A11 | `switch.rotary`                                                                        | Betätigungsmarke ist ein gefüllter Punkt (Radius 1 mm), nicht von `junction.dot` zu unterscheiden und leicht als Verbindungsstelle zu lesen.                                                                                                                                                                                         | Hohlen Kreis (wie `switch.key`) oder eine eigene Drehmarke verwenden, nicht gefüllt.                                                                                                                                                                                                                       |
| A12 | `transformer.control`                                                                  | Anzapfleitung beginnt auf der Wicklungsachse (x = 8 mm) und läuft durch die Wicklung. Anschlussnamen 2U1/2U2/2U3 mit Anzapfung am mittleren Punkt benennen die Mittelanzapfung als „3“.                                                                                                                                              | Anzapfleitung am äußeren Wicklungsrand (x ≈ 10 mm) beginnen lassen. Mittelanzapfung als `2U2` und Ende als `2U3` führen oder die Benennung in der Beschreibung festlegen.                                                                                                                                    |
| A13 | `functionDefinitions.ts` (Tabelle, nicht Symbol)                                       | Zweibuchstabencode `BE` doppelt vergeben (`photoelectricSensor` und `currentTransformer`). Ein Stromwandler ist ein Wandler (T…), kein Sensor. `lightEmittingDiode` hat V (Buchstabe) aber PF (Zweibuchstaben).                                                                                                                      | An T4 (Regeln): `currentTransformer` auf T-Code (z. B. `TA`) umstellen, Mehrfachvergabe durch Test ausschließen, LED vereinheitlichen. Die Tabelle ist ohnehin als Vorschlag gekennzeichnet.                                                                                                                  |

## Hinweise

Kennbuchstaben (IEC 81346-2) und Anschlussnamen insgesamt:

- H1 Kennbuchstaben stimmen für die Hauptgruppen: K (Spulen, Relais, Schütze), Q (Leistungsschalter, Schutzschalter,
  Hauptschalter), F (Sicherung, Überlast, FI), S (Taster, Wahlschalter), M, G, T, X, H, P, R, C, L, A. Die
  Zweibuchstaben-Codes der Tabelle sind im Kopf der Datei zu Recht als nicht belegt markiert. Besonders prüfen:
  `KF` für Relais/Kontakte/SPS-Kanäle, `FD` für FI, `BG` für Endschalter (in der Praxis weiter oft S), `MB` für
  Pumpe/Lüfter (Pumpe selbst gilt nach 81346 meist als eigene Klasse), `TB`/`TC` für Gleichrichter/Umrichter.
- H2 Allgemeine Schalter ohne Kontaktart: `switch.general`, `switch.general.nc`, `switch.key`, `switch.rotary`,
  `switch.main.*`, `switch.loadbreak.3p` verwenden `selectorSwitch`, `keySwitch`, `rotarySwitch`, `mainSwitch` ohne
  Kontaktart. Die Anschlüsse 13/14 bzw. 21/22 sind in der Zeichnung korrekt, nur die Funktionsart sagt nichts dazu
  (siehe E1).
- H3 Zeitrelais: `contact.co.*delay`, `contact.*.ondelay`, `contact.*.offdelay` laufen alle als `contactNO/NC/CO` bzw.
  eigene Arten. Die Zeitfunktion steckt nur in der Bezeichnung und in der Marke. Für die Netzliste unkritisch.

Zeitmarken (besonderer Prüfpunkt):

- H4 `contact.no.ondelay`, `contact.nc.ondelay`, `contact.no.offdelay`, `contact.nc.offdelay`, `contact.co.ondelay`,
  `contact.co.offdelay`: Der Bogen sitzt mittig auf dem Schaltstück, die Öffnungsrichtung ist bei anzugs- und
  abfallverzögert gespiegelt und bei Schließer/Öffner gleichgerichtet. Das ist in sich stimmig. Die Richtung selbst
  (Öffnung des Bogens zur verzögerten Bewegung) konnte ich ohne Normvorlage nicht belegen, bitte vom Anwender
  gegen die Norm prüfen. Anschlusszahlen 15/16/18, 25/26/28 (Wechsler), 55/56 und 65/66 (Öffner), 57/58 und 67/68
  (Schließer) folgen der Praxis (Funktionsziffern 5/6 Öffner, 7/8 Schließer, 8 beim Wechsler-Schließerzweig).
- H5 `coil.timer.ondelay`, `coil.timer.offdelay`: Kennzeichnung nur durch einen Halbkreis im Rechteck (gespiegelt).
  Gegen die Norm prüfen lassen. Die Spulenanschlüsse A1/A2 sind richtig.
- H6 `contact.no.early` (gefüllter Punkt) und `contact.nc.late` (leerer Kreis): Zuordnung gefüllt/leer zu
  voreilend/nacheilend nicht belegt, bitte prüfen (siehe A8).

Spulen, Leistungskontakte, Betätigung:

- H7 `coil.general`, `coil.contactor`, `coil.relay` sind geometrisch identisch (Rechteck 8 × 8 mm, A1/A2). Das ist
  gewollt und üblich. Unterschiede entstehen nur über Funktionsart und Beschriftung. Sinnvoll: im Katalog auf diese
  Gleichheit hinweisen, damit niemand nach einem „anderen“ Schützzeichen sucht.
- H8 `contactor.main.2p/3p/4p`, `contact.power.no/nc`: Halbbogen am Drehpunkt, Anschlüsse 1/2, 3/4, 5/6, 7/8. In
  Ordnung. Die Bogenform ist klein, bei Ausdruck in A4 prüfen.
- H9 Betätigungsmarken: Taster haben einen Querstrich, `switch.general*` und `switch.selector.*` nur einen halben
  Querstrich, Pilz (`push.mushroom.*`, `push.estop`) einen Halbkreis, Fuß einen Winkel, Position einen Pfeil,
  Rastung ein kleines Dreieck. Gestalt plausibel. Der halbe Querstrich bei „allgemein“ ist unterscheidbar, bei
  geringer Zoomstufe aber leicht mit der vollen Marke zu verwechseln.
- H10 `push.estop`: Anschlüsse 11/12, alle anderen Öffner 21/22. Beides gängig, aber uneinheitlich. Empfehlung:
  einheitlich 21/22 oder bewusst 11/12 für Sicherheitskontakte.
- H11 `switch.selector.3pos`: Mittelstellung ohne „0“-Kennzeichen, die Ruhelage zeigt das Schaltstück auf Anschluss 2
  (links). Zahlen 1/2/3/4 statt Kontaktnummern 11/12/14. Hinweis, Zeichnung ist verständlich.
- H12 `push.double`: Wirkverbindung mit Gegenwirkung (Aus öffnet, Ein schließt) ist nicht gekennzeichnet. Üblich,
  nur zur Info.

Schutzgeräte:

- H13 `breaker.*`, `motor.protector.3p`: Textmarken `I>` und `ϑ I>` korrekt. Echte Leitungsschutzschalter haben
  thermische und magnetische Auslösung, das Zeichen zeigt nur `I>`. Ausreichend für Übersichtsschaltpläne.
- H14 `rcd.*`: Kreuz plus `IΔ` korrekt (Zeichen Δ ist U+0394). `rcbo.*`: Text `I>IΔ` steht gedrängt, besser
  `I> IΔ` oder zwei Zeilen. Summenstromwandler wird nicht gezeichnet (üblich).
- H15 `overload.3p`: Rechteck mit `ϑ`, deutlich von Sicherungen unterschieden. Der Meldekontakt 97/98 fehlt als
  Symbol (95/96 ist vorhanden). `contact.thermal.nc`: `ϑ` steht ohne Wirkverbindung neben dem Öffner, bei
  `temperature.switch.*` gibt es Kasten und gestrichelte Verbindung. Angleichen wäre besser.
- H16 `surge.*`: Rechteck mit Blitz, Anschlüsse 1/2 nach Praxis. Ableiter mit Erdanschluss (PE) fehlen.

Messen und Fühler:

- H17 Sensoren: Raute-Kopf bei `prox.*`, `photo.3w.*`, Rechteck mit `q`, `L`, `p`, `ϑ` bei Schwellwertschaltern,
  Rechteck/Raute mit Wirkverbindung zum Kontakt. Anschlüsse 3-Leiter 1 (Plus), 3 (Minus), 4 (Ausgang), 2-Leiter
  13/14 bzw. 21/22 entsprechen der Praxis. Der Kontakt zwischen 1 und 4 setzt einen schaltenden Plus-Ausgang (PNP)
  voraus, das sollte in der Beschreibung stehen. Die Buchstaben `L` (induktiv), `C` (kapazitiv), `O` (optisch)
  gehören nicht zur Norm und sind zudem mit Leiter L / Null leicht zu verwechseln. Schwellwertmarken (`<`/`>`)
  fehlen.
- H18 `photo.tx`/`photo.rx`: Sender 1/3, Empfänger 1/3/4, Pfeil aus dem Sender heraus bzw. in den Empfänger hinein.
  Passt zur Praxis. Der Sender hat keinen Ausgang, richtig.
- H19 `resistor.ntc`, `resistor.ptc`, `varistor`, `temperature.sensor`: Widerstand mit schrägem Strich und Fußlinie
  sowie Text (`NTC`, `PTC`, `U`, `ϑ`). Üblich ist die Temperatur-/Spannungsmarke (`−ϑ` bzw. `+ϑ`, `U`) am Strich
  statt der Buchstabenfolge. Kennbuchstabe R für NTC/PTC, als Fühler eher B. Beides sollte der Anwender prüfen.
- H20 `meter.*`: Messgeräte nach Größe (`A`, `V`, `W`, `Hz`, `ϑ`, `*`). In Ordnung. `counter.*`: Rechteck mit
  `kWh`, `h`, `CNT`, in Ordnung.

Maschinen, Wandler, Umformer:

- H21 `motor.3ph`: U1 V1 W1 oben. `motor.3ph.6`: oben U1 V1 W1, unten **W2 U2 V2** in dieser Reihenfolge, wie in
  der Praxis üblich, damit sich Dreieck- und Sternschaltung durch Querbrücken der benachbarten Klemmen bilden
  lassen. Richtig. `motor.1ph` U1/U2 (Hauptwicklung) richtig, die Hilfswicklung (Z1/Z2) fehlt. `motor.dc` A1/A2
  (Anker) richtig, Feldwicklung fehlt (E1/E2 bzw. F1/F2). `motor.*.pe`: PE sitzt direkt am Kreisrand, in Ordnung.
- H22 `transformer.1ph`: 1U1/1U2 und 2U1/2U2 richtig, Wicklungssinn-Punkte fehlen. `transformer.3ph`: Drei
  Doppelkreise mit **einem** Anschluss je Seite und Phase. Ohne Schaltgruppe bleibt Stern/Dreieck sowie Neutralleiter
  nicht darstellbar. Als Übersichtsdarstellung zulässig. Empfohlen: Textplatzhalter für die Schaltgruppe (z. B.
  `Dyn5`) und optionaler Anschluss `2N`. `transformer.current`: Primär P1/P2, Sekundär S1/S2, in Ordnung, in
  neueren Dokumenten tragen die Sekundäranschlüsse eine Wandlernummer (`1S1`, `1S2`). Polaritätsmarke fehlt.
- H23 `psu.1ph`, `psu.3ph`, `rectifier`, `converter.freq.*`: Rechteck mit Diagonale (`~`/`=`, `f1`/`f2`), Anschlüsse
  L/N bzw. L1/L2/L3 am Eingang, `+`/`-` bzw. U/V/W am Ausgang. Richtig. PE-Anschluss fehlt überall. `rectifier`
  zeigt eine Diode statt einer Brücke, als allgemeines Zeichen zulässig. `plc.supply`: `L+` und `M` richtig.
- H24 `fan.3ph`, `pump.3ph`: Motorzeichen plus Marke. In Ordnung. Kennbuchstabe M für Pumpe/Lüfter ist als
  Vorschlag zu lesen.
- H25 `heater.*`: Rechteck mit Zickzack. Die Darstellung ist mir als Heizelement nicht sicher belegbar, bitte
  gegen die Norm prüfen.

Steckverbinder, Klemmen, Erde:

- H26 `plug.3p`/`socket.3p`: Stecker als gefülltes Dreieck, Buchse als offener Bogen, Spitze weist in die Buchse, 1/2/3.
  Passt. Ein PE-Kontakt und ein vierpoliges Zeichen fehlen. `terminal*`: Kreis mit Anschlüssen 1/2, `terminal.pe`
  mit Erdmarke, `terminal.n` mit `N`. Anschluss 1/2 am Klemmenzeichen ist verwechselbar mit der Klemmennummer
  (Klemmenleiste `X1:1`). Empfehlung: Anschlussnamen leer oder in der Dokumentation klar trennen.
- H27 `earth.*`: Erde, Gehäuse (Masse), Schutzerde (Kreis um Erdzeichen), Funktionserde (Kreis auf Zuleitung) sind
  unterscheidbar. Die genaue Form von `earth.functional` bitte gegen IEC 60417 prüfen. Im Annotation-Overlay
  überdeckt der Name `PE` den Kreis, nur Darstellung.
- H28 `shield.cable`: gestrichelter Kreis, in Ordnung.

Zeichnungsregeln (README): Alle Anschlüsse liegen im 4-mm-Raster, keine doppelten Anschlussnamen innerhalb eines
Symbols, Zeichen für Ungleich ASCII (`>`, `*`) und Griechisch (`ϑ` U+03D1, `Δ` U+0394) sind korrekt kodiert. Nicht
regelkonform bei „Ursprung ist der obere Anschluss“ sind Blöcke, die nur unten Anschlüsse haben: `plc.ao.i`,
`plc.ao.u`, `plc.do`, `plc.do.4`, `plc.do.8`, `socket.pin`, `socket.3p` (Ursprung ohne Anschluss). Entweder README
ergänzen oder bewusst so lassen.

## Zusammenfassung der wichtigsten Punkte für T5d

1. E1: Kontaktart der neun Öffner-Sensorvarianten (nur mit Vertragsänderung/Tabellenänderung lösbar).
2. A1: `capacitor.polarized` Anschlüsse `+`/`-`.
3. A4: Leuchtdrucktaster als zwei Teilsymbole eines Betriebsmittels statt zusammengesetztes Symbol.
4. A5: Textplatzhalter-Überlappung bei `photo.rx` und den Wechslern.
5. A6: Kanalzählung der SPS-Symbole vereinheitlichen.
6. A7: Hauptschalter mit Trennmarke (Praxis: Lasttrennschalter).
7. A8: Voreil-/Nacheilmarken lesbar machen, Gegenstücke klären.
8. A9: Auslösekreuz der Schutzschalter vergrößern, Nulllängen-Linie in `breaker.1p` entfernen.
9. A10: `generator.3ph` Anschlüsse U1/V1/W1.
10. A3/A11/A12: `junction.branch`, `switch.rotary` (gefüllter Punkt), Anzapfung `transformer.control`.

## Testschaltungen (Fixtures)

Unter `packages/core/test/fixtures/circuits/` liegen drei Betriebsmittel-Fixtures mit Symbolschlüsseln, Rollen und
erwarteten Netzen als Grundlage für die M3-Netzliste und spätere E2E-/Golden-Tests:

- `motor-starter.devices.json`: Direktstart mit Hauptschalter, Sicherung, Schütz, Überlastrelais, Steuerstromkreis
  (Aus/Ein-Taster, Selbsthaltung, Meldeleuchte).
- `reversing-starter.devices.json`: Wendeschützschaltung mit gegenseitiger Verriegelung (Phasentausch L1/L3).
- `star-delta.devices.json`: Stern-Dreieck-Anlauf mit Motor mit 6 Anschlüssen, Zeitrelais.
- `circuits.test.ts`: prüft, dass jede Fixture gegen `validateChangeSet` mit `builtinLibrary` gültig ist, dass die
  Kennbuchstaben zur Funktionstabelle passen und dass jedes Netz nur vorhandene Anschlüsse nennt.

## Erledigt/zurückgestellt (T5d)

Umsetzung durch symbol-librarian. Bibliothek danach 175 Symbole (`junction.branch`, `push.lit.no`, `push.lit.nc`
entfallen; `push.key.no`, `push.key.nc` kamen hinzu, damit die Mindestzahl der Pushbutton-Kategorie bleibt).
Geänderte Symbole haben `revision` 2.

| Punkt | Status | Umsetzung / Begründung |
| ----- | ------ | ---------------------- |
| E1 | erledigt | Optionales Feld `contactKind` an `SymbolDefinition`, `resolveContactKind` in core, Validierung, Test; neun Öffner-Symbole setzen `NC`. Zusätzlich (H2) Kontaktart für `switch.general(.nc)`, `switch.key`, `switch.rotary`, `switch.selector.2pos`. `switch.main.*`/`loadbreak` bleiben ohne Kontaktart (Anschlüsse 1/2). |
| A1 | erledigt | `capacitor.polarized`: Anschlüsse `+` oben, `-` unten. |
| A2 | zurückgestellt | Braucht neue Funktionsart (`FunctionKind`, Contract in `device.ts`) und Abstimmung T4/core; außerhalb der erlaubten Contract-Änderung. |
| A3 | erledigt | `junction.branch` entfernt, `junction.dot` Radius 0,5 mm. |
| A4 | erledigt | `push.lit.*` entfernt; Leuchtdrucktaster = Taster + `lamp.*` als zweites Symbol desselben Betriebsmittels (Modell erlaubt das ohne Contract-Änderung). |
| A5 | erledigt | Textplatzhalter von `photo.rx`, `contact.co`, `contact.co.ondelay`, `contact.co.offdelay` 4 mm nach links. |
| A6 | erledigt | SPS-Kanäle zählen ab 1 (`plc.di.4/8`, `plc.do.4/8`). Anschlussnamen ändern sich von 0…n-1 auf 1…n. |
| A7 | erledigt (teilweise) | Trennmarke auch am Hauptschalter (`switch.main.1p/3p`). Lastschaltzeichen weiter offen (Anwender-Gegenprüfung, H5). |
| A8 | erledigt (teilweise) | Marken von `contact.no.early`/`contact.nc.late` Radius 1 mm. Gegenstücke bewusst weggelassen, solange die Zuordnung gefüllt/leer (H6) nicht belegt ist. |
| A9 | erledigt | Auslösekreuz 3 mm auf der Blattmitte; nulllange Linie bei `breaker.1p` entfernt; neuer Test „keine Linie der Länge 0“. |
| A10 | erledigt | `generator.3ph`: `U1`, `V1`, `W1`. |
| A11 | erledigt | `switch.rotary`: hohler Knopf mit Zeiger statt gefülltem Punkt. |
| A12 | erledigt | `transformer.control`: Anzapfleitung beginnt am Wicklungsrand; Anschlüsse jetzt 2U1 (oben), 2U2 (Mittelanzapfung), 2U3 (unten, Wicklungsende). Änderung: bisher war 2U2 das untere Ende. |
| A13 | erledigt | `currentTransformer` auf `TD`, LED auf `VB`; Test: `BE`, `TD`, `VB` je einmal, übrige geteilte Codes als Schnappschuss festgehalten (Varianten derselben Funktion teilen Codes bewusst). |
| H2 | erledigt | siehe E1. |
| H14 | erledigt | `rcbo.*`: Text `I> IΔ`. |
| Übrige H | zurückgestellt | Normabgleich durch den Anwender bzw. keine klare, risikolose Korrektur (H1, H3–H13, H15–H28). |
