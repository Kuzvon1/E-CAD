# ADR 0057 – AutomationML nach AR APC 1.4.0

Status: angenommen (M9 T9, 2026-12-22). Ergänzt ADR 0042 und 0056.

## Kontext
Der AutomationML e. V. hat die Nutzung der Application Recommendation „Automation Project Configuration“ (AR APC), Version 1.4.0, schriftlich erlaubt (ADR 0056, Nachtrag). Sie beschreibt den Austausch der SPS-Hardware zwischen Elektro-CAD und SPS-Programm. Grundlage hier: Hauptdokument, Bus-Ergänzungen und Bibliotheksdatei des Pakets vom Juli 2023, gelesen, nicht ins Repo übernommen. „Kap.“, „Tab.“ und „Bild“ meinen das Hauptdokument.

## CAEX-Fassung
Das Dokument nennt **keine** CAEX-Version ausdrücklich. Für 2.15 sprechen: Kap. 1.3 verweist auf IEC 62424:2008; die mitgelieferte Bibliothek trägt `SchemaVersion="2.15"` und „AMLEd1“ im Namen; die Schreibweise der Verbindungen in Kap. 5.2.8 (Element-ID, Doppelpunkt, Name der Schnittstelle) ist die der Fassung 2.15. Von 3.0 ist nirgends die Rede.
- **Schreiben: CAEX 2.15**, Kopf wie in der Bibliotheksdatei.
- **Lesen: 2.15 und 3.0**, weil sich der Aufwand auf Namensraum und Verbindungsschreibweise beschränkt.
- Das eigene Profil bleibt CAEX 3.0.

## Entscheidung
- **Zwei Profile, das eigene bleibt Vorgabe.** Es ist verlustfrei und geprüft. AR APC verliert Angaben (unten), und ob ein bestimmtes SPS-Programm unsere Datei annimmt, ist noch nicht erprobt. Im Dialog stehen drei Ziele: ECAD Studio (AutomationML), SPS-Programm (AutomationML nach AR APC), Tabelle (CSV).
- **Eigenes Dateimodell `PlcApcModel`** (Contract `plcApc.ts`). io kennt nur Datei ↔ Modell. core übersetzt vom und ins Projekt; dort entstehen auch die Hinweise auf Verluste. Vorschau und Importbefehl aus M7 bleiben unverändert.
- **Klassenpfade ohne Alias.** Kap. 5.2.8 schließt den Operator `@` aus. Die Bibliothek liegt der Ausgabe nicht bei; `ExternalReference` nennt nur ihren Dateinamen. Ein allgemeines AML-Werkzeug zeigt die Klassen deshalb als nicht aufgelöst an, bis der Anwender die Bibliothek vom Verein lädt.
- **Erkennung beim Import** am Inhalt (`ReadPlcAmlAny`). Andere fremde Bibliotheken lehnt der Leser weiter ab.
- **Bus-Ergänzungen:** Übernommen werden nur die Netzart (`Ethernet`, `Profibus`, `Mpi`, `Asi`) und `ProfinetDeviceName`. Sie sind nötig, weil die Netzart Pflicht ist (Tab. 4 und 10). IO-Link, Drive-CLiQ, Racks über Koppelbaugruppen, ProfiSafe und IP-Einstellungen kommen nicht: Unser Modell hat dafür keine Angaben.

