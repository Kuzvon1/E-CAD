# ADR 0042 – Austausch der SPS-Belegung: CSV und AutomationML

Status: angenommen (M7-Planung, 2026-12-22; Umfang AutomationML vom Anwender zu bestätigen)

## Kontext
Abnahme M7: Der Export lässt sich wieder importieren. AutomationML (IEC 62714) nutzt das offene XML-Format CAEX (IEC 62424). M9 sieht den vollen AML-Austausch vor. Herstellerformate sind ausgeschlossen.

## Entscheidung
- **Neutrales Modell** `PlcExchangeModel` ohne IDs. core baut und prüft es und erzeugt den Importbefehl, io kennt nur Modell ↔ Bytes.
- **Abgleich über Namen:** Station, vollständiges Kennzeichen der Baugruppe, Kanalname. Zwei Arten: nur aktualisieren oder auch anlegen. Gelöscht wird nie; was in der Datei fehlt, zeigt die Vorschau. Übernahme erst nach Vorschau, ein Undo-Schritt.
- **Grenze (Review M7, N10):** Die Kanalreihenfolge wird nicht abgeglichen. Vorhandene Kanäle behalten ihre Reihenfolge, neue werden in Dateireihenfolge angehängt; eine abweichende Reihenfolge in der Datei meldet die Vorschau nicht.
- **Fehlerhafte Dateien** werden ganz abgelehnt, mit Zeilennummern.
- **CSV:** eine Zeile je Kanal, feste Spalten (`PlcCsvColumns`), Köpfe deutsch oder englisch, beide lesbar. Adresse in Projektschreibweise. Die Spalten Betriebsmittel und Seite/Pfad sind nur Information. Beschreibungen, Typtext, leere Stationen und Netzwerke sind nicht enthalten.
- **Formelschutz:** Der Schreiber setzt wie bei Berichten `'` vor `=`, `+`, `-`, `@`; der Leser entfernt es. Damit das umkehrbar ist, dürfen SPS-Texte nicht mit `'` beginnen.
- **AutomationML in M7:** CAEX-Schemaversion 3.0, voller Modellumfang, eigene dokumentierte Rollenbibliothek `EcadStudioPlcRoleClassLib` (Station, Module, Channel, Network, NetworkNode) in jeder Datei. Rollen leiten sich von der AutomationML-Basisrollenbibliothek ab.

| CAEX | Inhalt |
|---|---|
| `InstanceHierarchy` `PlcConfiguration` | Wurzel |
| `InternalElement`, Rolle `Station` | Station; Attribute `Description`, `Controller` |
| darin Rolle `Module` | Baugruppe; `FunctionCodes`, `LocationCodes`, `ProductCode`, `Description`, `TypeLabel`, `Rack`, `Slot` |
| darin Rolle `Channel` | Kanal; `SignalType`, `Byte`, `Bit`, `TagName`, `Comment`, `Signal`, `Terminals` |
| Rolle `Network`, darin `NetworkNode` | Netzwerk, Teilnehmer |

  Codelisten und Anschlüsse werden als nummerierte Unterattribute geschrieben, nicht als getrennter Text. Reihenfolge der Kanäle = Reihenfolge der Elemente. `ID` ist eine aus dem Namenspfad gebildete UUID; der Schreibzeitpunkt kommt vom Aufrufer.
- **Nicht in M7:** Einlesen fremder AML-Dateien und die Abbildung auf eine Austauschempfehlung des AutomationML e. V. für die Projektkonfiguration von Steuerungen. Der Leser lehnt fremde Dateien verständlich ab. *(Ergebnis der Prüfung in M9: ADR 0056, zweites Profil: ADR 0057.)* M9 prüft die Spezifikation und ergänzt ein zweites Profil auf demselben `PlcExchangeModel`.

## Nachtrag M7 T3: CAEX-3.0-Kopf und Basisbibliothek
Geprüft am 2026-12-22 an öffentlichen Quellen. Nichts davon wurde ins Repo kopiert.

**Belegt**

