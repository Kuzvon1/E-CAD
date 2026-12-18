# Architektur (Startversion, vom architect-Agent weiterzuführen)

## Schichten
```
apps/desktop (Electron main + React renderer)
   │  nutzt
   ▼
packages/render ─── packages/reports ─── packages/io
   │                    │                   │
   └──────────── packages/core ◄───────────┘
                        │
                  packages/db (SQLite)       packages/symbols (JSON/SVG)
```
Regel: Abhängigkeiten zeigen nur nach unten/zum Kern. `core` kennt weder UI noch Datenbank noch Dateisystem.

## Domänenmodell (Kern)
- `Project` → `Structure` (Anlage =, Ort +, Funktion) → `Page` → `PageObject` (Symbolinstanz, Leitung, Grafik, Text)
- `Device` (Betriebsmittel, BMK, Artikelreferenz) 1:n `SymbolInstance` (Darstellung auf Seiten)
- `Terminal`/`Connector`/`Cable`/`Core` (Adern), `Net` (Potenzial, aus Leitungen + Verbindern berechnet)
- `Article` (Artikelstamm), `Plc`/`Module`/`Channel`
- `CrossReference` ist abgeleitet (nicht gespeichert), wird bei Änderungen inkrementell neu berechnet
- Alle Änderungen laufen über `Command`s (Undo/Redo, Revisionsverfolgung, später Sync)

## Persistenz
- `.ecad` = SQLite-Datei, Tabellen pro Entität, `schema_version`, Migrationen als SQL+TS
- Export als deterministische JSON-Ordnerstruktur (eine Datei pro Seite) für Git-Diffs

## Rendering
- Szene aus `core` → Renderer erzeugt Zeichenbefehle → Canvas 2D (Start), WebGL bei Bedarf
- Gleiche Zeichenbefehle speisen PDF-Export (Vektor), damit Bildschirm und Druck identisch sind

## Berechnungen
- Netzliste, Querverweise, Regelprüfung: reine Funktionen auf einem Modellschnappschuss, in Worker ausführbar
- Inkrementell: Änderungsmenge → betroffene Netze/Querverweise neu berechnen

## Offene Entscheidungen (ADR nötig)
- Renderer: Canvas 2D vs. WebGL/PixiJS
- Mehrbenutzer: Sperrmodell vs. Merge
- Plugin-Sandbox
