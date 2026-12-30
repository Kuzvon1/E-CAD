---
menu: tools.ruleSettings
features:
  - Regelprüfung Basis
  - Vollständige Regelprüfung, eigene Regeln
---

# Regelprüfung

`Extras › Projekt prüfen` (`F8`) prüft das Projekt und zeigt unten `Meldungen`: Fehler, Warnungen und Hinweise. Filtern Sie nach Schwere, Regel oder Text. Ein Doppelklick oder `Eingabe` springt zur Stelle, mehrere Ziele reihum. Nach Änderungen steht „Projekt seit der Prüfung geändert“; wählen Sie `Erneut prüfen`.

![Meldungsfenster mit Fehlern und Hinweisen](../bilder/pruefung-meldungen.png)

## Kontakte und Artikel

Kennt ein zugeordneter Artikel seine [Funktionen](08-artikel-stueckliste.md#funktionen-eines-artikels), vergleicht die Prüfung die Zeichnung mit dem Artikel. Sie meldet nur, sie sperrt nichts.

| Meldung (Beispiel)                                                   | Bedeutung                                                         | Abhilfe                                                                                               |
| -------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| „-K1: Für Kontakt 33/34 hat der Artikel keinen freien Kontakt mehr.“ | Es sind mehr Kontakte gezeichnet, als die Artikel haben.          | Hilfskontaktblock zuordnen, anderen Artikel nehmen oder den Kontakt löschen                           |
| „-K1: Kontakt 43/44 gibt es am Artikel nicht; frei ist 13/14.“       | Nur die Bezeichnung stimmt nicht, ein passender Kontakt ist frei. | Bezeichnung rechts ändern oder [Artikel tauschen](08-artikel-stueckliste.md#vorschlagen-und-tauschen) |
| „-K1: Kontakt 21/22 ist am Artikel von anderer Art.“                 | Zum Beispiel ist ein Öffner als Schließer gezeichnet.             | richtiges Schaltzeichen setzen oder den Artikel berichtigen                                           |
| „-K1: Anschluss 13/14 gibt es an den zugeordneten Artikeln 2-mal.“   | Zum Beispiel haben Schütz und Block beide 13/14.                  | Bezeichnungen im Artikel berichtigen                                                                  |
| „Zum Artikel … sind keine Funktionen erfasst.“                       | Das Programm kann nichts vergleichen.                             | Funktionen am Artikel eintragen                                                                       |

- Je Kontakt erscheint höchstens eine der ersten drei Meldungen. Ist 13/14 schon gezeichnet, meldet das Programm für 43/44 deshalb „keinen freien Kontakt mehr“.
- Die ersten vier sind Warnungen. Die letzte ist ein Hinweis und **ab Werk aus**. Schalten Sie sie unter `Extras › Regelprüfung einrichten …` ein, wenn Sie Ihren Artikelstamm vervollständigen.
- Hat **ein** Artikel des Geräts keine Angabe oder fehlt Zubehör im Projekt, bleiben die ersten beiden Meldungen aus. Die Kontakte könnten ja dort sitzen.
- **Verglichen werden nur Kontakte und Anschlüsse.** Strom, Spannung, Leistung und Kurzschlussfestigkeit prüft das Programm nicht.

## Befunde ausnehmen

Meldung wählen, `Ausnehmen …`, Begründung (Pflicht) und Name angeben. Ändert sich der Befund, erscheint er wieder.

## Einrichten und eigene Regeln

`Extras › Regelprüfung einrichten …`: Regeln ein- und ausschalten, Schwere ändern, Mindesttexthöhe setzen. Unter `Eigene Regeln` legen Sie mit `Neue Regel …` Bedingungen für Betriebsmittel, Seiten, Leitungen, Klemmen, Kabel und mehr fest. Regeln lassen sich als Datei exportieren und importieren.

**Kein Befund heißt nicht, dass die Norm eingehalten ist.** Die Regeln sind vereinfachte Hinweise und ersetzen keine Prüfung durch eine Elektrofachkraft.
