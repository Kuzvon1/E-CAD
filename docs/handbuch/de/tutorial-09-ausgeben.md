---
menu:
features:
---
# Tutorial 9: PDF, Druck und Revision

## 1. Alles als PDF

1. Wählen Sie `Datei › Exportieren › Projekt als PDF …` und geben Sie einen Namen an, zum Beispiel `Foerderband.pdf`.
2. Erwartet: Unten steht „Export fertig.“
3. Öffnen Sie die Datei. Links finden Sie Lesezeichen für alle Seiten. Klicken Sie im Inhaltsverzeichnis auf eine Seite oder im Plan auf einen Querverweis wie `/2.2`. Das PDF springt zum Ziel.

## 2. Drucken

1. Öffnen Sie eine Seite und wählen Sie `Datei › Drucken …` (`Strg+P`).
2. Wählen Sie `Aktuelle Seite`, `Ausgewählte Seiten` oder `Alle Seiten`.
3. Die Seiten haben das Format A3. Haben Sie nur A4 im Drucker, wählen Sie `An das Papier anpassen (nur verkleinern)` und das Papier `A4`.
4. Die Vorschau zeigt, was herauskommt. Mit `Drucken` geht es an den Drucker, mit `Abbrechen` passiert nichts.

Brauchen Sie den Aufbauplan maßstäblich, dann lassen Sie `Wirkliche Größe` stehen und [messen einmal nach](12-import-export.md#maßstab-prüfen).

## 3. Einen Stand freigeben

Geben Sie Pläne aus der Hand, halten Sie den Stand fest. Später sehen Sie genau, was sich seitdem geändert hat.

1. Wählen Sie `Extras › Revisionen …` und `Neue Revision beginnen …`.
2. Lassen Sie den Index `A` stehen, tragen Sie als `Anlass` `Erstausgabe` ein und einen Namen. Klicken Sie auf `Beginnen`.
3. Klicken Sie auf `Freigeben …`. Das Fenster nennt offene Fehler und die betroffenen Seiten. Bestätigen Sie mit `Freigeben`.
4. Erwartet: In der Statuszeile steht „Revision A: freigegeben“.

Das Projekt ist jetzt gegen Änderungen geschützt. Sobald Sie etwas ändern, fragt das Programm, ob Sie eine neue Revision beginnen möchten. Das probieren Sie im letzten Teil aus.

![Die freigegebene Revision](../bilder/tutorial-revision.png)

Speichern Sie mit `Strg+S`. Erst dann ist die Freigabe in der Projektdatei.

## 4. Sichern

Ihr ganzes Projekt ist die eine Datei `Foerderband.ecad`. Kopieren Sie sie regelmäßig an einen zweiten Ort. Der Artikelstamm und Ihre Makros liegen getrennt davon, siehe [Sichern](20-installation-stoerungen.md#sichern).

Mehr dazu: [Import und Export](12-import-export.md) und [Revisionen](14-revisionen.md). Weiter mit [Teil 10: Wiederverwenden](tutorial-10-wiederverwenden.md).
