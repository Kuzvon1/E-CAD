---
menu: help.openLogs, help.diagnostics, help.licenses, help.about
features:
  - Projektdatei (.ecad, SQLite, Migrationen)
---

# Installation, Aktualisierung, Sicherung, Störungen

## Installieren (Windows)

1. Starten Sie die Installationsdatei. Es gibt keine Rückfragen und keine Ordnerwahl. Administratorrechte sind nicht nötig; installiert wird für den angemeldeten Benutzer nach `%LOCALAPPDATA%\Programs\ecad-studio`. Danach startet das Programm selbst.
2. Das Programm ist nicht digital signiert. Bei einer aus dem Internet geladenen Datei kann Windows „Der Computer wurde durch Windows geschützt“ melden: `Weitere Informationen`, dann `Trotzdem ausführen`. Ist „Smart App Control“ aktiv, kann Windows den Start ganz verweigern.
3. Danach gibt es Einträge im Startmenü und auf dem Desktop; `.ecad`-Dateien öffnen sich mit ECAD Studio.

Für Linux und macOS gibt es keine geprüfte Fassung.

## Aktualisieren und deinstallieren

**Speichern und schließen Sie ECAD Studio vor dem Installieren.** Läuft es noch, fragt der Installer, ob er es schließen darf, und beendet es dann ohne Rückfrage zu ungespeicherten Änderungen. Diese gibt es danach nur noch über die Wiederherstellung.

Neue Fassungen installieren Sie von Hand mit der neuen Installationsdatei. Projekte, Einstellungen, Makros, Plugins und Artikelstamm bleiben. Das Programm sucht nicht selbst nach Neuem und greift nicht auf das Netz zu. Sicherheitsverbesserungen erreichen Sie also nur durch eine neue Fassung.

### PC und Laptop zusammen aktualisieren

**Fassung 0.13.0 und ältere öffnen nicht, was diese Fassung speichert.** Arbeiten Sie an mehreren Rechnern, dann installieren Sie die neue Fassung überall, bevor Sie Dateien austauschen. Das betrifft:

| Datei             | Wann sie umgestellt wird                       | Alter Stand                                    |
| ----------------- | ---------------------------------------------- | ---------------------------------------------- |
| Projekt (`.ecad`) | beim ersten Speichern mit der neuen Fassung    | Sicherung `<Name>.v<Zahl>-backup.ecad` daneben |
| Artikelstamm      | schon beim ersten Öffnen mit der neuen Fassung | Sicherung `<Dateiname>.bak-v1` daneben         |
| Makros            | nur neu gespeicherte                           | ältere Makros bleiben, wie sie sind            |
| JSON-Ordner       | beim Exportieren                               | –                                              |

- Die neue Fassung liest alle älteren Dateien. Dabei geht nichts verloren.
- Die alte Fassung lehnt eine neue Datei ab und ändert sie nicht. Beim Artikelstamm spricht sie dabei irrtümlich von einem „Projekt“. Gemeint ist der Stamm.
- Liegt der Artikelstamm auf einem gemeinsamen Laufwerk, gilt das für alle, die ihn benutzen.
- Wer zur alten Fassung zurück muss, arbeitet mit den Sicherungen weiter. Änderungen aus der neuen Fassung fehlen darin.

Deinstallieren: in den Windows-Einstellungen unter Apps. Ihre Daten im Ordner `%APPDATA%\ECAD Studio` bleiben erhalten.

## Sichern

- Ihre Projekte sind die `.ecad`-Dateien; sichern Sie sie wie andere Dokumente.
- Makros, Plugins, Einstellungen und der Standardartikelstamm liegen in `%APPDATA%\ECAD Studio`. Einen selbst angelegten Artikelstamm sichern Sie zusätzlich.

## Nach einem Absturz

Jede Änderung wird sofort in eine Arbeitskopie geschrieben; die Projektdatei ändert sich erst beim Speichern. Beim nächsten Start bietet das Programm an: `Wiederherstellen`, `Später` oder `Verwerfen` (mit Rückfrage). `Später` und `Esc` löschen zunächst nichts. **Ab dem ersten `Später` wird der Stand 14 Tage aufgehoben und danach ohne weitere Frage gelöscht**; der Dialog nennt das Datum. Ein erneutes `Später` verlängert die Frist nicht. Nach dem Wiederherstellen prüfen Sie den Stand und speichern. Rückgängig-Schritte von vorher sind weg.

Stürzt nur das Fenster ab, wählen Sie `Neu laden` oder `Beenden`.

## Fehler melden

- `Hilfe › Protokollordner öffnen` zeigt die Protokolle.
- `Hilfe › Diagnosepaket speichern …` zeigt den Inhalt zur Prüfung und speichert ihn als Datei. Er enthält keine Projektinhalte, Namen oder Dateipfade und wird nirgendwohin gesendet.
- `Hilfe › Lizenzen …` und `Hilfe › Über ECAD Studio …` nennen Lizenzen und Version.

## Häufige Meldungen

- „Das Projekt wurde mit einer neueren Programmversion erstellt“: neuere Fassung installieren.
- „Der Artikelstamm wurde mit einer neueren Programmversion erstellt“ und „Das Makro stammt aus einer neueren Programmversion“: ebenso. Die Datei wurde nicht verändert.
- „Auf die Datei kann nicht zugegriffen werden“: Schreibschutz oder ein anderes Programm prüfen.
- „Die Datei wurde seit dem Öffnen von außen verändert“: Speichern Sie unter neuem Namen und vergleichen Sie.
