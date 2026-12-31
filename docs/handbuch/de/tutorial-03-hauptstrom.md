---
menu:
features:
---
# Tutorial 3: Hauptstrom zeichnen

Sie zeichnen jetzt die Einspeisung, den Motorschutzschalter, die Klemmen, den Motor und das Netzteil für 24 V. Das Schütz kommt in Teil 4 dazu.

Öffnen Sie die Seite `Hauptstrom` mit einem Doppelklick im Reiter `Seiten`.

## 1. Automatisch verbinden einschalten

Schalten Sie in der Werkzeugleiste `Automatisch verbinden` ein, sodass `Ein` dasteht. Dann entsteht eine Leitung von selbst, sobald ein neuer Anschluss genau in der Flucht eines freien Anschlusses liegt.

## 2. Außenleiter und Schutzleiter

1. Wählen Sie `Einfügen › Potenzialverbinder …`.
2. Wählen Sie in der Liste das Potenzial aus der Tabelle, dann `OK`. Beim ersten Mal steht es unter `Vorlagen`, später unter `Vorhanden`.
3. Klicken Sie auf die Stelle und drücken Sie `Esc`. Wiederholen Sie das für jede Zeile.

| Potenzial | Stelle |
| --- | --- |
| `L1` | X 60, Y 40 |
| `L2` | X 68, Y 40 |
| `L3` | X 76, Y 40 |
| `PE` | X 100, Y 40 |

## 3. Motorschutzschalter aus dem Artikel

1. Wählen Sie `Einfügen › Gerät …`.
2. Suchen Sie nach `Q-316`, klicken Sie die Zeile an und dann auf `Einfügen`.
3. Der Motorschutzschalter hängt an der Maus. Klicken Sie auf X 60, Y 64.
4. Jetzt hängt schon der Schließer 13/14 an der Maus. Den brauchen wir erst in der Steuerung. Drücken Sie `Esc`.

Erwartet: Das Gerät heißt `-Q1` und ist mit L1, L2 und L3 verbunden.

## 4. Klemmen

1. Wählen Sie `Einfügen › Klemme/Stecker …`.
2. Lassen Sie als Symbol `Klemme` und als Leiste `Neue Klemmenleiste` stehen. Klicken Sie auf `Platzieren`.
3. Klicken Sie nacheinander auf X 60, Y 132, dann X 68, Y 140, dann X 76, Y 148. Drücken Sie `Esc`.
4. Wählen Sie den Befehl erneut. Nehmen Sie das Symbol `PE-Klemme` und als Leiste die vorhandene `=A1+S1-X1`. Setzen Sie die Klemme auf X 100, Y 140 und drücken Sie `Esc`.

Erwartet: Die Klemmen heißen `-X1` mit den Nummern 1 bis 4. Sie stehen etwas versetzt, damit sich ihre Beschriftungen nicht überdecken.

## 5. Motor

1. Öffnen Sie links den Reiter `Symbole` und suchen Sie `Motor, 3-phasig mit Schutzleiter`.
2. Doppelklicken Sie das Symbol und klicken Sie auf X 60, Y 184. Drücken Sie `Esc`. Die drei Leitungen zu den Klemmen entstehen von selbst.
3. Der Schutzleiter liegt nicht in der Flucht, ihn zeichnen Sie selbst: Drücken Sie `L`, klicken Sie auf den unteren Anschluss der PE-Klemme bei (100, 148) und dann auf den Anschluss PE des Motors bei (68, 208). Drücken Sie zweimal `Esc`.

Der Motor steht nicht im Schaltschrank, sondern im Feld. Das geben Sie nun an:

4. Klicken Sie mit dem Werkzeug `Auswahl` den Motor an.
5. Ändern Sie rechts das Feld `Kennzeichen` in `+F1-M1` und drücken Sie `Eingabe`. Erwartet: Dort steht nun `=A1+F1-M1`.
6. Wählen Sie `Extras › Artikel zuordnen …`, suchen Sie nach `M-150`, klicken Sie die Zeile an und bestätigen Sie mit `Zuordnen`.

## 6. Netzteil

Rechts daneben entsteht die Versorgung für 24 V. Setzen Sie die Teile in dieser Reihenfolge. Potenziale setzen Sie wie in Schritt 2, Geräte wie in Schritt 3.

| Was | Wie | Stelle |
| --- | --- | --- |
| `L1` | Potenzial | X 200, Y 40 |
| `N` | Potenzial | X 208, Y 40 |
| `F-106` | Gerät | X 200, Y 64 |
| `G-024` | Gerät | X 200, Y 100 |
| `24V` | Potenzial, vorher zweimal `Leertaste` | X 200, Y 148 |
| `0V` | Potenzial, vorher zweimal `Leertaste` | X 208, Y 148 |

Mit der `Leertaste` drehen Sie den Verbinder, solange er an der Maus hängt. Nach zweimal Drehen zeigt er nach oben zum Netzteil.

Erwartet: Der Leitungsschutzschalter heißt `-Q2`, das Netzteil `-G1`.

![Der Hauptstrom, noch ohne Schütz](../bilder/tutorial-hauptstrom.png)

## 7. Spannungen eintragen

1. Wählen Sie `Extras › Potenziale verwalten …`.
2. Tragen Sie bei `L1`, `L2`, `L3` und `N` in der Spalte `Spannung` den Wert `230 V AC` ein, jeweils mit `Eingabe`.
3. Schließen Sie das Fenster und speichern Sie mit `Strg+S`.

## Wenn es nicht klappt

- **Eine Leitung fehlt:** Das Teil liegt nicht genau in der Flucht oder der Schalter steht auf `Aus`. Nehmen Sie das Teil mit `Strg+Z` zurück und setzen Sie es neu.
- **Beim Klicken passiert nichts:** Vielleicht ist noch ein Fenster offen oder ein anderes Werkzeug aktiv. Drücken Sie `Esc`.
- **Sie sehen zu wenig:** Mit dem Mausrad vergrößern Sie, `Strg+0` zeigt die ganze Seite.

Mehr dazu: [Leitungen und Potenziale](05-leitungen-potenziale.md). Weiter mit [Teil 4: Steuerung](tutorial-04-steuerung.md).