| Angabe | Fundstelle |
|---|---|
| Namensraum `http://www.dke.de/CAEX`, Elemente qualifiziert | [1] |
| `CAEXFile`: `SchemaVersion` Pflicht und fest `3.0`, `FileName` Pflicht | [1] |
| Reihenfolge `SuperiorStandardVersion` (optional), `SourceDocumentInformation` (mindestens eins), `ExternalReference`, `InstanceHierarchy`, `InterfaceClassLib`, `RoleClassLib`, … | [1] |
| `SourceDocumentInformation`: Pflichtattribute `OriginName`, `OriginID`, `OriginVersion`, `LastWritingDateTime` (`xs:dateTime`) | [1] |
| `ExternalReference`: Pflichtattribute `Path`, `Alias` | [1] |
| `InternalElement`: `Attribute`, …, `InternalElement`, …, `RoleRequirements` in dieser Folge; `RefBaseRoleClassPath` Pflicht; `Version` steht in `RoleClassLib` vor `RoleClass` | [1] |
| Verweis in eine fremde Datei: `<Alias>@<Klassenpfad>` | [2] |
| Vererbung `AutomationMLBaseRole` → `Structure` → `ResourceStructure`, `Resource` direkt unter der Basisrolle | [3] |

**Nur schwach belegt** (kein amtlicher Wortlaut; bei M9 prüfen)

- `SuperiorStandardVersion` = `AutomationML 2.10`: Modellierungsregel aus einem Fachbuch zu AutomationML, nur als
  Suchauszug gesehen. Das Beispiel des Vereins in [4] schreibt `AutomationML 2.1`. Das Element ist laut [1] optional.
- Dateiname `AutomationMLBaseRoleClassLib.aml` der Basisbibliothek: nur aus einer Datei Dritter (CAEX 2.15) [5].
- Die Pfadzeichenkette `AutomationMLBaseRoleClassLib/AutomationMLBaseRole/Structure/ResourceStructure` steht so in
  einer Datei Dritter [6]; die Zeichenketten für `…/Structure` und `…/Resource` sind aus der Vererbung [3] gebildet.

**Unbelegt / nicht geprüft**

- Versionsnummer und Bezugsadresse der amtlichen Basisbibliothek. Die Datei liegt der Ausgabe nicht bei; der
  Verweis bleibt bei einem fremden Werkzeug offen, wenn es sie nicht selbst mitbringt.
- Die Ausgabe wurde nicht maschinell gegen das Schema [1] oder mit einem AML-Werkzeug geprüft.

Quellen:
[1] CAEX-3.0-Schema im Repository des AutomationML e. V.:
<https://github.com/AutomationML/automationml-python/blob/main/schemas/caex/CAEX_ClassModel_V.3.0.xsd>
[2] OPC 10000-83, 7.5.4: <https://reference.opcfoundation.org/specs/OPC-10000-83/7.5.4>
[3] OPC 30040, 7.3: <https://reference.opcfoundation.org/specs/OPC-30040/7.3>
[4] <https://github.com/AutomationML/automationml-python/blob/main/examples/validation-suite/xml/small-valid-motor.aml>
[5] <https://github.com/amlModeling/iafCaseStudy/blob/master/IAF_AMLModel_journal.aml>
[6] <https://github.com/0xCAF3BAB3/sam-model/blob/master/SAMmodel_v2.aml>

**Festlegungen dazu**

- `ExternalReference Path="AutomationMLBaseRoleClassLib.aml" Alias="AMLBase"`; die eigenen Rollen verweisen mit
  `AMLBase@AutomationMLBaseRoleClassLib/…`: Station → `ResourceStructure`, Module → `Resource`, Network →
  `Structure`, Channel und NetworkNode → `AutomationMLBaseRole`.
- `OriginName` `ECAD Studio`, `OriginID` `ecad-studio`, `OriginVersion` = Programmversion.
- Element-IDs sind UUIDs Version 5 aus dem Namenspfad. Die Listen heißen `FunctionCodes`, `LocationCodes`,
  `Terminals` mit Unterattributen `1`, `2`, …. Ohne Adresse fehlen `Byte` und `Bit`.
- Eine AML-Datei enthält immer die Netzwerke; der Leser liefert deshalb `networks` auch dann, wenn keine da sind.
- Die CSV schreibt Kennzeichen mit wiederholtem Vorzeichen; der Leser versteht auch die Punktschreibweise. Alle
  Spalten außer Betriebsmittel und Seite/Pfad sind Pflicht, damit eine gelöschte Spalte nie Werte leert.

## Folgen
- Der Rückimport in ECAD Studio ist verlustfrei. Dass ein Engineering-Werkzeug die AML-Datei fachlich versteht, ist in M7 ausdrücklich nicht zugesagt; dafür ist die CSV da.
- Ein leerer Funktionstext in der Datei überschreibt den vorhandenen Text einer Baugruppe nicht und wird nicht gemeldet; bei Stationen wird die Beschreibung geleert und in der Vorschau gezeigt (Review M7 N21).
