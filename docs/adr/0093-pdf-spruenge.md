# ADR 0093 – Sprünge im PDF

Status: angenommen (M15-Planung, 2026-12-30; ergänzt ADR 0033 und 0051)

## Kontext
Querverweise, Inhaltsverzeichnis und Seitenangaben sollen anklickbar sein. `layoutCrossReferences` liefert die Klickflächen mit Ziel schon für den Doppelklick. In Berichten steht die Seitenangabe nur als Text; das Zielobjekt ist dort nicht mehr bekannt. Das Projekt-PDF des Lasttests hat rund 8 500 Blätter.

## Entscheidung
- **Verweise hängen an der Seite** (`PageDisplayList.links`), nicht am Zeichenbefehl: Fläche und Ziel (`pageId`, Punkt). Bildschirm, SVG, DXF und Druck übergehen sie. Adressen lassen sich mit den Typen nicht ausdrücken.
- **Gefüllt nur auf Verlangen** (`links: true`), damit vorhandene Display-Listen und Golden-Dateien gleich bleiben.
- **Schaltplan:** je `hitRegion` ein Verweis; freie Kontakte haben keine. Ist der Layer der Querverweise nicht druckbar, entstehen keine.
- **Berichte:** `ReportRow.targets` trägt je Zelle höchstens ein Ziel und läuft wie `values` durch Vorlage, Sortierung und Umbruch. Betroffen: Pfadangaben in Betriebsmittel-, Klemmen-, Verbindungs-, Kabel- und SPS-Listen sowie Kennzeichen und Blatt im Inhaltsverzeichnis. Der Vergleichsbericht steht in keinem Projekt-PDF und bekommt keine.
- **Ziel:** `[Seite /XYZ links oben 1.5]`, das Ziel liegt 40 mm vom linken und 30 mm vom oberen Rand. `/FitR` zeigte das Umfeld genauer, wird aber von einfachen Betrachtern übergangen. Ohne Punkt gilt `/Fit`.
- **Kein toter Verweis:** Der Schreiber kennt alle Seiten vorab (`pageIds`) und lässt Verweise ohne Zielseite weg. Main prüft, dass die Seiten in genau dieser Folge kommen.
- **Speicher:** Seitennummern im PDF sind damit beim Schreiben jeder Seite bekannt. Die Verweise einer Seite wandern sofort gepackt in einen Objektstrom (`/ObjStm`), dazu gehört ein Querverweisstrom statt der Tabelle. **Dateien ohne Verweise behalten Aufbau und Bytes.**

| 340 000 Verweise auf 8 500 Blättern (gerechnet, 2026-12-30) | Größe |
|---|---|
| einzelne Objekte | 51 MB |
| Objektströme je Seite | 10,6 MB, 0,9 s Packen |

## Folgen
- Objektströme gibt es seit PDF 1.5; der Prüfleser in den Tests muss sie verstehen.
- Reihenfolge fest, keine Zufallswerte: gleiche Eingabe, gleiche Bytes.
- Der Satz „keine anklickbaren Querverweise“ in ADR 0051 entfällt.
- Ein Betrachter kann die Vergrößerung übergehen, dann stimmt immer noch die Seite.

## Nachtrag Umsetzung (2026-12-31)
- Der **Kabelplan** hat keine Spalte mit Pfadangaben und bekommt deshalb keine Verweise.
- Verweise werden **erst beim Abschluss** der Datei gepackt, nicht sofort: Das Ziel braucht die Höhe der Zielseite, und die ist erst bekannt, wenn diese Seite geschrieben ist. Bis dahin bleiben je Verweis acht Zahlen im Speicher.
- Die Klickfläche in Berichten ist die ganze Zelle, nicht der enge Rahmen um den Text.
- Der PDF-Schreiber entpackt PNG selbst (`io/src/image/inflate.ts`), weil `io` keine Node-Schnittstellen benutzt.
