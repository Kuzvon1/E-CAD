# Roadmap

Jeder Meilenstein hat Abnahmekriterien. Fertig heißt: alle Kriterien erfüllt, Tests grün, FEATURES.md und STATUS.md aktualisiert.

## M0 – Fundament ✅ (2026-12-18)
- Monorepo (pnpm), TS strict, ESLint, Prettier, Vitest, Playwright, CI-Skript lokal (`pnpm run ci`; `pnpm ci` ist ein pnpm-Builtin)
- Electron-Shell mit leerem Fenster, i18n-Gerüst (de/en), Logging
- Projektdatei `.ecad` (SQLite) anlegen, öffnen, speichern, Migrationsframework
- **Abnahme:** `pnpm dev` startet die App, Neu/Öffnen/Speichern funktioniert, Migrationstest vorhanden

## M1 – Projekt, Seiten, Zeichenkern ✅ (2026-12-19)
- Projektstruktur: Anlage / Aufstellungsort / Funktionszuordnung (=, +, -), Seitenbaum, Seitentypen (Schaltplan, Deckblatt, Übersicht)
- Seitenformate A4–A0, Zeichnungsrahmen/Schriftfeld (Vorlagen, Platzhalter-Felder)
- Canvas-Renderer: Zoom, Pan, Raster, Fang, Auswahl, Undo/Redo (Command-Pattern), Layer
- Grafikprimitive: Linie, Polylinie, Rechteck, Kreis, Bogen, Text, Bemaßung
- **Abnahme:** Seite zeichnen, speichern, neu laden, identisches Bild (Golden-Test); Undo/Redo-Tests; 10 000 Objekte flüssig (>30 fps)

## M2 – Symbole und Betriebsmittel ✅ (2026-12-20)
- Symbolformat (JSON+SVG) mit Anschlusspunkten, Varianten (0/90/180/270, gespiegelt)
- Symbolbibliothek IEC 60617: Schalter, Taster, Schütz, Relais, Sicherung, LS-Schalter, Motor, Trafo, Klemme, Lampe, Sensorik, SPS-Kanäle (mind. 150 Symbole)
- Symbol-Editor (eigene Symbole zeichnen, Anschlusspunkte setzen)
- Betriebsmittel-Modell: Device mit BMK (IEC 81346), mehrere Symbole pro Device, Zuordnung Hauptsymbol/Kontakte
- **Abnahme:** Symbol platzieren, drehen, BMK vergeben, Eigenschaften-Dialog; Symbolbibliothek lädt validiert (Schema-Test)

## M3 – Leitungen und Potenziale ✅ (2026-12-20)
- Leitungsziehen mit Auto-Routing, Knoten, Abzweige, Anschlusspunktfang
- Potenzialverfolgung über Seiten (Sprungmarken, Potenzialverbinder), Netzliste
- Leitungsattribute: Querschnitt, Farbe, Leitungsnummer, automatische Nummerierung
- Regelprüfung (Basis): offene Anschlüsse, Kurzschluss zwischen Potenzialen, Doppel-BMK
- **Abnahme:** Netzliste eines Beispielprojekts (Motorstarter mit Schütz, Überlast, Steuerstromkreis) stimmt gegen erwartetes JSON

## M4 – Querverweise und Pfade ✅ (2026-12-20)
- Strompfade, Pfadraster, Pfadnummern
- Automatische Querverweise: Spule ↔ Kontakte (Schließer, Öffner, Wechsler), Anzeige am Symbol, Navigation per Klick
- Mehrteilige Betriebsmittel (Hauptstrom, Steuerstrom), Kontaktspiegel
- **Abnahme:** Spule auf Seite 3, Kontakte auf Seite 5/7: Querverweise werden live aktualisiert, Tests inkl. Löschen/Verschieben

## M5 – Klemmen, Stecker, Kabel ✅ (2026-12-21)
- Klemmenleisten (Reihenfolge, Brücken, Typen, Zubehör), Steckverbinder mit Pins
- Kabelverwaltung (Adern, Farben, Schirm), Kabeldefinition und -zuordnung
- Berichte: Klemmenplan, Kabelplan, Verbindungsliste
- **Abnahme:** Klemmenplan und Kabelplan des Beispielprojekts als Golden-Test, Export PDF und CSV

