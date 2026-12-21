# ADR 0028 – Klemmenleisten und Steckverbinder: Datenmodell

Status: angenommen (M5-Planung, 2026-12-20; Grundsatz vom Anwender zu bestätigen)

## Kontext
M5 verlangt Klemmenleisten mit Reihenfolge, Brücken, Typen und Zubehör sowie Steckverbinder mit Pins; daraus wird der Klemmenplan berechnet (CLAUDE.md: nie von Hand gepflegt). Bis M4 ist jedes Klemmensymbol ein eigenes Betriebsmittel (`-X1`, `-X2`, …) ohne Klemmennummer; Doppelstockklemmen brücken je Spalte (ADR 0019, Nachtrag), Stift und Buchse brücken nie. Kennzeichen sind projektweit eindeutig (ADR 0016), also kann es nicht zehn Betriebsmittel `-X1` geben.

Fragen:
1. Ist eine Klemme ein Betriebsmittel oder ein Teil eines Betriebsmittels?
2. Wo stehen Reihenfolge, Ebenen, Brücken, Typen, Zubehör?
3. Wie hängt ein Klemmensymbol an „seiner“ Klemme, auch bei Doppelstock und mehrpoligen Steckersymbolen?
4. Was bedeutet das elektrisch (Netze)?

## Entscheidung
**1. Leiste = Betriebsmittel, Klemme = Leisteneintrag.** Eine Klemmenleiste (`-X1`) bzw. ein Steckverbinder (`-X10`) ist ein `Device` mit Zusatzdaten `TerminalStrip` (1:1, Art `terminalStrip`/`connector`). Die Klemmen bzw. Pins sind Einträge `StripEntry` der Leiste mit Bezeichnung (`1`, `PE`), eindeutig je Leiste. Kennzeichnung im Text: `-X1:1`, mehrstöckig `-X1:5.2`. Begründung: passt zur Kennzeichnung nach IEC 81346 (Klemme als Anschlusspunkt der Leiste), hält die Eindeutigkeit der Kennzeichen, erlaubt Klemmen ohne Darstellung (Reserve) und ist für Klemmenplan und Stückliste (M6: Artikel je Typ und Zubehör) direkt zählbar.

**2. Einträge in gespeicherter Reihenfolge, Zubehör als Einträge.**
- `StripEntry` ist `terminal` (Name, Typ, Ebenenzahl, Bemerkung), `pin` (Name, Bemerkung) oder `accessory` (Endplatte, Trennplatte, Endwinkel, Leerplatz, Gruppenschild mit Text). `sortIndex` (Ganzzahl, Lücken) ist die Reihenfolge auf der Hutschiene; der Anwender ordnet, Befehle sortieren auf Wunsch natürlich nach Namen. Zubehör nur in Klemmenleisten.
- Klemmentypen (`TerminalType`) sind Projektdaten: Name, Funktion (Durchgang, Trenn, PE, N, Sicherung), Ebenenzahl, Bemessungsquerschnitt, Breite, Farbe, `requiresEndPlate`. Herstellerneutral, ohne Artikeldaten (M6 ergänzt eine Artikelreferenz additiv). Vorlagen liefert rules/ (`TerminalTypePresets`), „Neu“ legt keine Typen an.
- Brücken (`TerminalBridge`) gehören zur Leiste: Ebene, Art (Steck-, Schraub-, Drahtbrücke) und ≥ 2 Klemmen; nicht benachbarte Klemmen sind erlaubt (Kammbrücke mit ausgebrochenen Zähnen). Jede (Klemme, Ebene) in höchstens einer Brücke. Brücken über Leisten hinweg sind keine Brücken, sondern Leitungen.
- Zubehör wird nicht automatisch erzeugt, sondern auf Befehl vorgeschlagen und als Einträge eingefügt (`ResolveStripAccessories`: Endwinkel an den Enden, Endplatte nach der letzten Klemme einer Gruppe offener Typen). Damit steht im Plan genau, was auf der Schiene sitzt.

