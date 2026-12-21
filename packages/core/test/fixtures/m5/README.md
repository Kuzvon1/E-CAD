# Golden-Tabellen „Förderband“ (M5, von Hand)

Handgeschriebene Erwartung für Klemmenplan und Kabelplan des Beispielprojekts „Förderband“ aus
`docs/plans/M5.md` (Abschnitt „Beispielprojekt“). Geschrieben vom standards-expert (Aufgabe T2) NUR nach
der Beschreibung im Plan, ohne den Builder `buildGoldenTerminalCableDocument()` (T1) zu kennen. Geprüft
in reports (T9-1): `reportTableToCsv(formatReportTable(build…Plan(Beispielprojekt)))` muss genau diese
`CsvTable` liefern (Sprache de, Dezimalkomma).

| Datei | Inhalt |
|---|---|
| `foerderband.terminal-plan.expected.json` | Klemmenplan, 31 Zeilen (30 Einträge, Doppelstockklemme -X3:5 mit 2 Zeilen) |
| `foerderband.cable-plan.expected.json` | Kabelplan, 12 Aderzeilen + 1 Warnzeile |
| `foerderband.golden.test.ts` | Formprüfung (Kopf, Zeilenlänge, Anzahlen, Querbezüge zwischen beiden Tabellen) |

## Angewandte Regeln

- **Gruppenspalte** (erste Spalte): Kennzeichen der Leiste/des Kabels vollständig (`=A1+S1-X1`), in jeder
  Zeile wiederholt (`CsvTable`).
- **Reihenfolge der Gruppen**: natürliche Sortierung des vollständigen Kennzeichens. Deshalb steht
  `=A1+M1-X10` (Ort `+M1`) VOR `=A1+S1-X1` (`M` < `S`). Kabel: `-W1`, `-W2`, `-W3`.
- **Zeilen**: eine je Eintrag in gespeicherter Reihenfolge, Klemmen eine je Ebene; `Pos.` zählt Zubehör mit,
  beide Ebenen einer Klemme haben dieselbe Position.
- **Art**: `Klemme`, `Pin`, `Zubehör: Endwinkel|Endplatte|Trennplatte`. Zubehör: nur Gruppe, Pos., Art.
- **Ebene** bei Klemmen und Pins immer ausgeschrieben (`1`), bei Zubehör leer. **Typ**: Name des
  Klemmentyps; Pins und Zubehör leer.
- **Ziele**: Anschlussreferenz mit Kennzeichenmodus `differing` relativ zur Struktur (=, +) der Leiste bzw.
  des Kabels; Klemmen als Klemmenreferenz (Mehrstockklemmen immer mit Ebene, `-X3:5.1`/`-X3:5.2`, einstöckig `-X3:6`; ADR 0028 Nachtrag M6, rules `formatStripEntryLevelName`);
  Potenzialverbinder als Potenzialname. Mehrere Ziele einer Seite natürlich sortiert, mit `, ` getrennt.
  Auch das Kabelkennzeichen in „Kabel extern“ ist `differing` (bei `-X10` in `+M1` also `+S1-W3`).
- **Seite intern/extern** (ADR 0030, rules `classifyTerminalSide`): über Kabelader → extern; Ziel-Gerät an
  anderem Ort → extern; sonst intern (auch Potenzialverbinder).
- **Brücke**: `B1` in der Zeile jeder verbrückten (Klemme, Ebene); Brückenverbindungen erscheinen NICHT als
  Ziel intern.
- **Seite/Pfad**: Pfadreferenz der ersten Darstellung relativ zur Struktur der Leiste (`/1.1`; bei `-X10`
  in `+M1` → `+S1/2.4`), leer ohne Darstellung (Reserve).
- **Bemerkung** im Klemmenplan = Beschreibung der Klemme (im Beispiel leer, auch bei Reserveklemmen; die
  Beschreibung nennt kein „Reserve“-Freitext). Im Kabelplan berechnet: `Reserve` (Ader ohne Verbindung),
  `Schirm (nicht aufgelegt)` (Schirm ohne Verbindung), `Schirm` (aufgelegter Schirm – kommt nicht vor).
- **Kabelseite A** (ADR 0030): Ende am Ort des Kabels (`+S1`) = Schrankklemme; Seite B das andere Ende.
- **Querschnitt** ohne Einheit mit Dezimalkomma (`1,5`, `0,75`, `0,34`); Schirm ohne Querschnitt leer.
- **Leitungsnummer**: im Beispiel überall leer.
- **Warnzeile**: Text in der ersten Spalte nach der Gruppenspalte, übrige Zellen leer; steht am Ende der
  Gruppe des betroffenen Kabels.

