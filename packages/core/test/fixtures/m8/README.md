# Golden-Dateien „Schaltschrank S1“ (M8, von Hand)

Handgeschriebene Erwartung für Verdrahtungsliste, Beschriftungsliste, Kanalbelegung und die Fälle K1–K12.
Geschrieben vom cabinet-layout-Agent (Aufgabe T2) aus `docs/plans/M8.md` („Beispielschrank“), den
Leitungstabellen in `docs/plans/M5.md` und `M7.md` und ADR 0046–0049. Jede Zahl ist nachgerechnet, ohne
`buildGoldenCabinetDocument()` und ohne Berechnungscode.

| Datei | Inhalt | Prüfer |
|---|---|---|
| `beispielschrank.wiring-list.expected.json` | Verdrahtungsliste als `CsvTable`, 39 Zeilen | T5, T6 |
| `beispielschrank.label-list.expected.json` | Beschriftungsliste als `CsvTable`, 30 Zeilen | T6 |
| `beispielschrank.duct-list.expected.json` | Kanalbelegung als `CsvTable`, 5 Zeilen | T5, T6 |
| `beispielschrank.collisions.expected.json` | Befunde je Fall K1–K12 | T3, T5 (K11) |

`beispielschrank.golden.test.ts` prüft nur Form, Zählungen und Querbezüge der Dateien.
`test/cabinet/ductNetwork.golden.test.ts` rechnet Wege und Füllgrad mit `createDuctNetwork`/`computeDuctFill`
gegen dieselben Dateien.

## Lage (mm)
- Kanalachsen: KK1 senkrecht x = 20 (y 0–700); KK2–KK5 waagerecht y = 20, 220, 420, 620 (x 40–500).
- Schienenachsen y = 120 (TS1), 320 (TS2), 520 (TS3), Schienenanfang x = 60. Bauteilmitte = 60 + Abstand +
  Breite / 2.

| Teil | x-Mitte | Ausdehnung x / y |
|---|---|---|
| -A1, -A2, -A3, -A4 | 90, 135, 165, 195 | 60–120, 120–150, 150–180, 180–210 / 70–170 |
| -Q1, -F1, -K1, -F2, -K2 | 87, 151, 210,5, 265,5, 320,5 | 60–114, 124–178, 188–233, 243–288, 298–343 |
| -X1, -X2, -X3 | – | 60–108,5; 120–163,5; 180–230,2 |
| -P1, -P2 (Tür) | 115, 175 (y 115) | 30 × 30 |

Leistenbreiten: -X1 = 8 + 5 × 6,2 + 1,5 + 8 = 48,5; -X2 = 8 + 5 × 5,2 + 1,5 + 8 = 43,5;
-X3 = 8 + 4 × 5,2 + 1,5 + 2 × 5,2 + 1,5 + 8 = 50,2. Klemmenmitten: -X1 1/2/3/N/PE = 71,1 / 77,3 / 83,5 /
89,7 / 95,9; -X2 1/2/3/4/PE = 130,6 / 135,8 / 141 / 146,2 / 151,4; -X3 1–6 = 190,6 / 195,8 / 201 / 206,2 /
212,9 / 218,1.

## Leitungsauswahl (57 Leitungen)
10 Kabeladern (W22–W25, W27, W29, W30, W37–W39), 4 im Feld (W28, W42–W44), 2 Feldanschlüsse an 24V (W46,
W53). Es bleiben 41: W1–W5, W26, W35, W36, W41, W49, W52, W55–W57 (14 an Potenzialverbindern) und 27
Leitungen zwischen Anschlüssen (W6–W21, W31–W34, W40, W45, W47, W48, W50, W51, W54). Davon gehen W47 und W54
nach außen → 25 gezeichnete Zeilen.
Potenzialanschlüsse: 0V hat 7 (-A1:M, -A4:1-, -K1:A2, -K2:A2, -X3:5.2, -P1:X2, -P2:X2) → 6 Kettenzeilen;
24V hat 2 (-A1:L+, -X3:1) → 1 Kettenzeile; L1, L2, L3, N, PE je 1 → 5 Zeilen „nach Potenzial“. 25 + 7 + 5 + 2 = 39.
Querschnitt/Farbe: Hauptstrom 2,5 BK (auch N), PE 2,5 GNYE, Steuerstrom 0,75 BU.

## Wege und Längen
Weg = Kanalweg (mit Stichstrecken); Länge = (Weg + 2 × 100 + 500 je Flächenwechsel) × 1,1, auf 10 mm
aufgerundet. Jeder Abgang von einer Schienenachse zum Nachbarkanal kostet 100.

