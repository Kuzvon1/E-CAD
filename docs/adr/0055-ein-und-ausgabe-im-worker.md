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
