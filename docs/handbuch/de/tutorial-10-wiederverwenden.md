---
menu:
features:
---
# Tutorial 10: Wiederverwenden und weiter

Das Förderband bekommt einen zweiten Antrieb. Sie zeichnen ihn nicht neu, sondern speichern den ersten als **Makro** und fügen ihn wieder ein.

## 1. Neue Seite in einer neuen Revision

1. Klicken Sie im Reiter `Seiten` auf `=A1+S1/1 Hauptstrom` und dann auf `Seite +`.
2. Das Projekt ist freigegeben, deshalb fragt das Programm „Neue Revision beginnen?“. Tragen Sie als Anlass `Zweiter Antrieb` ein und klicken Sie auf `Ja, beginnen`.
3. Geben Sie der neuen Seite `=A1+S1/5` mit `Bearbeiten` den Titel `Antrieb 2`.

## 2. Makro speichern

1. Öffnen Sie die Seite `Hauptstrom` und nehmen Sie das Werkzeug `Auswahl`.
2. Ziehen Sie mit gedrückter Maustaste einen Rahmen von X 24, Y 30 nach X 148, Y 224. Damit ist der ganze Motorabgang gewählt, das Netzteil nicht.
3. Wählen Sie `Bearbeiten › Als Makro speichern …`.
4. Tragen Sie als Name `Motorabgang Direktstart` und als Ordner `Antriebe` ein. Klicken Sie auf `Makro speichern`.

Der Hinweis, dass `-Q1` und `-K1` nur teilweise in der Auswahl liegen, ist richtig: Spule und Hilfskontakte stehen auf der anderen Seite.

## 3. Makro einfügen

1. Öffnen Sie die Seite `Antrieb 2`.
2. Wählen Sie `Einfügen › Makro …` (`Strg+M`), klicken Sie auf `Motorabgang Direktstart` und dann auf `Weiter`.
3. Unter „Das entsteht“ sehen Sie die neuen Namen: Aus `-Q1` wird `-Q4`, aus `-K1` wird `-K2`, und die Klemmenleiste `-X1` wird erweitert.
4. Klicken Sie auf `Platzieren`, dann auf X 60, Y 60. Drücken Sie `Esc`.

![Der zweite Antrieb mit neuen Kennzeichen](../bilder/tutorial-antrieb2.png)

Die Klemmen heißen nun 5 bis 8, das Kabel `-W2`. Artikel sind schon zugeordnet.

## 4. Selbst weitermachen

Jetzt können Sie alles, um den zweiten Antrieb fertigzustellen:

1. Geben Sie dem neuen Motor das Kennzeichen `+F1-M2`, denn auch er steht im Feld (Teil 3, Schritt 5).
2. Legen Sie eine Seite `Steuerung 2` an und zeichnen Sie Taster, Selbsthaltung und Spule. Die Spule `A1/A2` von `-K2` steht unter `Betriebsmittel` als freie Funktion bereit (Teil 4).
3. Setzen Sie `-Q4` und `-K2` in den Schaltschrank (Teil 7).
4. Nummerieren und prüfen Sie. Vorhandene Leitungsnummern bleiben dabei erhalten (Teil 8).
5. Geben Sie Revision B frei und vergleichen Sie sie mit A (Teil 9).

## 5. Eine sinnvolle Reihenfolge für eigene Projekte

1. Projekteigenschaften, Schriftfeld mit Logo, Anlage und Orte
2. Artikel einlesen
3. Hauptstrom, dann Steuerung, dann SPS
4. Klemmen, Kabel
5. Schaltschrank
6. Nummerieren, prüfen, Berichte
7. Freigeben, PDF, Druck

Speichern Sie ein leeres Projekt mit Ihrem Schriftfeld und Ihren Einstellungen. Mit `Datei › Neu aus Vorlage …` beginnen Sie damit jedes neue Projekt.

## Was Sie noch entdecken können

- [Firmenlogo ins Schriftfeld](02-projekt-struktur-seiten.md#firmenlogo-ins-schriftfeld)
- [Artikel vorschlagen und tauschen](08-artikel-stueckliste.md#vorschlagen-und-tauschen)
- [Eigene Symbole zeichnen](04-symbole-betriebsmittel.md#symbol-editor)
- [Pläne übersetzen](15-uebersetzungen.md)
- [Eigene Prüfregeln](13-pruefung.md#einrichten-und-eigene-regeln)
- [Übersichtsplan, Fluidplan und Fließbild](17-weitere-seitenarten.md)
- [Alle Tastenkürzel](19-einstellungen-kuerzel.md#alle-kürzel)
- [Grenzen und Annahmen](21-grenzen-annahmen.md), bitte vor dem ersten echten Projekt lesen

## Übungsdaten aufräumen

Die Übungsartikel löschen Sie unter `Extras › Artikelstamm …`: oben nach `Muster` suchen, eine Zeile wählen, `Löschen`. Artikel, die ein Projekt benutzt, bleiben dort als Kopie erhalten.
