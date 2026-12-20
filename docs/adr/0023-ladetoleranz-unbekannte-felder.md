# ADR 0023 – Ladetoleranz für unbekannte Felder in Austauschdateien

Status: angenommen (M3, 2026-12-20) – erledigt den offenen Punkt aus STATUS.md („Neue optionale Felder in Symboldefinitionen werden von älteren Programmständen als `unknownField` abgelehnt“).

## Kontext
Die core-Validatoren lehnen unbekannte Felder ab (`unknownField`). Für Projektdateien ist das richtig: eine neuere Schemaversion blockiert vorher mit `SCHEMA_TOO_NEW` (ADR 0006), unbekannte Felder können nicht vorkommen. Für **Austauschdateien** (`*.ecadlib.json`, `*.ecadframe.json`, ab M3 `*.ecadnet.json`), die zwischen Programmständen weitergegeben werden, führt jede additive Erweiterung (M2 `contactKind`, M3 `bridgedConnections`/`potentialPaths`) dazu, dass ältere Programme die ganze Datei ablehnen. ADR 0010 (Nachtrag) verlangt, Verschärfungen nur ladetolerant einzuführen.

## Entscheidung
- Validatoren für Austauschformate erhalten den Modus `unknownFields: 'reject' | 'strip'`.
  - **`strip`** beim **Import** von Austauschdateien: unbekannte Felder werden entfernt, die Datei wird angenommen, wenn der Rest gültig ist; die Liste der entfernten Pfade wird als Warnung zurückgegeben und protokolliert (UI zeigt „Einige Angaben aus einer neueren Version wurden ignoriert“).
  - **`reject`** überall sonst: Schreiben ins Projekt (`validateChangeSet`), Laden der Projektdatei, Bibliothekstest im Repo, Export.
- Unbekannte **Werte** bekannter Felder (z. B. eine neue `FunctionKind`) bleiben ein Fehler; dafür gibt es keine sichere Ersatzbedeutung.
- Eine neue `formatVersion` bleibt der Weg für nicht additive Änderungen; Dateien mit höherer Version werden weiterhin abgelehnt.
- Umsetzung in M3 (T1a): Symbolbibliothek (`validateSymbolLibraryFile`) und Schriftfeldvorlagen; neue Formate (Netzliste) folgen der Regel von Anfang an.

## Folgen
- Ab dieser Version können ältere Programmstände neuere Bibliotheken mit additiven Feldern lesen (die Felder gehen beim Import verloren, was dokumentiert ist). Programmstände vor M3 profitieren nicht mehr davon.
- Additive Felder in Austauschformaten müssen so gewählt sein, dass ihr Fehlen eine sinnvolle Standardbedeutung hat (bei `bridgedConnections`/`potentialPaths` gegeben: Standard aus rules/).
