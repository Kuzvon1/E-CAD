---
menu: tools.managePlc, tools.exportPlc, tools.importPlc, edit.assignPlcChannel
features:
  - SPS-Racks, Karten, Kanäle
  - E/A-Adressierung und Symbolik
  - SPS-Belegungsliste, Export
  - Busteilnehmer, Topologie-Übersicht
---

# SPS und Bus

## Hardware anlegen

1. `Extras › SPS und Bus …`, Reiter `Hardware`.
2. `Neue Baugruppe …`: Vorlage wählen (etwa Digitaleingabe 16 × 24 V DC), Station, Rack und Steckplatz, Startbyte für Adressen. Die Kanäle erhalten fortlaufende Adressen.
3. Je Kanal Symbolname, Kommentar und Adresse bearbeiten; `Eingabe` übernimmt und springt in die nächste Zeile.

Die Schreibweise der Adressen (`E0.0`, `I0.0` oder `%IX0.0`) wählen Sie in den Projekteigenschaften.

![Das Fenster SPS und Bus mit Kanaltabelle](../bilder/sps-fenster.png)

## Kanäle zeichnen und zuordnen

Setzen Sie ein Symbol aus der Kategorie `SPS-Kanäle`, zum Beispiel `Digitaleingang, 1 Kanal`; das Programm fragt nach Baugruppe und Kanal. Passt die Signalart nicht zum Kanal, bleibt `Platzieren` gesperrt. Ein gesetztes Symbol ordnen Sie mit `Bearbeiten › SPS-Kanal zuordnen …` zu. Jeder Kanal zeigt das Gerät, mit dem er verdrahtet ist; „nicht verdrahtet“ heißt, es fehlt die Leitung.

## Bus

Im Reiter `Netzwerke`: `Neues Netzwerk`, Protokoll angeben, Betriebsmittel als Teilnehmer mit Adresse hinzufügen. Eine gezeichnete Topologie gibt es nicht.

## Austausch

`Extras › SPS-Belegung exportieren …` schreibt CSV (eine Zeile je Kanal) oder AutomationML. `Extras › SPS-Belegung importieren …` liest sie wieder ein, mit Vorschau. Der Import löscht nie etwas. Der Datenaustausch mit einem bestimmten SPS-Programm ist nicht erprobt.

Die SPS-Belegungsliste, Adressübersicht und Busteilnehmer sind [Berichte](09-berichte.md).
