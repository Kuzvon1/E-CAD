# ADR 0067 – Symbole für Übersichtsplan, Fluidtechnik, Verfahrenstechnik, Gebäudeautomation

Status: angenommen (M11-Planung, 2026-12-23)

## Kontext
Nötig sind rund 110 neue Symbole und Funktionsarten. Normen und Markenrechte setzen Grenzen: keine Normtexte, keine Herstellerdateien, keine Markennamen im Produkt (CLAUDE.md).

## Entscheidung
- **Drei neue Bibliotheken** `ecad.fluid`, `ecad.process`, `ecad.building`; einpolige Symbole kommen in die vorhandene `ecad.iec60617` (Kategorie `singleLine`, Version 1.1.0). Vorhandene Symbole bleiben unverändert. Lizenz CC0 1.0 wie bisher, Anschlussraster 4 mm.
- **Einpolige Symbole tragen die Hauptfunktion** des Betriebsmittels (Schütz im Übersichtsplan = `contactorCoil`), damit Kennbuchstabe und Rolle stimmen.
- **Eigene Zeichnungen** nach der Gestalt von ISO 1219-1, ISO 10628 und den verbreiteten Grundformen für Messstellen (Kreis mit Buchstaben). Wegeventile aus Quadraten mit 8 mm Kante und Anschlüssen im Abstand von 4 mm; das passt zum Raster. Dass die Norm Quadrate mit vier Modulen und Anschlüsse mit zwei Modulen Abstand vorsieht, ließ sich in öffentlichen Quellen nicht belegen.
- **Gebäudeautomation:** im Produkt nur „Gebäudeautomation“ und „Gebäudebus“, nie der Name oder das Logo eines Bussystems, auch nicht in Suchbegriffen. Die Vereinigung hinter dem verbreitetsten System vergibt Name und Logo über Lizenzverträge an Mitglieder (support.knx.org, abgerufen 2026-12-23). Gezeichnet werden Gerätefunktionen: Spannungsversorgung, Koppler, Gateway, Taster, Bewegungsmelder, Schalt-, Dimm-, Jalousieaktor. Vom Verband veröffentlichte Symbole werden nicht nachgezeichnet. Der Busteilnehmer aus M7 (Protokoll als Freitext) bleibt der Ort für Adressen.
- **Kennbuchstaben** als Vorschlag. Durch eine öffentliche Schrift der IHK Region Stuttgart (PAL, November 2015) belegt: Wegeventil QM, handbetätigtes Ventil SJ, Zylinder und Fluidmotor MM, Drossel RN, Drosselrückschlagventil RZ, Rückschlagventil R, Manometer P. Alles Übrige ist unbelegt und wird im Code so gekennzeichnet.
- Das Bezeichnungsschema aus ISO 1219-2 (Medium, Schaltkreis, Bauteilnummer) wird nicht umgesetzt; `productCode` beginnt mit einem Buchstaben.

## Folgen
- Neue Werte in `FunctionKinds`, `RepresentationKinds` und `PageKinds` sind für ältere Programmstände unlesbar (ADR 0070).
- Der Anwender sollte die Fluidsymbole fachlich durchsehen; er ist Elektrotechniker, eine zweite Meinung aus der Fluidtechnik wäre besser.
