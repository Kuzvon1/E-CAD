# M11 T6a: Fachprüfung der neuen Symbole

Prüfgegenstand (Stand Branch `m11-t6`, `main` inklusive T2, T3, T5): 31 Symbole Übersichtsplan (`sl.*`),
20 Gebäudeautomation, 56 Fluidtechnik, 20 Verfahrenstechnik, dazu die Kennbuchstaben der 23 neuen
Funktionsarten. Prüfer: standards-expert. Umsetzung: symbol-librarian. Diese Datei ändert keine Symbole.

## Vorgehen und Grenzen

- Alle Symbole auf den gerenderten Tafeln aus T2 und T5 angesehen; bei Zweifeln JSON, Generator und die
  Funktionsarten gegengelesen. Nicht in der App angesehen, keine gedrehten oder gespiegelten Lagen.
- Die Normen (IEC 60617, ISO 1219-1, ISO 10628-2, IEC 62424, IEC 81346-2) lagen nicht vor. Grundlage sind die
  unten genannten öffentlichen Seiten (abgerufen 2026-12-23), meist Sekundärquellen. Wo „Kenntnis, unbelegt“
  steht, gibt es keinen Beleg. Nichts hier belegt Normkonformität.
- Stufen: **falsch** = fachlich falsch. **uneinheitlich** = widerspricht anderen Symbolen oder Konventionen des
  Programms. **Hinweis** = Ergänzung, Geschmack oder nicht belegbar.

## Quellen

- [C1] https://commons.wikimedia.org/wiki/File:Symbol_closing-switch.svg (Schließer)
- [C2] https://commons.wikimedia.org/wiki/File:Symbol_Circuit-breaker.svg
- [C3] https://commons.wikimedia.org/wiki/File:Symbol_Load_disconnecting_switch.svg
- [C4] https://commons.wikimedia.org/wiki/File:Symbol_Contactor_(with_automatic_release).svg
- [V] https://www.zickwolff.de/wissen/symbole-rohrleitung/ (R&I-Armaturen)
- [P] IHK Region Stuttgart, PAL, „DIN EN IEC 81346-2:2020-10“, Stand Juni 2024:
  https://www.ihk.de/blueprint/servlet/resource/blob/5090560/af6d215e5541c178ce0faaf628c6f919/din-en-iec-81346-2-2020-10-referenzkennzeichnung-data.pdf
- [W] https://de.wikipedia.org/wiki/EN_IEC_81346 (Tabelle zur Ausgabe 2019)

## Lage der Zusatzzeichen an Schaltgeräten

[C2], [C3] und [C4] setzen Leistungsschalterkreuz, Trennquerstrich, Lasttrennzeichen (Querstrich plus Kreis) und
Schützhalbkreis an das **Ende des feststehenden Schaltstücks**. In dieser Bibliothek sitzt der Drehpunkt des
Schaltmessers oben bei (0,400), das feststehende Schaltstück ist also das untere Leitungsende **(0,800)**.

| Zeichen      | einpolig neu (`sl.*`)               | mehrpolig vorhanden                  | Soll               |
| ------------ | ----------------------------------- | ------------------------------------ | ------------------ |
| Kreuz        | `breaker.power`: Drehpunkt (0,400)  | –                                    | Mitte (0,800)      |
| Kreuz        | `breaker` u. a.: Messermitte        | `breaker.*`, `rcd.*`, `rcbo.*`, `motor.protector.3p`: Messermitte | Mitte (0,800) |
| Querstrich   | freies Messerende (-400,800)        | `switch.main.*`, `switch.loadbreak.3p`: ebenso | bei (0,800) |
| Kreis        | `switch.loadbreak`: (0,700)         | fehlt                                | (0,700), bleibt    |
| Halbkreis    | `contactor`: Drehpunkt              | `contact.power.*`, `contactor.main.*`: Drehpunkt | unten am festen Leitungsende, Mitte (0,950), linke Hälfte |

## Befunde: falsch

