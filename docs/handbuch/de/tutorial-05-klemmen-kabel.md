---
menu:
features:
---
# Tutorial 5: Klemmen und Motorkabel

Die Klemmen sind gezeichnet, aber das Programm weiß noch nicht, welche Bauteile es sind. Das holen Sie nach und legen dann das Motorkabel an.

## 1. Klemmentypen mit Artikel

Ein Klemmentyp gilt für viele Klemmen. Der Artikel wird deshalb nur einmal zugeordnet.

1. Wählen Sie `Extras › Klemmentypen …`.
2. Wählen Sie unten in der Liste `Durchgangsklemme 2,5 mm²` und klicken Sie auf `Aus Vorlage anlegen`.
3. Klicken Sie im Abschnitt „Artikel des Typs Durchgangsklemme 2,5 mm²“ auf `Artikel zuordnen …`, suchen Sie nach `X-025`, klicken Sie die Zeile an und wählen Sie `Zuordnen`. Achten Sie darauf, nicht `X-025PE` zu nehmen.
4. Legen Sie genauso `Schutzleiterklemme 2,5 mm²` an und ordnen Sie ihr `X-025PE` zu.
5. Schließen Sie das Fenster.

## 2. Die Klemmenleiste

1. Wählen Sie `Extras › Klemmenleisten und Stecker …`. Sie sehen `=A1+S1-X1` mit einem Endwinkel, vier Klemmen und noch einem Endwinkel.
2. Stellen Sie in der Spalte `Typ` bei den Klemmen 1, 2 und 3 `Durchgangsklemme 2,5 mm²` ein und bei Klemme 4 `Schutzleiterklemme 2,5 mm²`.
3. Klicken Sie beim oberen Endwinkel auf die Nummer in der Spalte `Pos.` und beim unteren mit gedrückter `Strg`-Taste. Beide sind nun gewählt.
4. Klicken Sie unten auf `Artikel für 2 Einträge zuordnen …` und ordnen Sie `E-010` zu.
5. Schließen Sie das Fenster.

![Die Klemmenleiste mit Typen](../bilder/tutorial-klemmen.png)

Hier fügen Sie später auch Reserveklemmen ein, sortieren um oder brücken Klemmen.

## 3. Das Motorkabel

Ein Kabel zeichnen Sie als Linie quer über die Leitungen, die darin liegen.

1. Öffnen Sie die Seite `Hauptstrom`.
2. Wählen Sie `Einfügen › Kabeldefinitionslinie …`.
3. Lassen Sie `Neues Kabel` stehen, wählen Sie als Kabeltyp `Motorleitung 4G1,5 (Vorlage)` und klicken Sie auf `Linie zeichnen`.
4. Klicken Sie auf X 52, Y 172. Fahren Sie nach rechts. Unten steht „4 Leitungen gekreuzt, 4 zuordenbar“. Klicken Sie auf X 108, Y 172 und drücken Sie `Esc`.

Erwartet: Unten steht „4 von 4 Leitungen zugeordnet“. Das Kabel heißt `-W1`. Die grün-gelbe Ader hat das Programm dem Schutzleiter gegeben. Sie sehen das, wenn Sie eine Leitung unterhalb der Klemmen anklicken: Rechts steht bei `Kabelader` die Ader.

![Hauptstrom mit Schütz, Klemmen und Motorkabel](../bilder/tutorial-kabel.png)

## 4. Kabelartikel und Länge

1. Wählen Sie `Extras › Kabel …`.
2. Tragen Sie bei `Länge (m)` den Wert `12` ein und drücken Sie `Eingabe`.
3. Klicken Sie unten auf `Artikel zuordnen …`, suchen Sie nach `W-415` und klicken Sie die Zeile an.
4. Stellen Sie die `Mengenart` auf `Je Kabellänge (Meter)` und bestätigen Sie mit `Zuordnen`. In der Stückliste stehen dann 12 m.
5. Schließen Sie das Fenster und speichern Sie mit `Strg+S`.

Mehr dazu: [Klemmen, Stecker, Kabel](07-klemmen-stecker-kabel.md). Weiter mit [Teil 6: SPS](tutorial-06-sps.md).