## Abbildung
| Unser Modell | AR APC | Fundstelle | Bemerkung |
|---|---|---|---|
| Projektname | `AutomationProject`, Name | Tab. 2, Bild 14 | Pflicht |
| Station, Beschreibung | `Device`, Name; `Comment` | Tab. 5, Kap. 3.2.4.4 | mindestens ein Gerät (Bild 14) |
| Rack | `DeviceItem` im Gerät, `PositionNumber` = Racknummer | Kap. 3.2.4.5, Tab. 6, Anhang C | `TypeIdentifier` `System:Rack.Generic` (Beispielwert in Tab. 6) |
| Steckplatz | `PositionNumber` der Baugruppe im Rack | Tab. 6 | Pflicht bei steckbaren Baugruppen |
| Baugruppe | `DeviceItem`, Name = vollständiges Kennzeichen | Tab. 6 | dazu `PlantDesignation IEC`, `LocationIdentifier IEC`, `ProductDesignation IEC` |
| Beschreibung, Typtext | `Comment`, `TypeName` | Tab. 6 | |
| Artikel (Bestellnummer, Hersteller) | `TypeIdentifier` `OrderNumber:…`, `Manufacturer` | Tab. 6 | **Pflicht**; ohne Artikel `*` |
| Zentralbaugruppe | `DeviceItemType` `CPU` | Tab. 6 | wird abgeleitet, siehe unten |
| Kanal, Signalart | Schnittstelle `Channel`: `Type`, `IoType`, `Number`, `Length` | Tab. 20, Kap. 3.2.4.10 | `Number` ab 0, `Length` in **Bit** (1 = Bit, 8 = Byte, 16 = Wort) |
| Adresse | `Address` der Baugruppe: `StartAddress`, `BitOffset`, `Length`, `IoType` | Kap. 3.2.4.5, Tab. 6 | siehe „Adressen“ |
| Symbolname | Schnittstelle `Tag` in `TagTable` unter der CPU, verbunden mit dem Kanal | Kap. 3.2.4.8, Tab. 7 und 19 | `DataType` Pflicht: `BOOL`, analog `WORD` |
| Kommentar | `Comment` am `Tag` | Tab. 19 | nur mit Symbolname |
| Dezentrale Station | eigenes `Device`; `IoSystem` an der Schnittstelle des Masters, verbunden mit der des Slaves | Kap. 3.2.4.14, Tab. 11 und 12 | nur bei gemeinsamem Netz |
| Netzwerk | `Subnet`, Name, `Type` | Tab. 4 | Netzart Pflicht |
| Teilnehmer, Adresse | `CommunicationInterface` → `Node`: `Type`, `NetworkAddress`, verbunden mit dem `Subnet` | Tab. 10 und 11 | beide Pflicht; Schnittstelle als `BuiltIn` mit `Label` = Netzname |
| Stationsname im Netz | `ProfinetDeviceName` (`NodeEthernet`) | Ethernet-Ergänzung, Tab. 3 | nur wenn das Protokoll Profinet nennt |

### Adressen
- **Start in Byte.** Das Dokument sagt es nicht wörtlich. Es folgt aus `BitOffset`, das als Beginn der Bitadresse innerhalb eines Bytes beschrieben ist (Kap. 3.2.4.5).
- **Länge:** Für den Kanal ist Bit belegt (Kap. 3.2.4.10). Für den Adressbereich der Baugruppe heißt es nur, sie entspreche meist der Summe der Kanalbreiten und sei herstellerabhängig. Wir schreiben Bit; der Leser verlässt sich nicht darauf.
- **Mehrere Bereiche:** ein Eintrag je lückenloser Folge gleicher Richtung, in Kanalreihenfolge. Beispiel: acht Eingänge ab `E0.0` → Start 0, Länge 8; zwei Analogeingänge ab Byte 64 → Start 64, Länge 32.
- **Lesen:** Eine lesbare Adresse am Symbol gilt. Widerspricht ihr der Bereich (andere Stelle oder außerhalb aller Bereiche mit bekannter Länge), gibt es den Hinweis `addressMismatch`. Die Reihenfolge der Kanäle in der Datei bestimmt nie eine Adresse.
- **Ohne Symboladresse** wird aus dem Bereich gerechnet: Start + `Number` × Kanalbreite (Review M9 W1). Zur Zählweise sagt das Dokument nur „ab 0“ (Kap. 3.2.4.10, Tab. 20), nicht, ob je Richtung bzw. Art neu oder über die Baugruppe durchlaufend. Die Anmerkung zu Tab. 20 nennt `Number`, `Type` und `IoType` gemeinsam als Identität, was beides zulässt. Deshalb bleibt die Adresse leer beziehungsweise unverändert, mit Hinweis `addressUnreadable`, wenn
  - eine Richtung digitale und analoge Kanäle oder verschiedene Breiten mischt;
  - die Baugruppe mehrere Kanalarten hat, keine Nummer in zwei Arten vorkommt und die Nummern der Richtung nicht 0..n-1 sind (etwa Ausgänge 8 bis 15);
  - die Bereiche mit bekannter Länge zusammen kürzer sind als die Kanäle, oder die errechnete Stelle außerhalb liegt;
  - es mehrere Bereiche gibt und nicht alle Längen bekannt sind, die Summe nicht genau aufgeht, die Nummern Lücken haben oder ein Bereich einen Kanal zerschneidet.
  Zählt ein Hersteller die Länge in Byte, bleiben Kanäle ohne Symbol deshalb ohne Adresse.