| Nr | Schlüssel | Ist | Soll | Quelle |
| -- | --------- | --- | ---- | ------ |
| F1 | `sl.breaker.power`, `sl.breaker`, `sl.motor.protector`, `sl.rcd`, `sl.rcbo` | Kreuz am Drehpunkt bzw. auf der Messermitte | Kreuz zentriert auf (0,800); Auslösetexte bleiben | [C2] |
| F2 | `sl.contactor` | Halbkreis am Drehpunkt | Halbkreis am feststehenden Schaltstück (Tabelle oben) | [C4] |
| F3 | `sl.switch.disconnector`, `sl.switch.loadbreak` | Querstrich am freien Ende des Schaltmessers | waagerechter Strich bei (0,800) von -150 bis 150; Kreis beim Lasttrennschalter unverändert darüber | [C3] |
| F4 | `ecad.process` `valve.ball` | ausgefüllter Kreis; das ist das Zeichen des Absperrventils | offener Kreis (Hahn/Kugelhahn) | [V] |
| F5 | `ecad.building` `supply` (einpolig) | „BUS“ oben, „~“ unten: Netz und Bus vertauscht gegenüber `ml.supply` und `sl.psu` (Eingang oben) | „~“ oben links, „BUS“ unten rechts | Vergleich im Programm; Eingang oben ist Kenntnis, unbelegt |

## Befunde: uneinheitlich

| Nr | Schlüssel | Ist | Soll | Quelle |
| -- | --------- | --- | ---- | ------ |
| U1 | `pump.fixed`, `pump.variable` | Druckanschluss `A`, Sauganschluss `S` | Druckanschluss `P` wie an den Ventilen; `A` ist dort ein Arbeitsanschluss | Kenntnis, unbelegt |
| U2 | `service.unit` | Druckminderer ohne Steuerleitung und ohne Verstellpfeil, anders als `pressure.reducing` | beides wie beim Einzelsymbol (vereinfacht darstellen ist zulässig, dann im Beschreibungstext nennen) | Kenntnis, unbelegt |
| U3 | `logic.quick.exhaust` | Funktionsart `fluidCheckValve`, Kennzeichen RM | `fluidDirectionalValve`, Kennzeichen QM | [P] |
| U4 | `switch.pressure` | Funktionsart `fluidGauge`, Kennzeichen PG (Anzeige) für einen Schalter | Kennzeichen BP. Braucht eine andere Funktionsart oder eine Ausnahme im Modell; die elektrische `pressureSwitch` trägt eine Kontaktart und passt nicht ohne Weiteres. Entscheidung Orchestrator/core-engine | [P], [W] |

U4 kann der symbol-librarian nicht allein beheben.

## Hinweise

- H1 **Bestand, nicht M11:** Alle vorhandenen Kontakte zeichnen den Schließer als „/“ mit Drehpunkt oben. [C1]
  und die Stromlaufpläne in [P] zeigen „\“ mit Drehpunkt unten, feststehendes Schaltstück oben. Die
  Bibliothek ist damit waagerecht gespiegelt. Die einpoligen Symbole folgen dem Bestand, das ist in sich richtig.
  Entscheidung für den Anwender; nicht in diesem Zug ändern.
- H2 **Bestand:** Die mehrpoligen Geräte haben dieselben Lagefehler wie F1 bis F3 (Tabelle oben);
  `switch.loadbreak.3p` hat keinen Kreis. T2 verlangt die 178 vorhandenen Symbole bytegleich. Empfehlung: zusammen
  mit F1 bis F3 in einem Zug korrigieren (Golden und Revision bewusst ändern), sonst weichen ein- und allpolige
  Darstellung desselben Geräts voneinander ab. Entscheidung Orchestrator/Anwender.
- H3 `sl.rcd`: Das Kreuz bedeutet Leistungsschalterfunktion; ein reiner FI-Schalter hat keinen Überstromschutz und
  wird oft als Lasttrennschalter mit Auslösung gezeichnet. Anwender prüfen (Kenntnis, unbelegt).
- H4 `sl.meter` zeigt „\*“ wörtlich. Der Stern ist als Platzhalter gemeint; besser ein Textfeld wie bei den
  Messstellen. `sl.meter.energy`: üblich ist ein zusätzlicher Querstrich oben im Kasten (Kenntnis, unbelegt).
