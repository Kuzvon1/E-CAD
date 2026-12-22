# Golden-Tabellen „Förderband mit SPS“ (M7, von Hand)

Handgeschriebene Erwartung für SPS-Belegungsliste, Adressübersicht, Busteilnehmer und das Austauschmodell.
Geschrieben vom plc-io-Agent (Aufgabe T2) NUR aus `docs/plans/M7.md` („Beispielprojekt“, „T2 im Detail“), den
Plänen M5/M6 für die übernommenen Betriebsmittel, ADR 0039–0044 und den Contracts – ohne
`buildGoldenPlcDocument()` und ohne Belegungs- oder Berichtscode. `foerderband.golden.test.ts` prüft nur Form,
Zählungen und Querbezüge der Dateien selbst. Gegen die Berechnung prüfen core (T4) und reports (T6).

| Datei | Inhalt |
|---|---|
| `foerderband.plc-assignment.expected.json` | Belegungsliste als `CsvTable`, 22 Zeilen |
| `foerderband.plc-addresses.expected.json` | Adressübersicht als `CsvTable`, 4 Zeilen |
| `foerderband.bus-nodes.expected.json` | Busteilnehmer als `CsvTable`, 2 Zeilen |
| `foerderband.plc-exchange.expected.json` | `PlcExchangeModel` mit Netzwerk (entspricht AML) |

Stand: Sprache de, Schreibweise `german`, Standardvorlagen.

## Angewandte Regeln
- **Gruppenspalte** (erste Spalte) in jeder Zeile wiederholt: vollständiges Kennzeichen der Baugruppe,
  Steuerung bzw. Netzwerk.
- **Reihenfolge der Baugruppen** (`PlcAssignmentModel.moduleIds`): Steuerung `SPS1`, zuerst ihre eigenen
  Baugruppen nach Steckplatz (-A1 bis -A4), dann die der dezentralen Station `Feld1` (-A5). -A1 hat keine
  Kanäle und fehlt in der Belegungsliste (8 + 8 + 2 + 4 = 22).
- **Betriebsmittel** im Modus `differing` relativ zur Baugruppe: gleiche Funktion `=A1` entfällt; gleicher Ort
  `+S1` entfällt (`-P2`, `-K2`), fremder Ort bleibt (`+M1-B1`, `+B1-S3`, `+M1-B2`).
- **Funktionstext** = eigener Kommentar, sonst Funktionstext des ersten Feldgeräts, sonst leer.
- **Seite/Pfad**: Seite `=A1+S1/3` hat dieselbe Struktur wie -A2 bis -A4 → `/3.<Pfad>`. Reserve ohne Pfad.
- **Anschlüsse** mit `, ` getrennt; Signalart `DI`/`DO`/`AI`/`AO`; `Bemerkung` = `Reserve` ohne Darstellung.

## Herleitung Belegungsliste (belegte Kanäle)
Leitungsnummern wie im Plan (45–57 neu, 1–44 aus M5).

| Kanal | Weg | Betriebsmittel / Text |
|---|---|---|
| -A2:0 | W45 an -X3:6 (Klemme, zählt nicht), -W3 BK, -X10:4 bis -B1:4. -P1 (Leuchte) passt nicht zu DI. | `+M1-B1`, „Näherungsschalter“ (M5) |
| -A2:1 | W47 an -S3:14 | `+B1-S3`, „Taster Quittieren“ |
| -A3:0 | W48 an -P2:X1 | `-P2`, „Störung“ |
| -A3:1 | W50 an -K1:23 (Hilfskontakt, DI-Rolle, nur durchlaufen), W51 an -K2:A1 | `-K2`, eigener Kommentar „Folgeband freigeben“ |
| -A4:0 | W54 von -B2:2 an `1+`; `1-` liegt am 0-V-Potenzial und wird nicht durchsucht | `+M1-B2`, „Bandlast“ |

## Adressübersicht
Ein Adressraum `SPS1` (einschließlich `Feld1`). Eingänge vor Ausgängen, dann nach Byte: E0 (-A2), E2 (-A5),
EW64 (-A4), dann A0 (-A3). `Von`/`Bis` sind kleinste und größte Adresse, `Belegt` zählt Status `connected`,
`Frei` den Rest. Spalte `Station` nennt die Station der Baugruppe, nicht die Steuerung.

## Busteilnehmer
Nach Teilnehmeradresse natürlich sortiert. `Funktionstext` ist der des Betriebsmittels. Das Protokoll ist
keine Spalte.

## Austauschmodell
- Stationen in Berichtsreihenfolge: `SPS1`, `Feld1` (`controller: "SPS1"`).
- Codes ohne Präfix (`A1`, `S1`); `description` = Funktionstext des Betriebsmittels bzw. der Station.
- `comment` ist nur der eigene Kommentar (nur -A3:1), nie der abgeleitete Funktionstext.
- Netzwerk-Teilnehmer nach **Kennzeichen** sortiert, darum steht `=A1+M1-A5` (Adresse 2) vor `=A1+S1-A1`.
  Die Netzwerkbeschreibung nennt der Plan nicht → `""`.
- `plcCsvScope` dieses Modells (ohne `description`, `typeLabel`, `networks`) ist der Umfang der CSV:
  23 Zeilen (22 Kanäle und eine für -A1).

## Offene Lesarten (bei Abweichung zuerst hier prüfen)
1. Gruppenspalte der Belegungsliste: vollständiges Kennzeichen (wie M5 und wie Adress- und Busliste).
2. `Station` in der Adressübersicht ist auch bei Baugruppen der Steuerung selbst gefüllt (`SPS1`).
3. „Nach Kennzeichen“ im Austauschmodell meint das vollständige Kennzeichen (`+M1` vor `+S1`).
