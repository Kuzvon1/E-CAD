# ADR 0069 – Plugin-API: flache Daten, feste Liste von Änderungen, Skripte über denselben Weg

Status: angenommen (M11-Planung, 2026-12-23; Schnittstelle Version 1 vom Anwender zu bestätigen)

## Kontext
Was Plugins benutzen, lässt sich später kaum ändern. ChangeSets oder Modellentitäten nach außen zu geben, würde das innere Modell einfrieren und die Fachregeln der Befehle umgehen.

## Entscheidung
- **Lesen** über flache Datensätze (Seite, Betriebsmittel, Leitung, Text, Verbindung) in üblichen Einheiten, nicht über Modellentitäten.
- **Ändern** über acht Operationen (`PluginOperation`). Core übersetzt sie in vorhandene Commands und fasst einen Aufruf `edit` zu **einem** Command zusammen: alles oder nichts, ein Schritt für „Rückgängig“. Er läuft durch `DocumentAdapter.execute`, also durch Freigabesperre und Dokumentprüfung. Bei gesperrter Revision bekommt das Plugin `Locked`; die Rückfrage „Neue Revision?“ erscheint dafür nicht.
- **`insertMacro`** ist der Weg, Schaltungen zu erzeugen. Einzelne Symbole und Leitungen zu setzen, ist nicht enthalten: Ein Generator müsste sonst Routing und Klemmenlogik nachbauen.
- **Zwei Rechte:** Projekt lesen, Projekt ändern. Fenster (Meldung, Tabelle, Formular) baut die App aus reinem Text.
- **Verteilung:** Ordner mit `plugin.json` und einer Datei `main.js`. Kein Archiv, kein Verzeichnisdienst, keine Nachinstallation aus dem Netz.
- **Typdatei** `ecad-plugin.d.ts`, erzeugt aus dem Contract `pluginApi.ts`, mit eigener Version (SemVer, Start 1.0.0). Die App speichert sie auf Wunsch. Plugins in TypeScript übersetzt der Autor selbst.
- **Skripte** sind kleine JavaScript-Texte des Anwenders in `<userData>/scripts/`, dieselbe API und Sandbox, Rechte je Skript, Vorgabe nur lesen. Sie liegen nie in der Projektdatei: Eine fremde `.ecad` darf keinen Code mitbringen.
- **Eigene Prüfungen** (Beziehungen zwischen Objekten, offen seit M10) gibt ein Plugin über `showTable` mit Sprung aus. In die Regelprüfung selbst klinkt es sich nicht ein, denn deren Ergebnis soll auf jedem Rechner gleich sein.

## Folgen
- Neue Datensätze und Operationen sind additiv (Nebenversion). Umbenennen verlangt Version 2 und eine Übergangszeit.
- Kein Dateizugriff: Eigene Exporte gehen nur über die Tabelle und „Als CSV speichern“.
- Netzzugriff ist nicht vorgesehen, auch nicht mit Zustimmung (Offline-first).
