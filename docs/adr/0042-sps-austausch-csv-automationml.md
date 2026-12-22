# ADR 0042 – Austausch der SPS-Belegung: CSV und AutomationML

Status: angenommen (M7-Planung, 2026-12-22; Umfang AutomationML vom Anwender zu bestätigen)

## Kontext
Abnahme M7: Der Export lässt sich wieder importieren. AutomationML (IEC 62714) nutzt das offene XML-Format CAEX (IEC 62424). M9 sieht den vollen AML-Austausch vor. Herstellerformate sind ausgeschlossen.

## Entscheidung
- **Neutrales Modell** `PlcExchangeModel` ohne IDs. core baut und prüft es und erzeugt den Importbefehl, io kennt nur Modell ↔ Bytes.
- **Abgleich über Namen:** Station, vollständiges Kennzeichen der Baugruppe, Kanalname. Zwei Arten: nur aktualisieren oder auch anlegen. Gelöscht wird nie; was in der Datei fehlt, zeigt die Vorschau. Übernahme erst nach Vorschau, ein Undo-Schritt.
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
- **Nicht in M7:** Einlesen fremder AML-Dateien und die Abbildung auf eine Austauschempfehlung des AutomationML e. V. für die Projektkonfiguration von Steuerungen. Der Leser lehnt fremde Dateien verständlich ab. M9 prüft die Spezifikation und ergänzt ein zweites Profil auf demselben `PlcExchangeModel`.

## Offen
Kopfelemente von CAEX 3.0 (Namensraum, `SuperiorStandardVersion`, Pflichtattribute von `SourceDocumentInformation`) und Pfade der Basisbibliothek konnten in der Planung nur teilweise öffentlich belegt werden. T3 prüft sie vor dem Schreiben an öffentlichen Quellen des AutomationML e. V. und trägt die Fundstelle hier nach. Lässt sich das nicht klären, meldet T3 es dem Orchestrator, statt zu raten. Schema- und Bibliotheksdateien werden nicht ins Repo kopiert.

## Folgen
- Der Rückimport in ECAD Studio ist verlustfrei. Dass ein Engineering-Werkzeug die AML-Datei fachlich versteht, ist in M7 ausdrücklich nicht zugesagt; dafür ist die CSV da.
