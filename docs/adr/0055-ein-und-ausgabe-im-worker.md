# ADR 0055 – Ein- und Ausgabe im Worker

Status: angenommen (M9-Planung, 2026-12-22)

## Kontext
PDF-Erzeugung (Review M5 N8) und das Parsen von Importdateien (Review M6 N5) laufen synchron in Main und halten Fenster und Menü an. Importdateien sind nicht vertrauenswürdig.

## Entscheidung
- **Ein `worker_threads`-Worker**, gestartet bei Bedarf, beendet nach einer Minute Ruhe. Er enthält io, core und das SVG-Backend aus render.
- `utilityProcess` wäre ein eigener Prozess und besser abgeschottet, kopiert aber jede Nutzlast zwischen Prozessen und startet langsamer. Die Leser führen keinen Inhalt aus; die Speichergrenze des Workers und ein Zeitlimit genügen gegen übergroße Dateien. Der Wechsel bliebe hinter `IoWorkerClient` verborgen.
- **Der Worker rechnet nur.** Dialoge, Pfade, Dateizugriff und Größenprüfung per `stat` bleiben in Main.
- **Ergebnis-Bytes werden übertragen**, nicht kopiert (`transferList`). Schriftbytes werden kopiert, damit der Zwischenspeicher in Main gültig bleibt.
- **Umgestellt werden** auch die vorhandenen Wege: `report:export-pdf`, `plc:import`, Artikelimport (nur das Lesen; Zuordnung und Stamm bleiben in Main). Die CSV-Ausgabe und kleine JSON-Dateien bleiben in Main.
- **Gesamtgrenze für Zellen:** `TabularImportLimits.maxCells` 2 000 000 je Datei.
- Absturz, Speichergrenze oder Zeitlimit ergeben eine Fehlermeldung; die App läuft weiter und startet beim nächsten Auftrag einen neuen Worker.

## Folgen
- Die Übergabe großer Tabellen aus dem Worker kostet Main weiterhin Zeit; T5 misst sie.
- Berichtsberechnung im Renderer und SQLite in Main bleiben, wo sie sind (M12).

## Nachtrag M11 T7 (2026-12-23): weitere Worker für die Makroliste

Beim ersten Auflisten der Makrobibliothek prüft Main jede Datei vollständig. Sind mehr als 32 Dateien neu, laufen dafür bis zu vier Worker nebeneinander, sie enden nach 2 s ohne Arbeit. Alle übrigen Aufträge bleiben bei dem einen Worker.

- Zurück kommt nur die Zusammenfassung (`summarizeMacro`), nicht das ganze Makro.
- Gemessen mit 1 000 Makros zu je 100 kB nach Programmstart: 0,66 bis 1,07 s statt 1,7 bis 2,4 s. Direkt nach dem Schreiben so vieler Dateien dauert es 1,5 bis 2,5 s, das Ziel von 1,5 s gilt deshalb für den ersten Aufruf nach dem Programmstart.

Hinweis (M12): Für das Ablegen eines Stands liest der Worker die Arbeitskopie selbst (ADR 0076).
