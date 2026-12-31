---
menu: edit.createMacro, insert.macro
features:
  - Makros und Fensterschablonen
  - Makros umbenennen, verschieben und bearbeiten
---
# Makros

Ein Makro ist ein gespeicherter Schaltungsteil, etwa ein Motorabgang, den Sie mit neuen Kennzeichen wieder einfügen.

## Speichern

1. Objekte auf einer Seite wählen.
2. `Bearbeiten › Als Makro speichern …`.
3. Name, Ordner und Beschreibung eingeben. Haken Sie Werte an, die beim Einfügen abgefragt werden (etwa Querschnitt oder Text) und legen Sie bei Bedarf Wertesätze an.

## Einfügen

1. `Einfügen › Makro …` (`Strg+M`).
2. Makro wählen, `Weiter`, Werte und Ziele prüfen, `Platzieren` und auf das Blatt klicken. Jeder weitere Klick fügt noch einmal ein, `Esc` beendet.

![Die Makroauswahl](../bilder/makros-bibliothek.png)

Kommt ein Makro an ein vorhandenes Betriebsmittel, dessen Artikel [Funktionen](08-artikel-stueckliste.md#funktionen-eines-artikels) hat, bekommen seine Kontakte die freien Bezeichnungen dieses Artikels. Zugeordnete Artikel und ihre Funktionen speichert das Makro mit.

## Angaben ändern

Name, Ordner und Werte eines Makros ändern Sie, ohne die Zeichnung zu öffnen.

1. `Einfügen › Makro …` (`Strg+M`) und das Makro wählen.
2. `Angaben bearbeiten …`.
3. Ändern Sie `Name`, `Ordner`, `Beschreibung`, `Stichwörter` (durch Komma getrennt), die Namen und Vorgabewerte der `Abfragen` und die `Wertesätze`. Eine Abfrage entfernen Sie mit dem Kreuz in ihrer Zeile.
4. `Angaben speichern`.

Das Verschieben in einen anderen Ordner geht über das Feld `Ordner`.

## Zeichnung eines Makros bearbeiten

1. `Einfügen › Makro …`, das Makro wählen, `Zeichnung bearbeiten`.
2. Es öffnet sich das Fenster `Makro bearbeiten`: links die Symbole, rechts die Eigenschaften. Es ist eine eigene Zeichenfläche. **Ihr Projekt bleibt dabei unverändert.**
3. Ändern Sie die Zeichnung wie eine Seite. Platzhalter stehen als `{{Name}}` in den Texten; lassen Sie die Klammern stehen.
4. Speichern Sie mit `In das Makro speichern` oder `Strg+S` und bestätigen Sie mit `Ersetzen`. Die alte Fassung liegt danach im Papierkorb.
5. Schließen Sie mit `Schließen`. Bei ungespeicherten Änderungen fragt das Programm: `Verwerfen` oder `Weiter bearbeiten`.

![Ein Makro in der Werkstatt](../bilder/makro-werkstatt.png)

- In diesem Fenster gibt es keine Seiten, Berichte, Artikelzuordnung und keine neuen Bilder. Die Zwischenablage gilt nur dort.
- Löschen Sie ein Objekt, an dem eine Abfrage hängt, nennt das Feld `Hinweise`, dass die Zuordnung entfällt.
- **Zwischenstand:** Nach jeder Änderung wird im Hintergrund ein Zwischenstand gesichert, etwa nach einem Absturz oder wenn Sie das Projekt schließen. Beim nächsten `Zeichnung bearbeiten` fragt das Programm: `Weiterbearbeiten`, `Schließen` (bleibt erhalten) oder `Zwischenstand verwerfen`. Von selbst wird nichts übernommen.
- Wurde die Makrodatei inzwischen geändert, wählen Sie `Ersetzen` oder `Als neues Makro speichern`.

## Weitergeben

Makros sind eigene Dateien; `Importieren …` und `Exportieren …` geben sie weiter. Ein späteres Ändern eines Makros ändert keine schon eingefügte Schaltung. Ein Makro umfasst eine Seite, Leitungsnummern bleiben leer.

Makros mit Bildern öffnet Fassung 0.14.0 und älter nicht. Makros ohne Bilder bleiben austauschbar. Siehe [PC und Laptop zusammen aktualisieren](20-installation-stoerungen.md#pc-und-laptop-zusammen-aktualisieren).