- H5 `sl.surge`: Zickzack ohne Pfeilspitze; passt zum allpoligen Symbol (Kenntnis, unbelegt).
- H6 `sl.plc.station` zeigt „PLC“, die deutsche Oberfläche sagt „SPS“.
- H7 `pressure.reducing`: direktgesteuerte Druckminderer haben meist einen Entlastungs- oder Leckanschluss; eine
  zweite Variante wäre nützlich (Kenntnis, unbelegt). `pressure.sequence` hat ihn (`L`).
- H8 `logic.dual`, `logic.shuttle`: Eingänge `1`/`3`; [P] beschriftet beide Eingänge des Zweidruckventils mit
  `1`. Wegen eindeutiger Anschlussnamen so lassen.
- H9 `valve.32.nc.roller`: Rolle als Kreis an einem Strich; verbreitet ist der Kreis in einer Gabel oder an einem
  Kasten (Kenntnis, unbelegt).
- H10 Es fehlen ein pneumatisches 4/2-Ventil und die Steueranschlüsse 10/12 an den 3/2-Ventilen.
- H11 `motor.pneumatic` nutzt `1`/`3`, `motor.hydraulic` `A`/`B`. Vertretbar (Zahlen Pneumatik, Buchstaben
  Hydraulik), nicht belegt.
- H12 Verfahren: `pump.displacement` zeigt die Zahnradpumpe, heißt aber allgemein Verdrängerpumpe.
  `valve.butterfly` und `valve.check`: [V] kennt für beide eine Form im Rechteck bzw. zwischen Dreiecken;
  unsere Form hat nur die zwei Seitenstriche. `valve.safety`: [V] zeigt zusätzlich Punkt und Doppelstrich.
  Gestalt aller drei unbelegt, Anwender prüfen.
- H13 Ohne Beleg und ohne Befund: Quellen, Tank, Entlüftung, Zylinder, Speicher, Aufbereitung, Messstellen
  (Ring ohne, mit einer, mit doppelter Linie), Gerätesymbole der Gebäudeautomation, `sl.supply`,
  `sl.distribution`, Sammelschiene, Leiterzahl, Umformer, Wandler.

Ohne Befund geprüft: alle 21 Wegeventile. Durchgänge und Sperren je Stellung sind in sich stimmig, Ruhestellung am
rechten (2 Stellungen) bzw. mittleren Feld (3 Stellungen), Feder rechts bzw. beidseitig, Betätigung links wirkt
auf das linke Feld, Steuersignal 14 verbindet 1 mit 4, 12 verbindet 1 mit 2. Anschlussnamen 1 bis 5 bzw. P, T,
A, B. Die 5/2-Ventile entsprechen den Zeichnungen in [P]; die übrige Zuordnung ist Kenntnis. Druckventile:
Pfeil bei Begrenzung und Folgeventil versetzt (gesperrt), beim Minderer fluchtend (offen), Steuerleitung vom
richtigen Anschluss. Rückschlagventile: Durchfluss 1 nach 2.

## Kennbuchstaben der 23 neuen Funktionsarten

„belegt“: [P] (Auszug der Ausgabe 2020-10) oder [W] (Ausgabe 2019) nennt den Code für dieses Bauteil.
„Vorschlag“: kein Beleg. Ein Code gilt je Funktionsart; Symbole können ihn nicht überschreiben.

