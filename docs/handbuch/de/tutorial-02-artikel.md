---
menu:
features:
---
# Tutorial 2: Artikel vorbereiten

Ein **Artikel** ist ein bestellbares Teil. Kennt das Programm seine Kontakte und Maße, setzt es das Gerät mit den richtigen Anschlüssen auf das Blatt, zeichnet es maßstäblich in den Schrank und schreibt es in die Stückliste. Deshalb lohnt es sich, damit anzufangen.

Artikel liegen im **Artikelstamm**. Er gilt für alle Projekte. Die Übungsartikel dieses Tutorials haben den Hersteller `Muster`, damit Sie sie später leicht finden und löschen können.

## 1. Einen Artikel von Hand anlegen

1. Wählen Sie `Extras › Artikelstamm …` und dann `Neuer Artikel …`.
2. Füllen Sie diese Felder aus:

| Feld | Eingabe |
| --- | --- |
| `Hersteller` | `Muster` |
| `Bestellnummer` | `Q-316` |
| `Bezeichnung` | `Motorschutzschalter 2,5–4 A` |
| `Preis` | `32,00` |
| `Breite (mm)` | `45` |
| `Höhe (mm)` | `97` |
| `Tiefe (mm)` | `85` |

3. Wählen Sie im Abschnitt `Funktionen` die Vorlage `Motorschutzschalter, 3-polig, 1 Schließer und 1 Öffner` und klicken Sie auf `Vorlage einsetzen`.
4. Erwartet: drei Zeilen, nämlich die drei Hauptbahnen `1/2 3/4 5/6`, ein Schließer `13/14` und ein Öffner `21/22`.
5. Klicken Sie auf `Speichern` und schließen Sie den Artikelstamm mit `Schließen`.

![Der neue Artikel mit seinen Funktionen](../bilder/tutorial-artikel.png)

## 2. Die übrigen Artikel einlesen

Viele Artikel tippt niemand einzeln ein. Sie kommen aus einer Tabelle, die Sie als CSV oder Excel-Datei haben. Hier schreiben Sie eine kleine CSV-Datei selbst.

1. Öffnen Sie den Windows-Editor.
2. Markieren Sie die folgenden Zeilen mit der Maus, kopieren Sie sie mit `Strg+C` und fügen Sie sie im Editor ein.

```
Hersteller;Bestellnummer;Bezeichnung;Einheit;Preis;Breite;Höhe;Tiefe;Funktionen
Muster;K-120;Schütz 24 V DC, 2 S und 1 Ö;Stück;24,50;45;80;90;"Schützspule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22; S 33/34"
Muster;H-200;Hilfskontaktblock 2 S;Stück;6,80;45;40;40;S 53/54 63/64
Muster;F-106;Leitungsschutzschalter 1-polig 6 A;Stück;8,90;18;90;70;LS 1/2
Muster;G-024;Netzteil 24 V DC 5 A;Stück;49,00;40;125;115;Netzteil L/N/+/-
Muster;S-210;Drucktaster rot, 1 Ö;Stück;7,40;30;30;60;TÖ 21/22
Muster;S-301;Drucktaster grün, 1 S;Stück;7,40;30;30;60;TS 13/14
Muster;P-300;Leuchtmelder grün 24 V;Stück;9,20;30;30;60;Leuchte X1/X2
Muster;M-150;Drehstrommotor 1,5 kW;Stück;185,00;;;;
Muster;D-008;Digitaleingabe 8 x 24 V DC;Stück;65,00;25;100;75;
Muster;X-025;Durchgangsklemme 2,5 mm²;Stück;0,85;5,2;60;47;-
Muster;X-025PE;Schutzleiterklemme 2,5 mm²;Stück;2,10;5,2;60;47;-
Muster;E-010;Endwinkel;Stück;0,60;8;60;47;-
Muster;W-415;Motorleitung 4G1,5;m;1,90;;;;-
Muster;C-035;Hutschiene 35 mm;m;4,20;;;;-
Muster;C-460;Kabelkanal 40 x 60 mm;m;6,50;;;;-
```

3. Speichern Sie im Editor mit `Datei › Speichern unter` als `uebungsartikel.csv`. Wählen Sie dabei als Dateityp „Alle Dateien“, sonst hängt der Editor `.txt` an.
4. Wählen Sie in ECAD Studio `Extras › Artikel importieren …`, dann `Datei wählen …` und Ihre Datei.
5. Das Programm ordnet die Spalten nach ihren Überschriften zu. Erwartet unten: „15 gültige Artikel, 0 fehlerhafte Zeilen“.
6. Klicken Sie auf `Importieren`. Erwartet: „15 neu“. Schließen Sie das Fenster. Danach sehen Sie den Artikelstamm mit allen 16 Artikeln. Schließen Sie auch ihn.

![Die Vorschau vor dem Import](../bilder/tutorial-import.png)

Die Spalte `Funktionen` benutzt eine Kurzschreibweise: `S` ist ein Schließer, `Ö` ein Öffner, `Haupt` sind Hauptkontakte. Ein `-` heißt, das Teil hat keine elektrische Funktion. Beim Motor und bei der Digitaleingabe bleibt die Zelle leer, weil diese Geräte anders gezeichnet werden.

## Wenn es nicht klappt

- **Fehlerhafte Zeilen:** Meist ist beim Kopieren eine Zeile umgebrochen. Jeder Artikel muss in einer einzigen Zeile stehen.
- **Umlaute sehen falsch aus:** Wählen Sie beim Speichern im Editor die Codierung `UTF-8`.
- **„Schon im Stamm“:** Sie haben die Artikel bereits eingelesen. Dann ist nichts mehr zu tun.

Mehr dazu: [Artikel und Stückliste](08-artikel-stueckliste.md). Weiter mit [Teil 3: Hauptstrom](tutorial-03-hauptstrom.md).
