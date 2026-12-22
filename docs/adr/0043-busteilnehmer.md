# ADR 0043 – Netzwerke und Busteilnehmer

Status: angenommen (M7-Planung, 2026-12-22)

## Kontext
FEATURES P2: Busteilnehmer und Topologie-Übersicht. Eine gezeichnete Topologie aus Ports, Leitungen und Segmenten wäre ein eigener Meilenstein.

## Entscheidung
- `busNetwork`: Name, Protokoll (freier Text), Beschreibung. `busNode`: Betriebsmittel in einem Netzwerk mit Adresse und Stationsname.
- Jedes Betriebsmittel kann teilnehmen (Steuerung, Kopfstation, Umrichter, Bediengerät), auch in mehreren Netzwerken, je Netzwerk einmal.
- Protokollnamen sind oft Marken. Das Programm liefert deshalb keine Auswahlliste mit; der Anwender trägt den Namen ein.
- Topologie-Übersicht = Bericht „Busteilnehmer“ und Reiter im Fenster „SPS und Bus“: je Netzwerk die Teilnehmer nach Adresse. Keine Aussage über Leitungswege und Reihenfolge.
- Prüfung: gleiche Adresse im selben Netzwerk (`plc.duplicateNodeAddress`). Adressen sind Text, ihr Format wird nicht geprüft.

## Folgen
- Ports, Segmente und eine gezeichnete Topologie lassen sich später additiv ergänzen (frühestens M11, Übersichtsplan).