| Funktionsart | Ist | Bewertung | Soll | Quelle |
| ------------ | --- | --------- | ---- | ------ |
| `fluidCylinder` | MM | belegt | bleibt | [P], [W] |
| `fluidMotor` | MM | belegt | bleibt | [P], [W] |
| `fluidPump` | GP | belegt | bleibt | [W] |
| `fluidCompressor` | GQ | belegt | bleibt | [P], [W] |
| `fluidDirectionalValve` | QM | belegt | bleibt | [P] |
| `fluidPressureValve` | QN | Vorschlag (QN ist als stetig stellendes Ventil genannt, Druckventile nicht ausdrücklich) | bleibt als Vorschlag | [W] |
| `fluidFlowValve` | RN | belegt (Drosselrückschlag, Stromregelventil) | bleibt | [P], [W] |
| `fluidCheckValve` | RM | belegt für Rückschlagventil; Wechsel- und Zweidruckventil sind KH, Schnellentlüftung QM | RM bleibt; siehe U3, KH offen | [P], [W] |
| `fluidShutoffValve` | QM | belegt | bleibt | [P], [W] |
| `fluidAccumulator` | CM | belegt für geschlossene ortsfeste Speicher, Druckspeicher nicht ausdrücklich | bleibt | [W] |
| `fluidConditioner` | HQ | belegt nur für Filter/Abscheider. Kühler EQ, Öler GP (GPD), Schalldämpfer Klasse R, Wartungseinheit laut [P] Klasse G | HQ bleibt als Sammelcode, für die übrigen als Vorschlag kennzeichnen | [P], [W] |
| `fluidGauge` | PG | belegt für Manometer und Durchflussanzeige; Druckschalter BP | siehe U4 | [P], [W] |
| `fluidPort` | GS | kein Betriebsmittel; GS steht nicht in der Tabelle 2019 | ohne Wirkung, als unbelegt kennzeichnen | [W] |
| `processVessel` | CM | belegt für Tanks; Kolonne und Trichter Vorschlag; Filter wäre HQ | bleibt | [W] |
| `processHeatExchanger` | EP | Vorschlag (EP ist als Heizen genannt, EQ als Kühlen) | bleibt als Vorschlag | [W] |
| `processMachine` | GP | belegt nur für Pumpen; Verdichter GQ, Rührer unbelegt | bleibt als Vorschlag für Verdichter/Rührer | [W] |
| `processValve` | QM | belegt für Absperrarmaturen; Stellventil QN, Rückschlagklappe RM | bleibt, Abweichung dokumentieren | [P], [W] |
| `processInstrument` | BX | **falsch**: BX ist Bild- und Schallerkennung | nur Klasse B verwenden (Unterklasse hängt von der Messgröße ab) | [W] |
| `buildingBusSupply` | GB | **falsch**: GB ist Batterie/Brennstoffzelle | TB als Vorschlag (Kenntnis, unbelegt). Gleicher Code am vorhandenen `powerSupply`, gemeinsam entscheiden | [W] |
| `buildingBusCoupler` | KF | belegt (Netzwerkbrücke/-weiche) | bleibt | [W] |
| `buildingBusGateway` | KF | belegt (Netzwerkbrücke) | bleibt | [W] |
| `buildingBusSensor` | BX | **falsch** für Temperatur, Helligkeit, Binäreingang; Taster wären S (SJ) | nur Klasse B | [P], [W] |
| `buildingBusActuator` | KF | Vorschlag (KF leitet Signale weiter; Lastschalten wäre Q) | bleibt als Vorschlag | [P] |

„Nur Klasse B“ heißt: Der zweistellige Code soll keine falsche Unterklasse behaupten. Wie die Tabelle in
`functionDefinitions.ts` das abbildet, wird in T6 Schritt b gelöst.

Außerhalb von M11 aufgefallen, nur zur Kenntnis: [P] führt den Hauptschalter unter QA (im Programm QB) und
nennt für das Drosselrückschlagventil RN (ADR 0067 zitiert die ältere Fassung mit RZ).

## Stand nach T6 Schritt b

- Kennbuchstaben geändert: `processInstrument` und `buildingBusSensor` BU statt BX (Vorschlag; [W]:
  Erkennung mehrerer Größen. Ein Code nur mit Klassenbuchstabe ist nicht möglich, die Tabelle verlangt zwei
  Buchstaben; die oben genannte Empfehlung „nur Klasse B“ ist damit überholt), `buildingBusSupply` TB
  ([W]: TB wandelt zwischen Wechsel- und Gleichstrom, Beispiel Stromversorgung).
- **Offen:** Das vorhandene `powerSupply` (und `plcPowerSupply`) trägt weiter GB, das [W] als Batterie führt. In M11
  bewusst nicht geändert, weil es den Bestand beträfe. Ebenso `frequencyConverter` TC ([W] nennt TA für
  Umrichter).
