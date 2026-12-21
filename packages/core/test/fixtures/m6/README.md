# Golden-Tabellen „Förderband mit Artikeln“ (M6, von Hand)

Handgeschriebene Erwartung für Stückliste (Gruppierung `none`, `location`, Variante `USA`) und
Betriebsmittelliste. Geschrieben vom standards-expert (Aufgabe T2) NUR aus `docs/plans/M6.md`
(„Beispielprojekt Förderband mit Artikeln“, „Erwartete Belege“), dem M5-Plan und den ADR 0035/0036 – ohne
`buildGoldenArticleDocument()` und ohne Berichtscode zu kennen. Geprüft in reports (T5):
`reportTableToCsv(applyReportTemplate(formatReportTable(build…)))` muss genau diese `CsvTable` liefern
(Sprache de, Dezimalkomma, Standardvorlage, `EUR`). `foerderband.golden.test.ts` prüft nur Form und
Rechnung (Ganzzahlen, 1/10 000 EUR) der Dateien selbst.

| Datei | Inhalt |
|---|---|
| `foerderband.bom.expected.json` | Stückliste, Variante '', `none`: 30 Zeilen, Warnzeile, Summe |
| `foerderband.bom-usa.expected.json` | dieselbe mit Variante `USA` (-M1 mit `BWN-MOT-075-US`) |
| `foerderband.bom-location.expected.json` | Gruppierung `location`: 3 Gruppen (+B1, +M1, +S1), 31 Zeilen |
| `foerderband.device-list.expected.json` | Betriebsmittelliste, 16 Zeilen, gruppiert nach Ort |

## Angewandte Regeln (aus Plan/ADR/Contracts)
- **Spalten Stückliste** (Standardvorlage ohne Warengruppe/ECLASS): `Pos.; Menge; Einheit; Hersteller;
  Bestellnummer; Typ; Bezeichnung; Einzelpreis; Gesamtpreis; Betriebsmittel`; bei Gruppierung vorn `Gruppe`
  (Gruppenschlüssel `+S1` in jeder Zeile wiederholt).
- **Sortierung** je Gruppe: Hersteller, dann Bestellnummer, natürlich (Ziffernfolgen als Zahl, sonst
  Codepoint; wie `naturalCompareDesignation`). Beispiele: `BWN-AP-2.5` < `BWN-AP-4` (2 < 4); `BWN-KAB-4G1.5`
  < `BWN-KAB-4X0.75-C` (G < X); `BWN-LS-3C16` < `BWN-MOT-075` < `BWN-MOT-075-US` < `BWN-NT-4`;
  `BWS-HALT-3` < `BWS-KAB-3X0.34` < `BWS-KE-OE` (A < E). Hersteller: `Beispielwerk Nord` < `Beispielwerk Süd`.
- **Menge**: ganze Zahl bzw. Dezimalkomma ohne überflüssige Nullen (`12`, `8,5`, `0`); Einheit `Stk`/`m`.
- **Preise**: 2 Nachkommastellen, ohne Währungszeichen. Gesamtpreis = Menge × Einzelpreis, exakt gerechnet,
  zur Anzeige halb auf auf 2 Stellen (`8,5 × 1,85 = 15,725` → `15,73`).
- **Betriebsmittel**: Kennzeichen aller verwendenden Devices, natürlich sortiert, `, ` getrennt. `none`: voll
  (`=A1+S1-X2`). Gruppiert: Modus `differing` relativ zur Gruppe; Gruppenkontext = nur Ort (Funktion `null`),
  daher `=A1-X2` (Ort entfällt, Funktion bleibt) – siehe Offene Lesarten 3. Zubehör gehört dem Device des
  Hauptartikels (`BWN-HB-11` → -K1, `BWS-BW-M12` → -B1); Leistenartikel dem Leisten-Device, Kabelartikel dem
  Kabel-Device.
- **Warnzeile**: Text `Kabellänge fehlt (-W3)` in der ersten Datenspalte (nach der Gruppenspalte), übrige
  Zellen leer, am Ende der Gruppe ihrer Herkunft (-W3 in +S1), vor den Summenzeilen.
- **Summenzeile**: `Summe EUR` in der ersten Datenspalte, Wert in `Gesamtpreis`. Bei einer Gruppe (`none`)
  genau eine Summenzeile; bei mehreren Gruppen je Gruppe eine (Gruppenspalte = Schlüssel) und am Ende eine
  Gesamtsumme `Gesamt EUR` (Gruppenspalte leer; Entscheidung des Orchestrators).
