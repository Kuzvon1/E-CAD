---
menu:
features:
---
# Tutorial 8: Nummerieren, prüfen, Listen

Der Plan ist gezeichnet. Den Rest rechnet das Programm.

## 1. Leitungen nummerieren

1. Wählen Sie `Extras › Leitungen nummerieren …`.
2. Lassen Sie den Bereich `Ganzes Projekt` stehen. Das Fenster zeigt vorher, wie viele Leitungen eine Nummer bekommen.
3. Klicken Sie auf `Nummerieren`.

Alle Leitungen eines Netzes tragen dieselbe Nummer. Leitungen an einem Potenzial heißen wie das Potenzial, also zum Beispiel `24V`.

## 2. Projekt prüfen

Wählen Sie `Extras › Projekt prüfen` (`F8`).

Erwartet: „Keine Meldungen. Das Projekt ist ohne Befund.“ Steht bei Ihnen etwas anderes, ist das nicht schlimm. Ein Doppelklick auf eine Meldung springt zur Stelle. Häufig sind:

| Meldung nennt | Ursache | Abhilfe |
| --- | --- | --- |
| ein Betriebsmittel ohne Artikel | eine Zuordnung fehlt | Gerät wählen, `Extras › Artikel zuordnen …` |
| ein offenes Leitungsende | eine Leitung endet daneben | Leitung löschen und neu zeichnen |
| ein Potenzial ohne Spannungsangabe | Teil 3, Schritt 7 | `Extras › Potenziale verwalten …` |
| eine Leitung ohne Durchmesser | der Querschnitt fehlt | Leitung wählen, rechts `Querschnitt` eintragen |

Probieren Sie es aus: Löschen Sie auf der Seite `Steuerung` eine Leitung, prüfen Sie erneut und nehmen Sie das Löschen mit `Strg+Z` zurück.

**Kein Befund heißt nicht, dass die Norm eingehalten ist.** Die Prüfung findet Zeichenfehler. Sie rechnet keine Ströme, Querschnitte oder Kurzschlüsse.

## 3. Berichte anlegen

1. Wählen Sie `Berichte › Standardberichte anlegen`.
2. Öffnen Sie links den Reiter `Seiten`. Unten unter `BERICHTE` stehen nun Deckblatt, Inhaltsverzeichnis, Betriebsmittelliste, Stückliste, Klemmenplan, Kabelplan und weitere.
3. Klicken Sie auf `STL/1 Stückliste`. Die Seite öffnet sich zum Ansehen.

![Die Stückliste des Beispiels](../bilder/tutorial-stueckliste.png)

In der Stückliste stehen die beiden Leitungsschutzschalter in einer Zeile mit der Menge 2 und das Kabel mit 12 m. Sehen Sie sich auch den Klemmenplan an: Er nennt zu jeder Klemme das Ziel innen und außen und die Kabelader.

Berichte bearbeiten Sie nie von Hand. Ändern Sie den Plan, ändern sich die Berichte mit.

## 4. Selbst ausprobieren

- Ändern Sie die Kabellänge und sehen Sie sich die Stückliste erneut an.
- Klicken Sie die Spule an und geben Sie rechts als `Funktionstext` „Band vorwärts“ ein. Der Text erscheint am Symbol und in der Betriebsmittelliste.
- Suchen Sie mit `Extras › Suchen und Ersetzen …` nach `K1`.

Speichern Sie mit `Strg+S`. Mehr dazu: [Regelprüfung](13-pruefung.md) und [Berichte](09-berichte.md). Weiter mit [Teil 9: Ausgeben](tutorial-09-ausgeben.md).
