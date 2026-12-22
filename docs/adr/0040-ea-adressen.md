# ADR 0040 – E/A-Adressen: neutral gespeichert, Schreibweise einstellbar

Status: angenommen (M7-Planung, 2026-12-22; Byteadresse vom Anwender zu bestätigen)

## Kontext
Gebraucht werden IEC-Schreibweise (`%IX0.0`) und die im deutschen Sprachraum übliche (`E0.0`, `EW64`). Ein Projekt soll umschaltbar bleiben.

## Entscheidung
- Gespeichert wird `{ byte, bit }`, nie der Text. Bereich und Breite folgen aus der Signalart: digital 1 Bit, analog 16 Bit.
- Projekteinstellung `plc.addressStyle`: `german` (`E0.0`/`A0.0`/`EW64`/`AW64`, Standard), `international` (`I`/`Q`), `iec` (`%IX`/`%QX`/`%IW`/`%QW`). Die Namen sind neutral, ohne Hersteller.
- Die Eingabe versteht alle drei Schreibweisen.
- **Wortadressen zählen Bytes**: `%IW64` belegt Byte 64 und 65. IEC 61131-3 überlässt die Zählweise dem System; manche zählen Worte (`%IW32` für dieselben Bytes). Eine vierte Schreibweise dafür ist additiv möglich, weil nur die Anzeige betroffen ist.
- Adressen stehen je Kanal. `assignAddresses` vergibt sie fortlaufend ab einem Startbyte.
- Adressraum = Steuerung einschließlich ihrer dezentralen Stationen, getrennt nach Ein- und Ausgang. Überlappung (auch Bit im Wort) ist erlaubt, aber ein Befund (`plc.duplicateAddress`, error): Beim Umbau entstehen kurzzeitig Doppelbelegungen, ein harter Zwang würde das Arbeiten behindern.

## Folgen
- Doppelwort- und 8-Bit-Kanäle sind in M7 nicht abbildbar; eine neue Signalart kann sie später ergänzen.
- Umstellen der Schreibweise ändert keine Kanaldaten.