- U4: `switch.pressure` kann die vorhandene Funktionsart `pressureSwitch` bekommen (Kennbuchstabe BP). Das Symbol
  hat nur einen Anschluss und damit keinen Kontaktpol; Netze entstehen auf Fluidseiten nicht.
- H1 und H2 (Drehpunkt und Zusatzzeichen im Bestand) liegen beim Anwender.
- Regeln (ADR 0066): Alle Regeln außerhalb `RulesOnEveryPage` sehen nur elektrische Seiten und Darstellungen.
  Die Artikelregeln (`article.*`) gehören dazu: Auch ein Gerät nur im Fluid- oder Übersichtsplan braucht einen
  Artikel.
  Eigene Regeln sehen wie nach T1 nur bei der Objektart Leitung ausschließlich elektrische
  Seiten.

## Behoben

Umgesetzt durch den symbol-librarian nach der Entscheidung des Anwenders vom 2026-12-23 („ja jetzt korrigieren“).
Damit entfällt für die betroffenen Symbole die Vorgabe „Bestandssymbole bytegleich“.

| Nr | Stand |
| -- | ----- |
| H1 | behoben: Drehpunkt unten, feststehendes Schaltstück oben, Schließer als „\\“. Öffner siehe unten. |
| H1, Ausnahme | **offen:** Wechsler (`contact.co*`), `push.co`, `switch.selector.2pos`/`3pos`, `plc.relay.co` sind unverändert. Der gemeinsame Anschluss liegt oben, ein Drehpunkt unten ginge nur mit verschobenen Anschlüssen. |
| H2 | behoben: Kreuz, Halbkreis und Trennstrich am feststehenden Schaltstück, `switch.loadbreak.3p` mit Kreis. |
| F1, F2, F3 | behoben, bezogen auf die neue Lage (feststehendes Schaltstück bei y 400). Kreuz und Halbkreis sind 2 mm groß, damit sie die Anschlussnamen nicht berühren. |
| F4, F5 | behoben. |
| U1, U2, U3 | behoben (U2: Steuerleitung und Verstellpfeil ergänzt). |
| U4 | behoben: `switch.pressure` trägt `pressureSwitch` (BP). |
| H6 | unverändert: Der Bestand hat in keinem Symbol „SPS“, die Zeichnungen nutzen englische Kurzzeichen (DI, AI, PWR). |

Geänderte Symbole tragen eine um 1 erhöhte Revision. Projekte behalten ihre Kopien, bis „Symbole aus Bibliothek
aktualisieren“ ausgeführt wird. Die übrigen Hinweise (H3 bis H5, H7 bis H13) sind nicht bearbeitet.

### Öffner (Nachtrag)

Alle 22 Öffner (einschließlich Zeit-, Taster-, Not-Halt-, Sensor-, Thermo- und Schütz-Öffner sowie der Öffner in
`push.double`): Drehpunkt unten, Messer nach rechts oben, am festen Schaltstück oben ein kurzer Querstrich nach
rechts, den das Messer kreuzt. Die Wirkverbindung reicht von links bis an das Messer. Voreil-/Nacheilmarke sitzt
an der Messerspitze, Zeitmarken auf einer kurzen Wirkverbindung links vom Messer, der Schütz-Halbkreis zeigt nach
rechts.

Quellen (abgerufen 2026-12-24, gemeinfreie Zeichnungen, Sekundärquelle, kein Normtext; nur zur Prüfung der Lage
gelesen, nicht nachgezeichnet):

- https://commons.wikimedia.org/wiki/File:Symbol_opener-switch.svg (Drehpunkt unten, Messer nach rechts oben,
  Querstrich nach rechts)
- https://commons.wikimedia.org/wiki/File:Symbol_Opener_(contactor).svg (dazu Halbkreis nach rechts)

Die Lage der Zeitmarken und der Voreil-/Nacheilmarken am Öffner ist damit nicht belegt. Die Verzögerungsrichtung
folgt der bisherigen Zuordnung beim Schließer.