## Klemmenplan – Herleitung je Zeile

Wn = Leitung Nr. n aus der Tabelle „Leitungen“ im Plan; „oben“ = `c1`, „unten“ = `c2`, Doppelstock Ebene 2
= `c3/c4`.

### `=A1+M1-X10` (Steckverbinder, Ort +M1, „Sensor -B1“)
| Zeile | Herleitung |
|---|---|
| Pos. 1 Pin 1 | Buchse: W37 von -X3:5 Ebene 1 über -W3 BN → extern `+S1-W3`/`BN`/`+S1-X3:5.1` (Kabelader). Stift: W42 zu -B1:1, -B1 in +M1 = Ort der Leiste → intern `-B1:1`. Darstellung Buchse/Stift 2/4 → `+S1/2.4` (Seiten liegen in +S1). |
| Pos. 2 Pin 2 | Reserve: keine Darstellung, keine Leitung → alles leer. |
| Pos. 3 Pin 3 | W38 von -X3:5 Ebene 2 über -W3 BU → extern `+S1-X3:5.2`; W43 → intern `-B1:3`; 2/4. |
| Pos. 4 Pin 4 | W39 zu -X3:6 über -W3 BK → extern `+S1-X3:6`; W44 → intern `-B1:4`; Darstellungen 2/5. |

### `=A1+S1-X1` („Einspeisung“)
| Zeile | Herleitung |
|---|---|
| Pos. 1 | Endwinkel. |
| Pos. 2 Klemme 1 DK4 | W1 Potenzial L1 (oben) und W6 zu -Q1:1 (unten, gleicher Ort) → beide intern, sortiert `-Q1:1, L1`; Darstellung 1/1. |
| Pos. 3 Klemme 2 | W2 L2, W7 -Q1:3 → `-Q1:3, L2`; 1/1. |
| Pos. 4 Klemme 3 | W3 L3, W8 -Q1:5 → `-Q1:5, L3`; 1/1. |
| Pos. 5 Klemme N N4 | W4 Potenzial N → intern `N`; `terminal.n` 1/2. Unten keine Leitung. |
| Pos. 6 Klemme PE PE4 | W5 Potenzial PE (oben), W21 zu -X2:PE (unten, gleicher Ort) → `-X2:PE, PE`; 1/2. |
| Pos. 7, 8 | Endplatte, Endwinkel. |

(Laut Plan „1–5 Potenzialverbinder L1, L2, L3, N, PE“ = W1–W5; N ist W4, PE ist W5.)

### `=A1+S1-X2` („Motor“)
| Zeile | Herleitung |
|---|---|
| Pos. 1 | Endwinkel. |
| Pos. 2–4 Klemmen 1–3 DK2,5 | oben W18–W20 von -F2:2/4/6 → intern; unten W22–W24 über -W1 1/2/3 zu -M1:U1/V1/W1 (+M1) → extern `-W1`/`1..3`/`+M1-M1:U1..W1`; 1/1. |
| Pos. 5 Klemme 4 | Reserve (ohne Darstellung) → leer. |
| Pos. 6 Klemme PE PE2,5 | oben W21 von -X1:PE → intern `-X1:PE`; unten W25 über -W1 GNYE zu -M1:PE → extern; 1/2. |
| Pos. 7, 8 | Endplatte, Endwinkel. |

### `=A1+S1-X3` („Steuerung 24 V“)
| Zeile | Herleitung |
|---|---|
| Pos. 1 | Endwinkel. |
| Pos. 2 Klemme 1 | oben W26 Potenzial 24V → intern `24V`; unten W27 über -W2 1 zu -S1:21 (+B1) → extern `-W2`/`1`/`+B1-S1:21`; Brücke B1 (Ebene 1, Klemmen 1 und 5); 2/1. |
| Pos. 3 Klemme 2 | unten W29 von -S1:22 über -W2 2 → extern `+B1-S1:22`; oben W31 zu -K1:13 → intern; 2/1. |
| Pos. 4 Klemme 3 | unten W30 von -S2:14 über -W2 3 → extern `+B1-S2:14`; oben W32 -K1:14 und W33 -F2:95 → intern `-F2:95, -K1:14`; 2/1. |
| Pos. 5 Klemme 4 | Reserve → leer. |
| Pos. 6 | Trennplatte. |
| Pos. 7 Klemme 5 Ebene 1 DS2,5 | unten W37 über -W3 BN zu -X10:1 (Buchse, +M1) → extern `-W3`/`BN`/`+M1-X10:1`; oben keine Leitung; Brücke B1 → `B1`, Ziel intern leer; `terminal.double` 2/4. |
| Pos. 7 Klemme 5 Ebene 2 | oben W36 Potenzial 0V → intern `0V`; unten W38 über -W3 BU zu -X10:3 → extern; keine Brücke; 2/4. |
| Pos. 8 Klemme 6 DK2,5 | unten W39 von -X10:4 über -W3 BK → extern `+M1-X10:4`; oben W40 zu -P1:X1 → intern; 2/5. |
| Pos. 9, 10 | Endplatte, Endwinkel. |

