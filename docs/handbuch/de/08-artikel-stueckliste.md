---
menu: tools.manageArticleLibrary, tools.importArticles, tools.manageProjectArticles, tools.assignArticles, tools.suggestArticle, tools.swapArticle, tools.updateArticlesFromLibrary
features:
  - Artikeldatenbank, CSV/XLSX-Import, ECLASS-Feld
  - Artikelzuordnung, Zubehör, Varianten
  - Stückliste, Betriebsmittelliste
  - Inhaltsverzeichnis, Deckblatt automatisch
---
# Artikel und Stückliste

Ein **Artikel** ist ein bestellbares Teil (Hersteller, Bestellnummer, Typ, Preis, Maße). ECAD Studio liefert keine Herstellerdaten mit: Sie legen Artikel selbst an oder importieren eigene Tabellen.

## Artikelstamm

`Extras › Artikelstamm …`: Artikel suchen, neu anlegen, bearbeiten, löschen. Der Stamm ist eine eigene Datei und gilt für alle Projekte; Sie können einen anderen öffnen oder einen neuen anlegen.

## Import

`Extras › Artikel importieren …`: CSV- oder XLSX-Datei wählen, Spalten zuordnen, Vorschau prüfen, `Importieren`. Bestellnummer und Hersteller müssen zugeordnet sein. Fehlerhafte Zeilen werden genannt. Die Datei wird nur gelesen.

![Spaltenzuordnung beim Artikelimport](../bilder/artikel-import.png)

## Zuordnen

1. Betriebsmittel wählen (auch mehrere).
2. `Extras › Artikel zuordnen …`, Artikel suchen, Menge angeben, `Zuordnen`.
3. Zubehör des Artikels wird mit zugeordnet.

Der Artikel wird als Kopie ins Projekt übernommen. Varianten: Geben Sie bei der Zuordnung eine Variante an und wählen Sie in den Projekteigenschaften die aktive Variante (leer = Grundausführung).

`Extras › Artikel vorschlagen …` und `Extras › Artikel tauschen …` sind noch nicht verfügbar und ausgegraut.

## Projektartikel

`Extras › Projektartikel …` zeigt, welche Artikel benutzt werden und vom Stamm abweichen. `Extras › Projektartikel aus Stamm aktualisieren …` überschreibt die Projektkopien mit den Stammdaten; der Stamm selbst bleibt unverändert.

## Stückliste und Betriebsmittelliste

Die **Betriebsmittelliste** nennt alle Geräte, die **Stückliste** die Artikel mit Menge. Beide sind Berichte, siehe [Berichte](09-berichte.md). Betriebsmittel ohne Artikel fehlen in der Stückliste; die Prüfung weist darauf hin.

Sehr lange Aufzählungen in einer Zelle werden umbrochen und auf der Folgeseite fortgesetzt. Hutschienen und Kabelkanäle aus dem Schaltschrank erscheinen, wenn ihnen ein Artikel zugewiesen ist, siehe [Schaltschrank](11-schaltschrank.md).
