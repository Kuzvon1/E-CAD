---
menu: edit.followCrossReference, edit.navigateBack, edit.navigateForward
features:
  - Strompfade und Pfadraster
  - Automatische Querverweise Spule↔Kontakte
  - Kontaktspiegel, Navigation per Klick
  - Freie Kontakte im Kontaktspiegel, Prüfregeln zu Funktionen
  - Texte an Symbolen, Leitungen und Verbindern verschieben
---
# Querverweise und Strompfade

Ein Kontakt zeigt, auf welcher Seite und in welchem Strompfad seine Spule liegt. Unter der Spule listet der Kontaktspiegel die Kontakte. Das entsteht von selbst, sobald Spule und Kontakte dasselbe Kennzeichen haben.

Ein Verweis wie `/1.2` bedeutet: Seite 1, Strompfad 2. Die Strompfade sind die nummerierten Spalten am Rand des Rahmens.

![Kontaktspiegel unter einer Spule, daneben ihre beiden Kontakte](../bilder/querverweise-kontaktspiegel.png)

Der Kontaktspiegel steht unter der Spule. Liegt er auf einer Leitung, ziehen Sie ihn [zur Seite](#texte-verschieben). Sie können in den Projekteigenschaften auch `Liste` wählen (die Verweise stehen dann rechts neben der Spule) oder ihn an der gewählten Spule rechts mit `Kontaktspiegel anzeigen` ausblenden.

## Texte verschieben

Ziehen Sie mit dem Werkzeug `Auswahl` einen Text an seinen neuen Platz. Verschiebbar sind:

- Kennzeichen, Funktionstext und andere Texte eines Symbols,
- der Querverweis und der Kontaktspiegel (als Ganzes),
- die Leitungsnummer,
- der Name an einem Potenzialverbinder oder einer Unterbrechungsstelle; der Querverweis dort wandert mit.

Anschlussbezeichnungen bleiben fest.

Ein Klick auf den Text wählt den Text und sein Objekt, die Statuszeile meldet „Text gewählt“. Ein Rahmen und eine gestrichelte Hilfslinie zeigen, wozu der Text gehört. Ziehen bewegt dann nur den Text, das Objekt bleibt liegen. Sind mehrere Objekte gewählt, bewegt das Ziehen wie gewohnt alles. Ist eine Leitung gewählt, gehen ihre Griffe an Knicken und Enden dem Text vor.

- Der Text rastet in Schritten von 0,5 mm. Halten Sie beim Ziehen `Alt` gedrückt oder schalten Sie den `Fang` aus, verschieben Sie ihn frei.
- Die Pfeiltasten schieben den gewählten Text um 0,5 mm, mit `Umschalt` um 2,5 mm.
- `Esc` bricht das Ziehen ab. Sonst hebt `Esc` zuerst die Textwahl auf, beim nächsten Mal die Wahl des Objekts.
- `Entf` und `Bearbeiten › Löschen` löschen nichts, solange ein Text gewählt ist. `Löschen` im Kontextmenü und `Ausschneiden` gelten dem Objekt.
- `Bearbeiten › Text zurücksetzen` bringt den gewählten Text an seine Standardlage, `Bearbeiten › Alle Texte dieses Symbols zurücksetzen` alle Texte der gewählten Objekte. Beide stehen auch im Kontextmenü (Rechtsklick auf den Text) und sind ausgegraut, solange nichts verschoben ist.

Die neue Lage gilt auch im PDF und in den anderen Ausgaben. Dreht oder spiegelt man das Symbol, drehen seine Texte mit; der Kontaktspiegel bleibt aufrecht.

## Freie Kontakte zeigen

Der Kontaktspiegel nennt normalerweise nur gezeichnete Kontakte. Kennt der [Artikel seine Funktionen](08-artikel-stueckliste.md#funktionen-eines-artikels), kann er auch die freien nennen. So sehen Sie am Schütz, was noch übrig ist.

1. Öffnen Sie `Datei › Projekteigenschaften …`, Abschnitt Querverweise.
2. Stellen Sie `Darstellung an der Spule` auf `Kontaktspiegel`.
3. Haken Sie `Freie Kontakte des Artikels im Kontaktspiegel` an und bestätigen Sie mit `OK`.

![Kontaktspiegel am Schütz: 53/54 und 63/64 sind noch frei](../bilder/kontaktspiegel-frei.png)

Freie Kontakte stehen unter den gezeichneten, mit einem Strich statt der Seite: `53 54 –`. Sie haben kein Ziel, ein Doppelklick darauf springt also nicht. Ab Werk ist das Häkchen aus. Es gilt für das ganze Projekt und auch für PDF und andere Ausgaben. In der Darstellung `Liste` gibt es keine freien Kontakte. Von einem Wechsler, der halb benutzt ist, erscheint die andere Hälfte nicht als frei.

## Springen

- Doppelklick auf einen Querverweis oder eine Zeile des Kontaktspiegels springt zum Ziel. Gibt es mehrere, wählen Sie aus einer Liste.
- `Bearbeiten › Querverweis folgen` tut dasselbe für die Auswahl.
- `Bearbeiten › Zurück` (`Alt+←`) und `Bearbeiten › Vor` (`Alt+→`) gehen im Verlauf.

## Springen im PDF

Auch im PDF-Programm sind Querverweise anklickbar. Ein Klick führt auf die Seite des Ziels:

- an Kontakten zur Spule und vom Kontaktspiegel zu den Kontakten,
- an Unterbrechungsstellen in beide Richtungen und an Potenzialverbindern,
- im Inhaltsverzeichnis zur Seite,
- in Betriebsmittel-, Klemmen-, Verbindungs- und SPS-Listen an den Pfadangaben.

Ein Sprung entsteht nur, wenn die Zielseite in derselben PDF-Datei liegt. Für alle Sprünge nehmen Sie [`Projekt als PDF`](12-import-export.md#pdf-mit-anklickbaren-verweisen). Manche PDF-Programme vergrößern die Zielstelle nicht; die Seite stimmt trotzdem.

## Einstellungen

In `Datei › Projekteigenschaften …` unter Querverweise: an der Spule `Kontaktspiegel`, `Liste` oder `Aus`, ob Kontakte den Ort der Spule zeigen, wie Unterbrechungsstellen und Potenzialverbinder verweisen und wie viele Ziele je Text erscheinen.

Die Spaltenzahl der Strompfade legt die Schriftfeld-Vorlage fest. Sie ändern sie im [Schriftfeld-Editor](02-projekt-struktur-seiten.md#schriftfeld-bearbeiten); im Seitendialog lässt sie sich nicht einstellen.

Typische Fehler: Die Spule meldet bei der Prüfung „Spule ohne gezeichneten Kontakt“. Dann haben die Kontakte ein anderes Kennzeichen; ordnen Sie sie zu.
