# ADR 0036 – Berichtsseiten im Seitenbaum und anpassbare Berichtsvorlagen

Status: angenommen (M6-Planung, 2026-12-21; Vorlagenformat und Seitenkennung vom Anwender zu bestätigen). Ergänzt ADR 0032.

## Kontext
ADR 0032 hat Berichte als vierstufige Pipeline gebaut und Berichtsseiten im Seitenbaum für M6 vorgesehen. ROADMAP M6: Stückliste, Betriebsmittelliste, Inhaltsverzeichnis, Deckblatt; „Berichte automatisch aktualisiert, Berichtsvorlagen anpassbar“. Die Seitenzahl eines Berichts ändert sich mit dem Projekt (mehr Klemmen → mehr Seiten).

Optionen für Berichtsseiten: (a) als gespeicherte `page`-Zeilen, die Befehle bei jeder Änderung nachführen; (b) **gespeicherte Berichtsdefinition, Seiten berechnet**.

## Entscheidung
- **Berichtsdefinition** (Entität `reportDefinition`, Contract `reportTemplates.ts`): Art, Abschnitt `front` (vor den Projektseiten: Deckblatt, Inhaltsverzeichnis) oder `back` (dahinter), Reihenfolge, Titel, Vorlage, Filter, Format/Ausrichtung/Rahmen (sonst Projekteinstellung `reports`), Kennungskürzel. Die **Seiten werden berechnet** (Option b): immer aktuell, kein Nachführen in Befehlen, Undo/Redo betrifft nur Definitionen.
- **Seitenkennung je Bericht** (`STL/1`, `BML/2`, `IHV/1`, `DB/1`, `KLP/3`, `KBP/1`, `VBL/4`) statt einer Nummer im Struktur-Seitenbaum: ein wachsender Bericht verschiebt keine Schaltplanseiten-Nummern. Der Seitenbaum zeigt einen Bereich „Berichte“ mit den Definitionen und ihren (berechneten) Seiten.
- **Blattzählung**: `ProjectPageOrder` = Berichte vorn, Projektseiten in Seitenbaum-Reihenfolge, Berichte hinten. `page.index`/`page.count` im Schriftfeld zählen über diese Reihenfolge (`SceneContext.pageNumbering`, `ReportPageLayout.pageNumbering`). Projekte ohne Definitionen bleiben unverändert (M1–M5-Golden gleich).
- **Inhaltsverzeichnis**: aus `ProjectPageOrder`; seine eigene Seitenzahl verschiebt die Blattnummern → Fixpunkt (höchstens 3 Läufe).
- **Deckblatt**: keine Tabelle; Felder (Quellen wie Schriftfeld-Platzhalter: `project.name`, `project.property.<key>` …) untereinander im Zeichenbereich. Die vorhandene, frei gezeichnete Seitenart `cover` bleibt daneben bestehen.
- **Neue Stufe** `applyReportTemplate` zwischen Tabelle und Seitenlayout: Filter → Gruppierung → stabile Sortierung → Spaltenauswahl/-reihenfolge/-breite/-kopf → Summenzeilen (`sum`, Geld je Währung). Rohwerte stehen in `ReportRow.values` (additiv). Mit der Standardvorlage ist das Ergebnis gleich der Eingabe (M5-Golden bleiben bytegleich – Ausnahme: die bewusste Änderung der Ebenen-Schreibweise, ADR 0028 Nachtrag M6). Spalten nur aus dem festen Katalog je Berichtsart (keine Formeln, keine frei programmierbaren Spalten).
- **Vorlagen**: mitgelieferte Standardvorlagen im Code von packages/reports (`templateId = null`, deutsches Layout, sofort brauchbar); eigene Vorlagen als Projektdaten (Entität `reportTemplate`) und als Austauschdatei `*.ecadreport.json` (eigenes, offenes JSON-Format `ecad-studio.report-template` v1, ladetolerant nach ADR 0023, Prüfung in reports). Gleiches Muster wie Schriftfeldvorlagen (`*.ecadframe.json`).
- **Aktualisierung**: Die Desktop-App rechnet nach einem Commit entprellt nur die Definitionen neu, deren Abhängigkeiten (`ReportKindDependencyMap`) betroffen sind; Inhaltsverzeichnis zuletzt. Berichtsseiten sind im Editor nur lesbar.

## Folgen
- Migration 7 legt `report_definition` und `report_template` an (ADR 0038); keine Seitenzeilen.
- Das M5-Berichtsfenster bleibt für die schnelle Vorschau und den Export einzelner Berichte; es kennt die neuen Arten.
- Projekt-PDF mit Lesezeichenbaum (M9) nutzt `ProjectPageOrder` unverändert.
