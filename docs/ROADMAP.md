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

Die Meilensteine M13 bis M15 sind der Auftrag des Anwenders vom 2026-12-29. Einzelheiten, Stand im Code und Entscheidungen für den Anwender: `docs/plans/M13-M15-VORGABE.md`. Die Reihenfolge ist Absicht: M13 lässt das Dateiformat unberührt, M14 ändert es, bevor viele echte Projekte entstehen.

## M13 – Zeichnen ohne Handarbeit ✅ (2026-12-30)
Ziel: Kontakte nummerieren, Texte schieben und Symbole in Leitungen setzen, ohne Handarbeit. Dateiformat bleibt bei Stand 11.
- Kontakte automatisch nummerieren: nächste freie Ordnungsziffer am Gerät, Funktionsziffer bleibt
- Texte mit der Maus verschieben (Kennzeichen, Funktionstext, Querverweis, Kontaktspiegel, Leitungsnummer, Verbinder), zurücksetzbar
- Symbol in eine Leitung setzen, auch mehrpolig; `Löschen und Leitung schließen`
- Fluchtende freie Anschlüsse beim Platzieren automatisch verbinden, abschaltbar
- Mit `Bild auf` und `Bild ab` durch die Seiten blättern
- Einträge mit Schwere 1 aus `docs/PROBEPROJEKT.md` (Probeprojekt des Anwenders), falls vorhanden
- **Abnahme:**
  - A1 Kontakte: alle Zeilen der Zähltabelle (Vorgabe 13.1) als Test; ein Schütz mit drei Schließern und zwei Öffnern ohne Handeingabe, `Projekt prüfen` meldet keine doppelte Anschlussbezeichnung
  - A2 Texte: Kennzeichen und Kontaktspiegel liegen nach Verschieben, Speichern, Öffnen und im PDF gleich
  - A3 Einsetzen: dreipoliges Symbol auf drei Leitungen, Netzliste bytegleich mit einer von Hand erstellten Datei, ein Undo stellt den alten Stand her
  - A4 Verbinden: Selbsthaltung aus dem Handbuch, der senkrechte Strang entsteht ohne Leitungswerkzeug, Netzliste gleich der von Hand gezeichneten Fassung
  - A5 Bestand: v1- bis v11-Projekte öffnen unverändert, vorhandene Golden-Tests bleiben ohne neue Vorlagen grün
  - A6 Tempo: Vorschau auf der Seite mit 2 000 Symbolen und 3 000 Leitungen im bestehenden Budget für einen Schritt beim Ziehen

## M14 – Artikel mit Funktionen
Ziel: Artikel kennen ihre Kontakte, Anschlüsse und Symbole. Dateiformat Stand 12, Artikelstamm Stand 2.
- Funktionen am Artikel (Funktionsart, Kontaktart, Anschlussbezeichnungen, Haupt-/Hilfsstrom, bevorzugtes Symbol)
- Eingabe über Editor, neutrale Vorlagen, Anwenden auf mehrere Artikel und Importspalte „Funktionen“ (CSV, XLSX)
- Gerät aus dem Artikel einfügen, freie Funktionen aus der Liste auf das Blatt ziehen
- Kontakte aus dem Vorrat des Artikels, mehrere Artikel an einem Gerät zählen zusammen
- Freie Kontakte im Kontaktspiegel (Projekteinstellung), vier neue Prüfregeln
- Artikel vorschlagen und tauschen, mit Vorschau
- Nur wenn das Übrige fertig ist: Klemmentyp mit Funktion je Ebene, Wahlschalter mit gemischten Kontakten
- Migration 12, additiv, mit Umsetzschritten für JSON-Ordner, Revisionsstände und Makrodateien
- **Abnahme:**
  - B1 Durchlauf: aus der Vorlage „Schütz 3-polig mit 1 S + 1 Ö“ ein Gerät einfügen und alle Kontakte setzen; Anschlussnamen, Querverweise, Kontaktspiegel und Stückliste stimmen ohne Handeingabe
  - B2 Hilfskontaktblock: zweiter Artikel mit 2 S ergibt genau zwei weitere freie Schließer, der dritte zusätzliche löst die Warnung aus
  - B3 Prüfung: je Regel ein Fall, der meldet, und einer, der still bleibt
  - B4 Import: 1 000 Artikel samt Funktionen, gute Zeilen kommen an, jede fehlerhafte wird genannt
  - B5 Vorschlag: Reihenfolge bei fünf Testartikeln wie von Hand erwartet
  - B6 Bestand: Projekte, Makros und Stammdateien aus M12 öffnen verlustfrei; ein Projekt ohne Funktionen sieht pixelgleich aus und meldet nichts Neues
  - B7 Tempo: Budgets des Lasttests aus M12 gelten weiter, mit Funktionen an allen Geräten

## M15 – Ausgabe, Vorlagen, Bibliotheken
Ziel: Drucken, PDF mit Sprüngen, Schriftfeld-Editor, dauerhafte Bibliotheken. Dateiformat Stand 13 (wegen der Bilder).
- Drucken mit Vorschau (Seite, Auswahl, ganzes Projekt), wirkliche Größe oder an Papier angepasst
- Anklickbare Verweise im PDF, nur innerhalb der Datei
- Schriftfeld-Editor mit Feldquellen, Strompfaden und Feldeinteilung
- Firmenlogo und Bilder (PNG, JPEG) in Vorlagen und auf Seiten; Migration 13, additiv
- Importierte Symbolbibliotheken bleiben nach dem Neustart erhalten, eigene Bibliotheken
- Makros umbenennen, verschieben und bearbeiten
- Mehrere Seiten in Reitern offen
- **Abnahme:**
  - C1 Drucken: Aufbauplan in wirklicher Größe; Druckdatei automatisch geprüft, auf Papier 100 mm mit höchstens 1 mm Abweichung (misst der Anwender)
  - C2 Sprünge: Kontakt und Spule in beide Richtungen, beide Seiten einer Unterbrechungsstelle und das Inhaltsverzeichnis führen an die richtige Stelle
  - C3 Schriftfeld: Vorlage kopieren, Logo einsetzen, auf 10 Strompfade stellen und zuweisen, ohne JSON zu öffnen; Querverweise nennen die neuen Pfade
  - C4 Bibliothek: nach Import und Neustart vorhanden; mit einer beschädigten Datei startet das Programm mit Hinweis
  - C5 Bilder: zehn Seiten mit demselben Logo vergrößern Projekt und PDF nur um ein Bild; zu große und manipulierte Dateien werden abgelehnt
  - C6 Großes Projekt: Projekt-PDF des Lasttests mit rund 8 500 Blättern entsteht auch mit Sprüngen, Dauer in STATUS.md