- **Betriebsmittelliste**: Spalten `Ort; Kennzeichen; Funktionstext; Funktion; Artikel; Hersteller;
  Seite/Pfad; Technische Daten; Bemerkung`; `Ort` ist die Gruppenspalte (`+S1`), Zeilen je Ort nach
  vollständigem Kennzeichen natürlich sortiert; `Artikel` = wirksame eigene/geerbte Artikel ohne Zubehör und
  ohne Leisteneinträge in Zuordnungsreihenfolge, `Hersteller` = Hersteller dieser Artikel; `Seite/Pfad`
  relativ zur Struktur des Devices (wie M5: `/1.1`, anderer Ort der Seite → `+S1/2.4`).

## Mengenherleitung Stückliste (Variante '')
| Artikel | Menge | Herleitung |
|---|---|---|
| BWN-AP-2.5 | 2 | Endplatte -X2 (nach PE2,5), Endplatte -X3 (nach Klemme 6 DK2,5), beide über `endPlate` des Typs |
| BWN-AP-4 | 1 | Endplatte -X1 (nach PE4) |
| BWN-DK-2.5 | 9 | -X2: Klemmen 1–4 (4 ist Reserve, zählt) = 4; -X3: Klemmen 1–4 und 6 = 5 |
| BWN-DK-4 | 3 | -X1 Klemmen 1–3 |
| BWN-DS-2.5 | 1 | -X3 Klemme 5 (einmal je Klemme, nicht je Ebene) |
| BWN-EW-35 | 6 | je 2 Endwinkel in -X1, -X2, -X3 |
| BWN-HB-11 | 1 | Zubehör von BWN-SC-9-24 an -K1 |
| BWN-HS-325 / LS-3C16 / SC-9-24 / OR-6 | je 1 | -Q1 / -F1 / -K1 / -F2 |
| BWN-KAB-4G1.5 | 12 | -W1, 12 000 mm, `perCableLength` 1000 → 12 m × 2,15 = 25,80 |
| BWN-KAB-4X0.75-C | 8,5 | -W2, 8 500 mm → 8,5 × 1,85 = 15,725 (Anzeige 15,73) |
| BWS-KAB-3X0.34 | 0 | -W3 ohne Länge → Menge 0, Warnzeile |
| BWN-MOT-075 | 1 | -M1 (Grundausführung) |
| BWN-NT-4 / PE-4 | je 1 | -X1 N / PE |
| BWN-PE-2.5 | 1 | -X2 PE |
| BWN-SB-10 | 1 | Brücke B1 in -X3 |
| BWN-TP-2.5 | 1 | Trennplatte in -X3 (eigene Zuordnung) |
| BWS-BW-M12 | 1 | Zubehör von BWS-NS-M12 an -B1 |
| BWS-DT-KOPF-RT / KE-OE | je 1 | -S1 |
| BWS-DT-KOPF-GN / KE-SL | je 1 | -S2 |
| BWS-HALT-3 | 3 | -P1, -S1, -S2 |
| BWS-LED-24 / ML-KOPF-GN | je 1 | -P1 |
| BWS-NS-M12 | 1 | -B1 |
| BWS-STV-M12-4 | 1 | -X10 (Device) |

`BWN-MOT-075-US` kommt in der Grundausführung nicht vor → 31 Projektartikel − 1 = **30 Zeilen**. Die
Pins von -X10 und die Leisten-/Kabel-Devices selbst tragen keine eigene Zuordnung.

**Summe (Ganzzahl 1/10 000 EUR)**: BWN-Zeilen 761,055 (0,70 + 0,40 + 7,38 + 2,85 + 1,95 + 3,60 + 12,40 +
48,90 + 25,80 + 15,725 + 39,50 + 485,00 + 2,10 + 41,30 + 2,90 + 3,30 + 4,80 + 62,00 + 0,45) plus BWS-Zeilen
74,80 (3,20 + 7,90 + 7,90 + 3,30 + 0 + 3,60 + 3,60 + 4,20 + 6,80 + 24,50 + 9,80) = **835,855 €** = 8 358 550
(Anzeige `835,86`, deckt sich mit dem Plan).
**Variante USA**: -M1 ersetzt 485,00 durch 520,00 → **870,855 €** (`870,86`); Zeilenzahl bleibt 30, die
Motorzeile behält ihre Position (`BWN-MOT-075-US` sortiert zwischen `LS-3C16` und `NT-4`).

