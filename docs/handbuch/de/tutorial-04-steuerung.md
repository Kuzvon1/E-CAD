---
menu:
features:
---
# Tutorial 4: Steuerung mit Selbsthaltung

Der Ein-Taster schaltet das Schütz ein, es hält sich selbst, der Aus-Taster schaltet es ab. Löst der Motorschutzschalter aus, fällt es ebenfalls ab. Eine Leuchte zeigt, dass das Band läuft.

Öffnen Sie die Seite `Steuerung` mit einem Doppelklick.

## 1. Der Strang von 24V bis zur Spule

Setzen Sie die Teile von oben nach unten.

| Was | Wie | Stelle |
| --- | --- | --- |
| `24V` | Potenzial | X 100, Y 40 |
| `F-106` | Gerät | X 100, Y 60 |

Jetzt folgt der Hilfskontakt des Motorschutzschalters. Er gehört zu `-Q1`, das es schon gibt:

1. Öffnen Sie links den Reiter `Betriebsmittel` und klicken Sie auf den Pfeil vor `=A1+S1-Q1`. Unter den gezeichneten Hauptbahnen stehen die freien Kontakte mit der Marke `frei`.
2. Doppelklicken Sie auf `13/14` und klicken Sie dann auf X 100, Y 84. Drücken Sie `Esc`.

Weiter mit den Tastern und dem Schütz. Beim Schütz hängt zuerst die Spule an der Maus. Drücken Sie nach dem Klick `Esc`, die Kontakte kommen gleich.

| Was | Wie | Stelle |
| --- | --- | --- |
| `S-210` | Gerät | X 100, Y 108 |
| `S-301` | Gerät | X 100, Y 136 |
| `K-120` | Gerät | X 100, Y 180 |
| `0V` | Potenzial, vorher zweimal `Leertaste` | X 100, Y 216 |

Erwartet: ein durchgehender Strang mit `-Q3`, `-Q1`, `-S1`, `-S2` und `-K1`.

## 2. Selbsthaltung

1. Klappen Sie im Reiter `Betriebsmittel` das Schütz `=A1+S1-K1` auf. Doppelklicken Sie den freien Kontakt `13/14` und setzen Sie ihn auf X 124, Y 136. Drücken Sie `Esc`.
2. Drücken Sie `L` und klicken Sie auf die Leitung bei (100, 128), dann auf den oberen Anschluss des Kontakts bei (124, 136). Drücken Sie zweimal `Esc`.
3. Drücken Sie `L` und klicken Sie auf den unteren Anschluss des Kontakts bei (124, 148), dann auf die Leitung bei (100, 164). Drücken Sie zweimal `Esc`.

An den beiden Abzweigen entsteht ein Punkt. Nur mit diesem Knoten sind Leitungen verbunden, eine bloße Kreuzung verbindet nicht.

## 3. Leuchte „Band läuft“

1. Setzen Sie aus der Liste den freien Kontakt `33/34` von `=A1+S1-K1` auf X 180, Y 84. Drücken Sie `Esc`.
2. Setzen Sie die beiden Teile aus der Tabelle.
3. Drücken Sie `L` und klicken Sie auf die Leitung bei (100, 78), dann auf den oberen Anschluss des Kontakts bei (180, 84). Drücken Sie zweimal `Esc`.

| Was | Wie | Stelle |
| --- | --- | --- |
| `P-300` | Gerät | X 180, Y 180 |
| `0V` | Potenzial, vorher zweimal `Leertaste` | X 180, Y 216 |

![Die fertige Steuerung](../bilder/tutorial-steuerung.png)

## 4. Das Schütz in den Hauptstrom setzen

Die Hauptkontakte fehlen noch auf Seite 1. Dort liegen schon Leitungen von `-Q1` zu den Klemmen. Sie müssen nichts auftrennen, das macht das Programm.

1. Öffnen Sie die Seite `Hauptstrom`.
2. Doppelklicken Sie im Reiter `Betriebsmittel` unter `=A1+S1-K1` auf die freien Hauptkontakte `1/2 3/4 5/6`.
3. Klicken Sie auf X 60, Y 100 und drücken Sie `Esc`.

Erwartet: Das Schütz sitzt in allen drei Leitungen. Neben den Kontakten steht `/2.2`. Das heißt: Die Spule liegt auf Seite 2 im Strompfad 2. Ein Doppelklick auf den Verweis springt dorthin.

## 5. Texte ordnen

Unter der Spule listet der **Kontaktspiegel** alle Kontakte des Schützes auf. Er liegt auf der Leitung, ebenso die Kontaktliste unter `-Q1`. Beide ziehen Sie mit dem Werkzeug `Auswahl` zur Seite. Fassen Sie dabei die Schrift an:

1. Auf der Seite `Hauptstrom` von X 52, Y 82 nach X 36, Y 82. Drücken Sie zweimal `Esc`.
2. Auf der Seite `Steuerung` von X 92, Y 201 nach X 114, Y 201. Drücken Sie zweimal `Esc`.

## 6. Den Stromweg ansehen

Klicken Sie in der Werkzeugleiste auf `Netz` und dann auf eine Leitung. Alles, was elektrisch zusammenhängt, leuchtet auf. So sehen Sie schnell, ob die Selbsthaltung wirklich angeschlossen ist. `Esc` beendet die Ansicht. Speichern Sie mit `Strg+S`.

## Das haben Sie gelernt

- Ein Gerät kann auf mehreren Seiten stehen. In der Liste `Betriebsmittel` ist es ein Eintrag.
- Freie Kontakte holen Sie aus der Liste. Bezeichnungen und Querverweise stimmen dann von selbst.
- Symbole lassen sich in vorhandene Leitungen setzen, auch mehrpolig.

Mehr dazu: [Symbole und Betriebsmittel](04-symbole-betriebsmittel.md) und [Querverweise](06-querverweise.md). Weiter mit [Teil 5: Klemmen und Kabel](tutorial-05-klemmen-kabel.md).
