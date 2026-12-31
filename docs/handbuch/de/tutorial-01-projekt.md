---
menu:
features:
---
# Tutorial 1: Projekt anlegen

In diesem Tutorial bauen Sie einen vollständigen kleinen Plan: den Antrieb eines Förderbands. Am Ende haben Sie Hauptstrom, Steuerung, zwei SPS-Eingänge, Klemmen, Kabel, Schaltschrank, Stückliste und ein PDF. Sie brauchen kein Vorwissen über das Programm, nur Grundkenntnisse in Schaltplänen.

## So ist das Tutorial aufgebaut

| Teil | Inhalt |
| --- | --- |
| [1](tutorial-01-projekt.md) | Projekt, Anlage, Orte und Seiten |
| [2](tutorial-02-artikel.md) | Artikel anlegen und einlesen |
| [3](tutorial-03-hauptstrom.md) | Hauptstrom mit Motor und Netzteil |
| [4](tutorial-04-steuerung.md) | Steuerung mit Selbsthaltung |
| [5](tutorial-05-klemmen-kabel.md) | Klemmen und Motorkabel |
| [6](tutorial-06-sps.md) | SPS-Eingänge |
| [7](tutorial-07-schaltschrank.md) | Schaltschrank |
| [8](tutorial-08-pruefen-listen.md) | Nummerieren, prüfen, Listen |
| [9](tutorial-09-ausgeben.md) | PDF, Druck und Revision |
| [10](tutorial-10-wiederverwenden.md) | Zweiter Antrieb aus einem Makro und wie es weitergeht |

Arbeiten Sie die Teile der Reihe nach durch, denn jeder baut auf dem vorigen auf. Sie können nach jedem Teil speichern und später weitermachen. Für einen ganz kurzen Einstieg gibt es das [Beispiel Selbsthaltung](01-einstieg.md#beispiel-selbsthaltung).

**Das Beispiel dient nur zum Üben.** Hersteller, Bestellnummern, Preise und Maße sind erfunden. Querschnitte und Schutzgeräte sind nicht berechnet. Bauen Sie danach keine Anlage.

## Hinweise zum Lesen

- „X 60, Y 40“ ist eine Stelle auf dem Blatt in Millimetern. Sie steht unten in der Statuszeile, während Sie die Maus bewegen. Der Zeiger rastet auf 4 mm ein.
- Wörter in dieser `Schrift` stehen genau so im Programm.
- Etwas ging schief? Drücken Sie `Esc` und dann `Strg+Z`. Jeder Schritt lässt sich zurücknehmen.
- Lassen Sie dieses Fenster neben dem Programm offen, zum Beispiel auf einem zweiten Bildschirm.

## 1. Neues Projekt

1. Wählen Sie `Datei › Neu` (`Strg+N`).
2. Wählen Sie `Datei › Projekteigenschaften …`.
3. Tragen Sie als `Name` `Förderband` und als `Projektnummer` `2026-01` ein.
4. Suchen Sie weiter unten den Abschnitt `Leitungen` und stellen Sie den `Standard-Querschnitt` auf `1,5 mm²`. Jede neue Leitung bekommt ihn dann von selbst.
5. Bestätigen Sie mit `OK`.
6. Speichern Sie mit `Datei › Speichern unter …` als `Foerderband.ecad`.

Erwartet: Rechts oben und im Schriftfeld steht „Förderband“.

## 2. Anlage und Orte

Ein vollständiges Kennzeichen sieht so aus: `=A1+S1-K1`. Es heißt: Anlage A1, Einbauort S1, Gerät K1. Anlage und Orte legen Sie einmal an, danach setzt das Programm sie selbst davor.

1. Öffnen Sie links den Reiter `Seiten`.
2. Klicken Sie auf `Funktion =`, geben Sie den Code `A1` und die Beschreibung `Förderband` ein, dann `OK`.
3. Klicken Sie auf `Ort +` und legen Sie `S1` mit der Beschreibung `Schaltschrank` an.
4. Legen Sie ebenso den Ort `F1` mit der Beschreibung `Feld` an. Dort steht später der Motor.

## 3. Seiten

Seite 1 gibt es schon. Sie bekommt nun ihren Platz.

1. Klicken Sie im Baum auf die Seite `/1` und dann auf `Bearbeiten`.
2. Wählen Sie `Funktion (=)` `=A1` und `Ort (+)` `+S1`, geben Sie den Titel `Hauptstrom` ein und bestätigen Sie mit `OK`.
3. Klicken Sie auf diese Seite und dann auf `Seite +`. Die neue Seite steht darunter und hat Anlage und Ort übernommen.
4. Klicken Sie auf die neue Seite, dann auf `Bearbeiten`, und geben Sie ihr den Titel `Steuerung`.
5. Legen Sie genauso eine dritte Seite mit dem Titel `SPS` an.

![Drei Seiten unter Anlage A1 und Ort S1](../bilder/tutorial-seiten.png)

Speichern Sie mit `Strg+S`.

## Das haben Sie gelernt

- Projekteigenschaften gelten für das ganze Projekt und füllen das Schriftfeld.
- Eine Seite gehört zu einer Anlage und einem Ort. Geräte auf der Seite übernehmen beides.

Mehr dazu: [Projekt, Struktur, Seiten](02-projekt-struktur-seiten.md). Weiter mit [Teil 2: Artikel](tutorial-02-artikel.md).