## M6 – Artikeldatenbank und Stückliste ✅ (2026-12-22)
- Artikelstamm (Hersteller, Typ, Bestellnummer, Preis, Maße, Datenblatt-Link, ECLASS-ID), Import aus CSV/XLSX
- Zuordnung Artikel ↔ Device, Zubehör/Mehrfachartikel, Varianten
- Berichte: Stückliste (gruppiert), Betriebsmittelliste, Inhaltsverzeichnis, Deckblatt
- **Abnahme:** Stückliste summiert korrekt, Berichte automatisch aktualisiert, Berichtsvorlagen anpassbar

## M7 – SPS und Buskomponenten ✅ (2026-12-22)
- SPS-Hardware (Racks, Karten, Kanäle), E/A-Adressierung (Siemens-/IEC-Stil), Symbolik
- SPS-Belegungsliste, Adressübersicht, Export (CSV, AutomationML)
- Sensor/Aktor-Zuordnung zu Kanälen mit Konsistenzprüfung
- **Abnahme:** Kanalbelegung wird beim Platzieren geprüft und ausgewertet; Export lässt sich wieder importieren (Roundtrip-Test)

## M8 – Schaltschrank-Aufbau (2D) ✅ (2026-12-22)
- Montageplatte, Hutschienen, Kabelkanäle, Bauteilplatzierung mit Maßen aus Artikelstamm
- Kollisions- und Platzprüfung, Kanalfüllgrad, Beschriftungsliste
- Verdrahtungsliste aus Schaltplan für die Montage
- **Abnahme:** Aufbauplan eines Beispielschranks mit Maßen als PDF, Kollisionstests grün

## M9 – Import/Export und Austausch ✅ (2026-12-23)
- PDF-Export (vektor, mit Seiten- und Bookmark-Struktur), DXF-Import/-Export, Bild-Export
- AutomationML/CAEX Import/Export, Excel-Roundtrip für Beschriftungen
- Git-freundliches JSON-Diff-Format des Projekts
- **Abnahme:** DXF-Roundtrip erhält Geometrie, PDF-Golden-Tests, JSON-Export deterministisch

## M10 – Qualität, Revisionen, Teamarbeit ✅ (2026-12-23, ohne Mehrbenutzer)
- Vollständige Regelprüfung (Design Rules, Norm-Checks, benutzerdefinierte Regeln)
- Revisionen und Änderungsverfolgung, Änderungsliste im Schriftfeld, Revisionsstände
- ~~Mehrbenutzer-Grundlage (Sperren pro Seite oder Merge über JSON-Format), Rechteverwaltung~~ zurückgestellt (Anwender, 2026-12-23; ADR 0061, 0062)
- Übersetzungsmanager (mehrsprachige Texte, Export/Import)
- **Abnahme:** Revisionsbericht stimmt, Regelprüfung meldet 20+ definierte Fehlerfälle korrekt

## M11 – Erweiterungen ✅ (2026-12-28)
- Makros und Fensterschablonen (wiederverwendbare Schaltungsteile mit Platzhaltern)
- Einzeiler/Übersichtsplan, Gebäudeautomation (KNX-Symbole)
- Fluidtechnik (Pneumatik/Hydraulik, ISO 1219), P&ID-Grundlage
- Plugin-API (TypeScript), Skripting
- **Abnahme:** Makro einfügen mit Auto-BMK, Plugin-Beispiel lauffähig

## M12 – Politur und Auslieferung ✅ (2026-12-29, Prüfung auf einem zweiten PC offen)
- Performance (Projekte mit 500+ Seiten), Barrierefreiheit, Tastaturkürzel, Handbuch
- Installer (Windows, Linux, macOS), Auto-Update-Konzept, Crash-Reporting (lokal)
- **Abnahme:** Installer läuft auf sauberem System, Lasttest bestanden, Handbuch vollständig