**3. Zuordnung je Symbolanschluss.** `SymbolInstanceObject.stripAssignments` (optional, in `page_object.data`) bildet Anschluss-ID → (Eintrag, Ebene) ab. Welche Anschlüsse zusammen einen Klemmen-/Pinpunkt bilden, liefert rules/ `ResolveStripSlots`: Klemmenfunktionen je galvanischer Gruppe ein Slot (Ebene = Gruppenposition, Doppelstockklemme 2 Slots), Stift/Buchse je Anschluss ein Slot (3-poliger Stecker = 3 Pins). Eine Klemmendarstellung zeigt immer genau eine Klemme (alle Ebenen), ein Steckersymbol einen oder mehrere verschiedene Pins. Das Device der Instanz ist das Device der Leiste; die Rolle ist immer `secondary` (Leisten haben in M5 keine Hauptdarstellung; eine „Leistendefinition“ als Hauptsymbol ist später additiv möglich). Querverweise (ADR 0026) lassen Leisten- und Kabel-Devices aus, damit nicht jede Klemme auf die erste zeigt.

**4. Elektrische Bedeutung.** In der Netzberechnung (ADR 0019) kommen drei Verbindungsarten hinzu, alle in der seitenübergreifenden Zusammenführung:
- alle Anschlüsse mit demselben (Eintrag, Ebene) – über alle Darstellungen und Seiten;
- Stift und Buchse desselben Pins (gesteckt; ein ungesteckter Zustand wird in M5 nicht abgebildet);
- Brücken (je Ebene).
Innerhalb einer Instanz gilt weiterhin `bridgedConnections` (Doppelstock je Spalte). Netzliste: Anschlüsse mit Zuordnung erscheinen als EIN Knoten je (Eintrag, Ebene) mit `connection` = Klemmenname bzw. `<Name>.<Ebene>` bei Ebene > 1 (z. B. `-X1` / `5.2`) und dem Symbolschlüssel der ersten Darstellung; `formatVersion` bleibt 1, weil nur bisher nicht vorhandene Konstrukte betroffen sind (die drei M3-Golden-Netzlisten bleiben bytegleich).

**Bestand.** Lose Klemmensymbole aus M2–M4 (ohne Zuordnung) bleiben gültig und verhalten sich wie bisher; die Regel `terminal.notInStrip` (info) weist darauf hin, der Befehl „In Klemmenleiste übernehmen“ ordnet sie zu. Keine automatische Umwandlung beim Öffnen (nie Daten verändern ohne Anwender).

## Folgen
- Neue Entitäten `terminalType`, `terminalStrip`, `stripEntry`, `terminalBridge` (Migration 6, ADR 0031), Feld `stripAssignments` an Symbolinstanzen, Textquelle `strip.entryName`.
- Die Zuordnung ist eine harte Invariante (Schreiben und Laden): Leiste/Device passen, Funktion passt zur Eintragsart, Slots vollständig, Ebene ≤ Ebenenzahl.
- Klemmenplan, Brückenanzeige und Ziele intern/extern sind abgeleitet (ADR 0030, 0032).
- Ein Klemmentyp mit benutzten Einträgen ändert seine Ebenenzahl nicht (Befehl lehnt ab).
- Abweichung von anderen E-CAD-Systemen, die jede Klemme als eigenes Betriebsmittel führen: bewusst, wegen der Eindeutigkeit der Kennzeichen und weil Klemmen ohne Darstellung vorkommen.

## Nachtrag M5-Review
Netz- und Netzlistenregeln für Leistenanschlüsse (gemeinsamer Knoten, Wahl der ersten Darstellung, Sicherungsklemme, Ebene-Schreibweise): siehe ADR 0020, Nachtrag M5-Review (B1/B3).

## Nachtrag M6 – Schreibweise der Ebene (Anwenderentscheidung 2026-12-21, Review M5 N3)
Bei Klemmen mit mehr als einer Ebene wird die Ebene **immer** angehängt, auch Ebene 1: `-X3:5.1`, `-X3:5.2`. Einstöckige Klemmen und Pins bleiben ohne Suffix (`-X3:5`). Grund: `-X3:5` ist bei Mehrstockklemmen als „ganze Klemme“ lesbar. Umsetzung an EINER Stelle (rules/ `formatStripEntryLevelName`, Konstante `ActiveStripLevelSuffixMode = 'allLevelsWhenMultiLevel'` in `contracts/terminals.ts`) für Netzliste, Verbindungsliste, Klemmen-/Kabelplan, Klemmenreferenzen und Symboltext. Das Netzlistenformat bleibt v1 (nur Werte im Feld `connection` ändern sich, die drei M3-Golden sind ohne Mehrstockklemmen und bleiben bytegleich); Golden-Dateien des Förderbands (M5) werden in M6 bewusst angepasst (Plan M6, T2/T7/T5).