- **Eingebaute Unterbaugruppen** zählen oft wieder ab 0. Trifft eine Nummer auf eine vergebene, rücken ihre Kanäle gleicher Art hinter die höchste; die Abstände untereinander bleiben.
- **Bereiche von Unterbaugruppen** (Review M9 W6). `Address` und `Length` sind optional (Tab. 6), und das Dateimodell kennt je Baugruppe nur eine Liste ohne Herkunft. Der Leser übernimmt die Bereiche einer Richtung deshalb nur, wenn die Zuordnung eindeutig bleibt:
  - ein Bereich an der Baugruppe selbst und keiner darunter: gilt für alle Kanäle. Musste dafür weitergezählt werden, nur wenn jede Unterbaugruppe ab 0 zählt, ihre `PositionNumber` die Reihenfolge festlegt, die genannte Länge genau zu den Kanälen passt (sonst fehlen Kanäle in der Datei und alle folgenden wären verschoben, Review M9 N16) und die Baugruppe nicht zusätzlich eigene Kanäle dieser Richtung hat;
  - alle Kanäle und Bereiche der Richtung in derselben Unterbaugruppe;
  - jede Einheit mit Kanälen hat genau ihre eigenen Bereiche: alle Längen bekannt, Summe gleich der Breite ihrer Kanäle, Nummern ein geschlossener Block. Die Bereiche stehen dann in der Folge der Nummern.
  In allen anderen Fällen steht für die Richtung ein Bereich der Länge 0 im Modell: core ordnet keine Adresse zu und meldet `addressUnreadable` je Kanal. Lesbare Adressen am Symbol gelten weiter. Unterbaugruppen werden in der Folge ihrer `PositionNumber` gelesen, wenn alle eine eigene nennen.
- **`LogicalAddress` ohne Richtung** (Tab. 19): `0.3`, `W64`. Die genaue Schreibweise legt das Dokument nicht fest. Der Leser versteht sie auch mit Richtung (`I0.3`, `E0.3`, `%IW64`), wie es Dateien nach AR APC 1.0 enthalten.

### Zentralbaugruppe
Unser Modell kennt sie nicht als eigene Art; Symbole dürfen aber nur unter ihr stehen (Kap. 3.2.4.8). Regel: in einer Station ohne Steuerung die erste Baugruppe ohne Kanäle nach Rack und Steckplatz; gibt es keine, die erste überhaupt. Ist die Wahl nicht eindeutig, sagt es der Exportdialog. In dezentralen Stationen gilt die erste Baugruppe ohne Kanäle als `HeadModule`.

### Identität
Die AR APC erkennt Objekte an der UUID (Anhang A). Unsere IDs entstehen aus dem Namenspfad; das `Tag` bekommt sie vom Kanal, damit ein geänderter Symbolname dieselbe ID behält. Beim Import zählen Kennzeichen, Platz und Kanalnummer, nicht die ID (Grundsatz aus ADR 0042). Tab. 20 nennt für Kanäle ebenfalls Baugruppe, Nummer, Art und Richtung.

## Was verloren geht
| Richtung | Angabe |
|---|---|
| Export, immer | Anschlussbezeichnungen, Nennsignal, Beschreibung des Netzes, freier Protokolltext, Seite und Pfad |
| Export, mit Hinweis | Baugruppen ohne Station, Kommentare ohne Symbolname, doppelte Symbolnamen, Netze unbekannter Art, Teilnehmer ohne Adresse, Stationsnamen außerhalb Profinet, Zuordnung zur Steuerung ohne gemeinsames Netz |
| Import | Typkennung und Hersteller, Firmware, eigene Attribute des Herstellers, Ports, strukturierte Symbole (`ComplexTag`), Symbole ohne Kanal, Geräteordner, Kanäle mit anderer Breite als 1 oder 16 Bit |

Der Import leert dabei nichts: Was die Datei nicht kennt, bleibt im Projekt, wie es ist.

## Nicht belegt
- Annahme der Datei durch ein bestimmtes SPS-Programm. Das prüft nur ein Versuch des Anwenders.
- Reihenfolge der Elemente in CAEX 2.15: aus der Bibliotheksdatei und allgemeinem Wissen, nicht gegen das Schema geprüft.
- Schreibweise der IEC-Kennzeichen (mit oder ohne `=`, `+`, `-`). Wir schreiben mit Vorzeichen und lesen beides.
- Eigene Annahmen, um Pflichtangaben zu füllen: `Label` = Netzname, Name der Symboltabelle, `WORD` für analoge Kanäle.
- Ein vollständiges Beispiel einer Instanzhierarchie mit Kanälen und Symbolen enthält das Dokument nicht; Bild 14 und Anhang C zeigen nur den Aufbau.

## Folgen
- Der im Dokument empfohlene Weg, mit dem SPS-Projekt zu beginnen (Kap. 2.3.1), wird möglich: Baugruppen ohne Kennzeichen bekommen beim Import eines.
- Bestellnummern aus der Datei werden nicht zu Artikeln, weil Maße, Preise und Hersteller-Schlüssel fehlen.
- Quellenangabe steht in `NOTICE`. Tests und Fixtures sind selbst geschrieben und enthalten keine Klassendefinitionen des Vereins.
