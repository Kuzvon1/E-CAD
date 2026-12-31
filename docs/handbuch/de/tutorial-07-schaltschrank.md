---
menu:
features:
---
# Tutorial 7: Schaltschrank

Alle Geräte am Ort `+S1` gehören in den Schrank. Ihre Maße kommen aus den Artikeln.

## 1. Schrank anlegen

1. Wählen Sie `Extras › Schaltschrankaufbau …` und dann `Neuer Schrank …`.
2. Wählen Sie bei `Ort (+)` `+S1`. Lassen Sie die Maße stehen und klicken Sie auf `Schrank anlegen`.

Links stehen `Montageplatte` und `Tür`, darunter alle Geräte als `Nicht platziert`. Der Motor fehlt in der Liste, weil er am Ort `+F1` steht.

## 2. Kanäle und Schienen

Rechts legen Sie Schienen und Kanäle mit Zahlen an. Ändern Sie jeweils nur den Wert `Y (mm)` und klicken Sie auf den Knopf darunter.

| Teil | Knopf | Y (mm) |
| --- | --- | --- |
| Kabelkanal | `Kanal anlegen` | 20 |
| Kabelkanal | `Kanal anlegen` | 230 |
| Kabelkanal | `Kanal anlegen` | 400 |
| Hutschiene | `Schiene anlegen` | 130 |
| Hutschiene | `Schiene anlegen` | 315 |

## 3. Geräte auf die Schienen setzen

1. Klicken Sie links unter `Nicht platziert` auf ein Gerät.
2. Wählen Sie rechts bei `Montage auf` die Schiene aus der Tabelle. Lassen Sie den Abstand leer, dann nimmt das Programm die erste freie Lücke.
3. Klicken Sie auf `Platzieren`.

| Gerät | Schiene |
| --- | --- |
| `-Q1` | `Schiene TS1` |
| `-K1` | `Schiene TS1` |
| `-Q2` | `Schiene TS1` |
| `-Q3` | `Schiene TS1` |
| `-G1` | `Schiene TS1` |
| `-A1` | `Schiene TS1` |
| `-X1` | `Schiene TS2` |

![Die Montageplatte mit allen Geräten](../bilder/tutorial-schrank.png)

Geräte verschieben Sie mit der Maus oder den Pfeiltasten. Überdecken sich zwei oder ist der Abstand zu klein, meldet das Programm es rechts unten unter `Befunde`.

## 4. Taster und Leuchte auf die Tür

Klicken Sie links auf `Tür`. Wählen Sie dann nacheinander die Geräte, tragen Sie `X (mm)` und `Y (mm)` ein und klicken Sie auf `Platzieren`.

| Gerät | X (mm) | Y (mm) |
| --- | --- | --- |
| `-H1` | 100 | 200 |
| `-S1` | 180 | 200 |
| `-S2` | 260 | 200 |
| `-S3` | 340 | 200 |

Erwartet: Unter `Nicht platziert` steht nichts mehr.

## 5. Material zuweisen

Rechts unter `Material: Schienen und Kanäle` rechnet das Programm die Längen zusammen.

1. Klicken Sie bei `Hutschiene 35 mm` auf `Aus Artikelstamm …`, suchen Sie nach `C-035`, klicken Sie die Zeile an und wählen Sie `Zuweisen`.
2. Weisen Sie dem Kanal ebenso `C-460` zu.

Erwartet: `Befunde (0)`.

## 6. Aufbauplan-Seite

1. Klicken Sie oben auf `Aufbauplan anlegen …`.
2. Wählen Sie bei `Anlage (=)` `=A1` und bestätigen Sie mit `OK`.
3. Schließen Sie das Schrankfenster.

Links im Reiter `Seiten` gibt es nun die Seite `=A1+S1/4` mit dem Titel „Schaltschrankaufbau“. Sie zeigt die Montageplatte im Maßstab mit Maßen und folgt jeder Änderung im Schrankfenster. Speichern Sie mit `Strg+S`.

Mehr dazu: [Schaltschrank](11-schaltschrank.md). Weiter mit [Teil 8: Prüfen und Listen](tutorial-08-pruefen-listen.md).
