---
menu:
features:
---
# Tutorial 6: SPS-Eingänge

Eine SPS soll wissen, ob das Band läuft, und einen Taster zum Quittieren lesen. Dafür brauchen Sie eine Digitaleingabe und einen weiteren Schließer am Schütz.

## 1. Baugruppe anlegen

1. Wählen Sie `Extras › SPS und Bus …` und dann `Neue Baugruppe …`.
2. Lassen Sie die Vorlage `Digitaleingabe 8 × 24 V DC` und das Startbyte `0` stehen. Klicken Sie auf `Anlegen`.
3. Erwartet: die Baugruppe `=A1+S1-A1` mit acht Kanälen von `E0.0` bis `E0.7`.
4. Tragen Sie in der Spalte `Symbolname` bei Kanal 0 `Band_laeuft` und bei Kanal 1 `Quittieren` ein. `Eingabe` springt jeweils in die nächste Zeile.
5. Schließen Sie das Fenster.

## 2. Hilfskontaktblock ergänzen

Das Schütz hat keinen freien Schließer mehr. Ein aufgesteckter Hilfskontaktblock bringt zwei weitere.

1. Öffnen Sie die Seite `Steuerung` und klicken Sie mit dem Werkzeug `Auswahl` auf den Rand der Spule, etwa bei X 104, Y 186. Rechts steht `=A1+S1-K1`.
2. Wählen Sie `Extras › Artikel zuordnen …`, suchen Sie nach `H-200`, klicken Sie die Zeile an und bestätigen Sie mit `Zuordnen`.

Das Schütz hat nun zwei Artikel. In der Liste `Betriebsmittel` erscheinen die Kontakte `53/54` und `63/64` als frei.

## 3. Eingänge zeichnen

Öffnen Sie die Seite `SPS`.

| Was | Wie | Stelle |
| --- | --- | --- |
| `24V` | Potenzial | X 100, Y 40 |
| `24V` | Potenzial | X 148, Y 40 |

1. Setzen Sie aus der Liste `Betriebsmittel` den freien Kontakt `53/54` von `=A1+S1-K1` auf X 100, Y 84. Drücken Sie `Esc`.
2. Setzen Sie mit `Einfügen › Gerät …` den Taster `S-301` auf X 148, Y 84.
3. Suchen Sie im Reiter `Symbole` nach `Digitaleingang, 1 Kanal` und doppelklicken Sie das Symbol. Das Programm schlägt Kanal `0 · E0.0` vor. Klicken Sie auf `Platzieren`, dann auf X 100, Y 140. Drücken Sie `Esc`.
4. Wiederholen Sie das für Kanal `1 · E0.1` auf X 148, Y 140.

![Zwei Eingänge der Digitaleingabe](../bilder/tutorial-sps.png)

Öffnen Sie noch einmal `Extras › SPS und Bus …`. In der Spalte `Betriebsmittel` steht nun, was an jedem Kanal hängt: `=A1+S1-K1` und `=A1+S1-S3`. Das liest das Programm aus den Leitungen ab.

## 4. Artikel der Baugruppe

1. Klicken Sie auf der Seite `SPS` das Eingangssymbol bei X 103, Y 150 an.
2. Wählen Sie `Extras › Artikel zuordnen …` und ordnen Sie `D-008` zu.
3. Speichern Sie mit `Strg+S`.

In einem echten Projekt zeichnen Sie auch die Versorgung der Baugruppe und die Ausgänge.

Mehr dazu: [SPS und Bus](10-sps-bus.md). Weiter mit [Teil 7: Schaltschrank](tutorial-07-schaltschrank.md).
