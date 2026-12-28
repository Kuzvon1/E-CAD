# ADR 0032 – Berichtsmodell und Berichtsseiten

Status: angenommen (M5-Planung, 2026-12-20; Punkt „Berichtsseiten erst in M6“ vom Anwender zu bestätigen)

## Kontext
M5: Klemmenplan, Kabelplan, Verbindungsliste mit Golden-Tests, Export PDF und CSV. M6: Stückliste, Inhaltsverzeichnis, „Berichte automatisch aktualisiert, Berichtsvorlagen anpassbar“. M9: PDF des ganzen Projekts mit Lesezeichen. Die Display-Liste (ADR 0007) speist schon Canvas und SVG; PDF sollte dieselbe nutzen. `packages/reports` darf nur `@ecad/core` importieren.

Fragen: Wie ist ein Bericht aufgebaut? Sind Berichte Seiten im Projekt (wie in verbreiteten E-CAD-Systemen) oder eine Ansicht mit Export? Woher kommen die Texte?

## Entscheidung
**Vierstufige, reine Pipeline** (`reports.ts`):
1. **Berichtsmodell** (reports): typisiert, sprachneutral, Kennzeichen als Text (`TerminalPlanModel`, `CablePlanModel`, `ConnectionListModel`) aus Zustand, Netzen und Verbindungen (ADR 0030). Leere/fehlerhafte Daten als Warnzeilen, nie stille Lücken.
2. **Tabelle** (`ReportTable`): Spalten mit stabilen Schlüsseln, formatierte Zellen in Berichtssprache und mit Dezimaltrennzeichen, Gruppen (Leiste, Kabel). Grundlage für CSV und Seiten – CSV und PDF zeigen dieselben Werte.
3. **Seitenmodell** (`ReportPageLayout`): Tabellenlinien und Texte in Seitenkoordinaten innerhalb des Zeichenbereichs der Rahmenvorlage (`computeFrameLayout`), Kopfzeile je Seite, neue Seite je Leiste/Kabel, zu lange Texte gestaucht statt abgeschnitten. Texte über `TextMetricsProvider` (Näherung wie im Editor).
4. **Display-Liste** (render `buildReportPageDisplayList`): Rahmen/Schriftfeld mit derselben Logik wie Schaltplanseiten (Platzhalter aus der Berichtsseite: Titel, Kennung `KLP/2`, Blatt i/n) plus Inhalt (`source.type = 'report'`). Daraus Canvas (Vorschau), SVG (Golden), PDF (io).

**Golden-Tests auf jeder Stufe:** Modell-JSON und Tabelle (reports), CSV-Bytes (io + reports), Seitenmodell-JSON (reports), Display-Liste/SVG (render), PDF-Bytes unkomprimiert (io). Klemmenplan und Kabelplan des Beispielprojekts zusätzlich gegen VON HAND geschriebene Tabellen (standards-expert, wie die Netzlisten in M3).

**Texte in packages/reports.** Spaltenköpfe, Titel, Kürzel, Warnungen als eigener Katalog de/en (`ReportTextCatalog`). Grund: Golden-Tests laufen ohne App; die Berichtssprache ist Projektsache (später Übersetzungsmanager M10), nicht die Oberflächensprache.

**M5: Berichte als Ansicht auf Anforderung, nicht als Seiten im Seitenbaum.** Das Berichtsfenster berechnet beim Öffnen und nach jeder Änderung neu (abgeleitet, also immer aktuell) und exportiert PDF/CSV. Gespeichert werden nur die Einstellungen `ProjectSettings.reports` (Format, Ausrichtung, Vorlage). In M6 werden Berichtsseiten in den Seitenbaum eingehängt (Seitenart `report`, gespeicherte Berichtsdefinition mit Filter und Vorlage, Inhalt weiterhin berechnet, also „automatisch aktualisiert“) – sie nutzen unverändert Stufe 3 und 4. Begründung: Seitenbaum, Seitennummerierung, Schriftfeld, Drucken und Navigation für Berichtsseiten sind eigenständige Arbeit mit eigener Migration; M5 hält den Umfang klein, ohne etwas zu verbauen.

**Form der Pläne (M5):** Tabellenform (eine Zeile je Klemme und Ebene bzw. je Ader bzw. je Verbindung), A3 quer als Standard. Grafische Klemmenplanformen (Klemme als Spalte mit Leitungsbildern) und anpassbare Spalten/Vorlagen folgen in M6 („Berichtsvorlagen anpassbar“) auf demselben Modell.

## Folgen
- `packages/reports` hängt nur von core ab; render bekommt `buildReportPageDisplayList`; io bekommt PDF/CSV.
- Keine Migration für Berichte in M5 außer den Einstellungen (in Migration 6).
- M6 ergänzt Berichtsarten (Stückliste usw.) als weitere `ReportKind`s und Berichtsseiten; M9 nutzt denselben PDF-Writer für Schaltplanseiten und Lesezeichenbaum.

Hinweis (M12): „Nie umbrechen“ gilt nicht mehr für stark gestauchte Zellen (ADR 0077).