| Zeilen | Rechnung |
|---|---|
| Gleiche/benachbarte Schiene | 200 + \|x₁ − x₂\| |
| TS1 ↔ TS3 (1, 3) | 100 + (x₁ − 20) + 200 (KK1) + (x₂ − 20) + 100 |
| Platte → Übergang (0, 350) | von TS1: 100 + (x − 40) + 20 + 130 (KK1) + 20 = 230 + x; von TS3: 170 + x |
| Tür (ohne Kanal) | \|x\| + \|y − 380\|: -P1 380, -P2 440 |

| Pos. | Weg | Länge (× 1,1) |
|---|---|---|
| 1 | 100 + 70 + 200 + 170,6 + 100 = 640,6 | 924,66 → 930 |
| 2 | 200 + 105 = 305 | 555,5 → 560 |
| 3 | 100 + 115 + 200 + 198,1 + 100 = 713,1 | 1004,41 → 1010 |
| 5 | 395 + 440 = 835 (+ 500) | 1688,5 → 1690 |
| 6, 8 | 245,5; 215,5 | 490,05 → 500; 457,05 → 460 |
| 9, 11, 13 | 215,9; 209,7; 203,5 | 460; 460; 450 |
| 10, 12, 14 | 264 | 510,4 → 520 |
| 15–17, 18–20 | 259,5; 255 | 510 |
| 21, 22 | 214,7; 209,5 | 460 |
| 23–25 | 310; 255; 310 | 570; 510; 570 |
| 26, 27, 28 | 334,9; 329,7; 324,5 | 590; 590; 580 |
| 29, 30, 35 | 264,5; 307,6; 255,5 | 520; 560; 510 |
| 37 | 382,9 + 380 = 762,9 (+ 500) | 1609,19 → 1610 |
| 38 | 388,1 + 380 = 768,1 (+ 500) | 1614,91 → 1620 |
| 39 | \|175 − 115\| = 60 | 286 → 290 |

32 Zeilen haben eine Länge, Summe 20 580 mm.

## Füllgrad
0,75 mm²: Ø 2,5 → π × 1,25² = 4,9087 mm²; 2,5 mm²: Ø 3,8 → 11,3411 mm². Kanal 40 × 60 = 2400 mm².

| Kanal | Leitungen (Pos.) | Vollste Stelle | mm² | % |
|---|---|---|---|---|
| KK1 | 1, 3, 5, 37, 38 | y 350–420: 1, 3, 37, 38 | 19,6348 | 0,818 → 0,8 |
| KK2 | 2 | 1 × 0,75 | 4,9087 | 0,205 → 0,2 |
| KK3 | 1, 3, 5, 6, 8, 10, 12, 14–20, 23–25 (17) | x 87–90 und x 210,5–265,5: je 3 × 0,75 + 3 × 2,5 | 48,7494 | 2,031 → 2,0 |
| KK4 | 1, 3, 9, 11, 13, 21, 22, 26–30, 35, 37, 38 (15) | x 141–151,4: 4 × 0,75 + 4 × 2,5 | 64,9992 | 2,708 → 2,7 |
| KK5 | – | – | 0 | 0,0 |

K11 (Grenzwert 2 %, 48 mm²): KK3 liegt angezeigt bei 2,0 %, ist aber überschritten, weil exakt verglichen
wird (48,7494 > 48).

## Befunde (Fälle)
`devices` = beteiligte Betriebsmittel, `parts` = beteiligte Schienen/Kanäle nach Name (Platzierungen stehen
über `devices`), `area` = Überdeckung. `excess`, `required`, `actual` sind die Zahlenwerte; unter welchen
Namen sie in `params` stehen, legt der Contract nicht fest. Bei K8 sind die genannten Geräte die Mindestmenge.

## Offene Lesarten (bei Abweichung zuerst hier prüfen)
1. Funktionstext von -P1 ist „Teil erkannt“ (`buildGoldenPlcDocument`); „Meldeleuchte „Teil erkannt““ setzt
   nur die M6-Artikelfixture.
2. Klemmenschild: Text = Klemmenname, Beschreibung = Leiste (`-X1`), Montageort = Fläche und Schiene der Leiste.
3. „über Tür“ nennt die Fläche des Ziels (die andere als die Montageplatte).
4. „Ohne Kabel“ ist Seitenkopf bzw. Hinweis, keine Zeile der CSV-Tabelle (5 Zeilen).
5. Zahlen ohne Tausendertrennzeichen.
