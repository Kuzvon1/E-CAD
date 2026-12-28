# ADR 0079 – Aktualisierung: von Hand, Konzept für später

Status: angenommen (M12-Planung, 2026-12-28); Konzept, nicht umgesetzt

## Kontext
Das Programm greift zur Laufzeit nicht auf das Netz zu (CLAUDE.md). Es gibt keinen Veröffentlichungsort und keine Signatur.

## Entscheidung
- **Jetzt:** Neue Fassung installieren heißt, den neuen Installer zu starten. Er ersetzt die alte Fassung; Projekte, Einstellungen, Makros, Plugins und Artikelstamm bleiben. Das Programm sucht nicht nach Neuem, und `electron-updater` kommt nicht ins Paket.
- **Später**, nur auf ausdrücklichen Wunsch des Anwenders und mit diesen Bedingungen:
  1. Signierter Installer. Ohne Signatur wäre ein automatischer Weg eine Einladung zum Unterschieben.
  2. Standardmäßig aus. Einschalten nennt Adresse und übertragene Daten (nur die Version).
  3. Erst fragen, dann laden, dann beim Beenden einspielen; nie bei ungespeicherten Änderungen.
  4. Eigene Netzfreigabe nur für diese Adresse in Main; Fenster und Sandboxen bleiben gesperrt.
  5. Rückweg: Der vorige Installer bleibt liegen. Ein neuer Dateistand wird vorher genannt, weil ältere Fassungen ihn nicht öffnen.

## Folgen
- Sicherheitsfehler in Electron erreichen den Anwender nur, wenn er selbst eine neue Fassung einspielt. Das steht im Handbuch.
