# ADR 0025 – Pfadmodell und Pfadnummern

Status: angenommen (M4-Planung, 2026-12-20) – Grundsatz „Pfad = Spalte der Feldeinteilung“ wird dem Anwender zur Bestätigung vorgelegt (siehe `docs/plans/M4.md`, Entscheidungen für den Anwender).

## Kontext
M4 verlangt Strompfade, Pfadraster und Pfadnummern als Grundlage für Querverweise (`/5.3`). In der Elektrodokumentation (Orientierung IEC 61082, übliche Praxis) ist ein Schaltplanblatt in senkrechte Strompfade geteilt, die am Rahmen nummeriert sind; ein Ort im Projekt ist „Seite + Pfad“. M1 hat bereits eine Feldeinteilung des Rahmens (`FrameDefinition.zones`, rules/ `computeFrameLayout`, Spalten 1, 2, 3 … am oberen und unteren Rand), M3 nutzt die Spalte schon als Platzhalter `{column}` der Leitungsnummer. Seitennummern sind ganzzahlig und je Struktur (=/+) eindeutig (`=A1+S1/3`).

Optionen:
1. **Pfad = Spalte der Feldeinteilung der Rahmenvorlage.** Keine neuen Seitendaten; die Pfadteilung ist dort, wo sie gezeichnet wird.
2. Eigene Pfadeinteilung je Seite (Feld an `Page`, Migration), unabhängig vom Rahmen.
3. Eigene Pfadeinteilung je Vorlage zusätzlich zur Feldeinteilung (zweites Raster am Rahmen).

## Entscheidung
Option 1.
- **Pfad** = Spalte der Feldeinteilung der Seite (`computeFrameLayout(...).zones.columns`). Beschriftung = Spaltenbeschriftung (`'1'`, `'2'` …). Seite ohne Vorlage, ohne Feldeinteilung oder mit unbrauchbarem Rahmen hat keine Pfade; Querverweise nennen dann nur die Seite (`/5`).
- **Spaltenzahl einstellbar** über das neue optionale Feld `FrameDefinition.zones.columnCount` (1..100, auch ungerade, z. B. 10 Pfade auf A3). Fehlt es, gilt die M1-Regel (Zielweite, gerade Anzahl). Das Feld ist additiv im Vorlagen-JSON (`formatVersion` bleibt 1, keine Migration; Austausch über `*.ecadframe.json` mit Ladetoleranz nach ADR 0023). Verschiedene Pfadteilungen je Seite entstehen über verschiedene Vorlagen.
- **Pfad eines Objekts** über seinen Bezugspunkt (`GetObjectReferencePoint`): Symbolinstanz → Einfügepunkt (`position`; bei Bibliothekssymbolen liegt er auf der Strompfadachse), Potenzialverbinder/Unterbrechungsstelle → Anschlusspunkt. `getPathAt`: `start <= x < end`, links vom ersten Pfad → erster, rechts vom letzten → letzter.
- **Pfadnummer** `Seitennummer.Pfad`, z. B. `5.3`. Als Referenz mit Struktur und Trenner: `<Struktur>/<Seite>.<Pfad>`; Struktur nach der Anzeigeregel `differing` aus ADR 0016 (nur Aspekte, die von der Seite des Texts abweichen), z. B. `/5.3` oder `=A2/5.3`. Auch auf derselben Seite wird die Seite genannt. Formatierung in rules/ (`FormatPathReference`), Schreibweise aus `ProjectSettings.designationStyle`.
- **Leitungsnummer aus Pfadnummer**: Der vorhandene Platzhalter `{column}` (ADR 0021) ist der Pfad; ab M4 nutzt die Nummerierung dieselbe Funktion `getPathAt` (keine zweite Rundungsregel). `{pageNumber}.{column}{counter}` o. ä. ergibt pfadbezogene Nummern. Kein neuer Platzhalter.
- **Zeilen** (A, B, C …) bleiben reine Feldeinteilung; Querverweise nennen keine Zeile.

## Folgen
- Kein neues Seitenfeld, keine Migration für das Pfadmodell. Ändert der Anwender die Vorlage einer Seite oder die Spaltenzahl, ändern sich alle Querverweise dieser Seite live (Engine: Änderung an Seiten/Vorlagen → alles neu).
- Ein Symbol, das von Hand zwischen zwei Pfade gesetzt wird, gehört eindeutig zu einem (Grenze rechts); der Einfügepunkt ist sichtbar (Fang), das bleibt nachvollziehbar.
- Kennzeichnende BMK nach Seite/Pfad (`-K305`, ADR 0016 Ausblick) wird möglich, ist aber nicht Teil von M4.
- Wer eine Pfadeinteilung unabhängig vom Rahmen braucht (Option 2), bekommt sie später additiv (Feld an `Page` hat Vorrang vor der Vorlage, Migration); die Schnittstelle `ComputePagePaths` bleibt gleich.

## Nachtrag M5 (Review M4 N6)
Weicht die Zielseite in einem Aspekt (=, +) von der Seite des Texts ab und hat in diesem Aspekt keinen Strukturknoten, wird die vollständige Kennung der Zielseite ausgegeben (alle vorhandenen Aspekte). Beispiel: Von `=A1+S1/3` auf Seite 8, die nur `=A1` hat, entsteht `=A1/8.5` statt `/8.5`. Bisher fiel der fehlende Teil weg und der Leser ergänzte unbewusst den Ort der eigenen Seite. Hat die Zielseite gar keine Struktur, bleibt `/8.5` stehen (nicht unterscheidbar, in Kauf genommen; eine Regel „gemischte Struktur“ kann das später melden). Die Anzeigeregel für Kennzeichen (ADR 0016) bleibt unverändert.

Hinweis (M15): Die Spaltenzahl ist im Schriftfeld-Editor einstellbar (ADR 0096).