## Kabelplan – Herleitung je Zeile

| Zeile | Herleitung |
|---|---|
| -W1 1, 2, 3 | W22–W24: -X2:1..3 (unten) ↔ -M1:U1/V1/W1. Seite A = -X2 (Ort +S1 = Ort des Kabels), Seite B `+M1-M1:…`. Querschnitt 1,5. |
| -W1 GNYE | W25: -X2:PE ↔ -M1:PE. |
| -W2 1 | W27: -X3:1 ↔ -S1:21 (+B1). |
| -W2 2 | W29: -X3:2 ↔ -S1:22. |
| -W2 3 | W30: -X3:3 ↔ -S2:14. |
| -W2 4 | keine Leitung → `Reserve`, Seiten leer, Querschnitt 0,75 bleibt. |
| -W2 SH | Schirm ohne Leitung → Querschnitt leer, Bemerkung `Schirm (nicht aufgelegt)`. |
| Warnzeile -W2 | `Schirm nicht aufgelegt` (Warnung des Kabels, am Gruppenende). |
| -W3 BN | W37: -X3:5 Ebene 1 ↔ -X10:1 Buchse → Seite A `-X3:5.1`, Seite B `+M1-X10:1`. Querschnitt 0,34. |
| -W3 BU | W38: -X3:5 Ebene 2 ↔ -X10:3 → `-X3:5.2`. |
| -W3 BK | W39: -X10:4 ↔ -X3:6 (Zeichenrichtung egal) → Seite A `-X3:6`. |

## Zählungen (Gegenprobe zu T1-3)
- Leisteneinträge: -X1 8 + -X2 8 + -X3 10 + -X10 4 = **30** (inkl. Zubehör und Pins) – bestätigt.
- Leitungen: Seite 1 W1–W25 (25), Seite 2 W26–W44 (19) = **44** – bestätigt.
- Aderzuordnungen: W22–W25 (4), W27, W29, W30 (3), W37–W39 (3) = **10** – bestätigt.
- Adern 4 + 5 + 3 = 12, davon belegt 10, Reserve 1 (-W2 4), Schirm nicht aufgelegt 1 (-W2 SH).

## Offene Lesarten (bei Abweichung zuerst hier prüfen)
1. Sortierung der Leisten nach vollständigem Kennzeichen (`-X10` vorn). Wird nur nach Produktkennzeichen
   sortiert, wandert `-X10` ans Ende.
2. Klemmenreferenz: seit M6 (N3, Anwenderentscheidung 2026-12-21) bei Mehrstockklemmen immer mit Ebene (`-X3:5.1`, `-X3:5.2`), einstöckig ohne Suffix. Bis M5 galt Ebene 1 ohne Suffix (`-X3:5`).
3. Bemerkung der Reserveklemmen leer (Beschreibung ''), kein berechnetes „Reserve“ im Klemmenplan.
4. Warnzeile am Ende der Kabelgruppe.
5. Potenzialverbinder gelten als intern (ADR 0030 Regel 3) – deshalb steht die Einspeisung `L1` bei -X1
   unter „Ziel intern“.

## Nachtrag M6 (N3, Aufgabe T2)
Anwenderentscheidung 2026-12-21 (ADR 0028 Nachtrag M6): Bei Mehrstockklemmen steht die Ebene immer im
Klemmenverweis, auch Ebene 1. Geändert wurden genau zwei Zellen, jeweils `5` → `5.1` an der
Doppelstockklemme -X3:5: Klemmenplan `=A1+M1-X10` Pos. 1 „Ziel extern“ (`+S1-X3:5.1`) und Kabelplan
-W3 Ader BN „Seite A“ (`-X3:5.1`). Die Spalten „Klemme“ (`5`) und „Ebene“ (`1`) bleiben unverändert, ebenso
alle einstöckigen Klemmen (`-X3:6`, `-X2:1` …). Die Brücke B1 steht in der Spalte „Brücke“, nicht als Ziel.
