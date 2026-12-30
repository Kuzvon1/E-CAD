---
menu: edit.createMacro, insert.macro
features:
  - Makros und Fensterschablonen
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

Makros, die Sie mit dieser Fassung speichern, öffnet Fassung 0.13.0 nicht. Ältere Makros lassen sich hier weiter benutzen. Siehe [PC und Laptop zusammen aktualisieren](20-installation-stoerungen.md#pc-und-laptop-zusammen-aktualisieren).

Makros sind eigene Dateien; `Importieren …` und `Exportieren …` geben sie weiter. Ein späteres Ändern eines Makros ändert keine Zeichnung. Vorhandene Makros lassen sich nicht bearbeiten, nur neu speichern. Ein Makro umfasst eine Seite, Leitungsnummern bleiben leer.