## Gruppierung `location` (Ort des Devices der Verwendung)
- **+B1** (-S1, -S2): DT-KOPF-GN, DT-KOPF-RT, HALT-3 (Menge 2 = -S1 + -S2), KE-OE, KE-SL → Summe 25,20.
- **+M1** (-M1, -B1, -X10): MOT-075, BW-M12, NS-M12, STV-M12-4 → 485,00 + 3,20 + 24,50 + 9,80 = 522,50.
- **+S1** (alles übrige, auch Leisten und Kabel): 22 Zeilen, `BWS-HALT-3` Menge 1 (-P1) → 288,155 (Anzeige
  `288,16`). Probe: 25,20 + 522,50 + 288,155 = 835,855; angezeigte Gruppensummen addieren sich zu 835,86.
- Zeilenzahl 5 + 4 + 22 = 31 (HALT-3 doppelt). Positionen zählen je Gruppe ab 1.

## Betriebsmittelliste – Herleitung
Kennzeichen aus Plan M5 (Funktion `=A1`; Orte -S1, -S2 in +B1; -M1, -B1, -X10 in +M1; übrige +S1).
Funktionstexte aus den Tabellen des M5-Plans (Leisten: Funktionstext der Leiste). Pfade der Hauptdarstellung:
-Q1/-F1/-F2 `1/1`, -K1 Spule `2/1`, -P1 `2/5`, -M1 `1/1`, -B1 `2/4`, -S1/-S2 `2/1`; Leisten erste Darstellung
(-X1/-X2 `1/1`, -X3 `2/1`, -X10 `2/4`); Seiten liegen in +S1, daher bei Devices in +M1/+B1 `+S1/…`.

## Offene Lesarten (bei Abweichung zuerst hier prüfen; für den Orchestrator)
1. **Typbezeichnung** der Projektartikel ist im Plan nicht genannt → Spalte `Typ` leer (`typeDesignation = ''`).
   Setzt T1 im Fixture Typbezeichnungen, ändert sich nur diese Spalte.
2. **Bezeichnung** der Meterware ohne „(Meter)“ (Plan: „Motorleitung 4G1,5 (Meter)“; Einheit steht in
   Spalte `Einheit`). Gruppenartikel „A- / B- / C-klemme“ ausgeschrieben (`Durchgangsklemme 4 mm²` …).
3. **Gruppierte `Betriebsmittel`-Zelle**: Der Gruppenkontext der Ortsgruppe hat keine Funktion
   (`functionNodeId = null`), `differing` zeigt deshalb `=A1-X2`, nicht `-X2`. Alternative Lesart: Gruppe
   trägt die gemeinsame Funktion → `-X2`. Contract bom.ts legt es nicht fest.
4. **Summenzeilen**: nur `Gesamtpreis` summiert (nicht Menge); Gesamtsumme nur bei mehr als einer Gruppe als
   eigene Zeile (bei `none` Gruppen- = Gesamtsumme, also eine Zeile); Beschriftung bei mehreren Gruppen
   `Gesamt EUR` (en `Total EUR`) mit leerer Gruppenspalte, Gruppensummen `Summe EUR`; bei `none` bleibt die
   einzige Zeile `Summe EUR`.
5. **Warnzeilentext** `Kabellänge fehlt (-W3)` mit Produktkennzeichen (wie im Plan), nicht `=A1+S1-W3`.
6. **Kabelzeilen der Betriebsmittelliste** (`Artikel`): Kabel erben den Artikel des Kabeltyps; `n x` mit
   `n` = ausgerechnete Menge (`12 x …`, `8,5 x …`, `0 x …`). Unsicherste Zellen der Datei. `Seite/Pfad` der
   Kabel leer (Kabeldefinitionslinie ist keine Darstellung). `Technische Daten`/`Bemerkung` überall leer
   (im Plan keine Daten), Funktionstext der Kabel leer.
7. **`Artikel`-Reihenfolge** je Device = Zuordnungsreihenfolge des Plans (-P1: Kopf, LED, Halter), nicht
   alphabetisch.
8. Beim Stückliste-Gruppenwert `Gruppe` steht der Schlüssel (`+S1`), nicht der Gruppentitel.
