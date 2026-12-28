---
menu: edit.followCrossReference, edit.navigateBack, edit.navigateForward
features:
  - Strompfade und Pfadraster
  - Automatische Querverweise Spule↔Kontakte
  - Kontaktspiegel, Navigation per Klick
---
# Querverweise und Strompfade

Ein Kontakt zeigt, auf welcher Seite und in welchem Strompfad seine Spule liegt. Unter der Spule listet der Kontaktspiegel die Kontakte. Das entsteht von selbst, sobald Spule und Kontakte dasselbe Kennzeichen haben.

Ein Verweis wie `/1.2` bedeutet: Seite 1, Strompfad 2. Die Strompfade sind die nummerierten Spalten am Rand des Rahmens.

![Kontaktspiegel unter einer Spule, daneben ihre beiden Kontakte](../bilder/querverweise-kontaktspiegel.png)

Der Kontaktspiegel sitzt fest unter der Spule und lässt sich nicht verschieben. Liegt er auf einer Leitung, wählen Sie in den Projekteigenschaften `Liste` (die Verweise stehen dann rechts neben der Spule) oder blenden ihn an der gewählten Spule rechts mit `Kontaktspiegel anzeigen` aus.

## Springen

- Doppelklick auf einen Querverweis springt zum Ziel. Gibt es mehrere, wählen Sie aus einer Liste.
- `Bearbeiten › Querverweis folgen` tut dasselbe für die Auswahl.
- `Bearbeiten › Zurück` (`Alt+←`) und `Bearbeiten › Vor` (`Alt+→`) gehen im Verlauf.

## Einstellungen

In `Datei › Projekteigenschaften …` unter Querverweise: an der Spule `Kontaktspiegel`, `Liste` oder `Aus`, ob Kontakte den Ort der Spule zeigen, wie Unterbrechungsstellen und Potenzialverbinder verweisen und wie viele Ziele je Text erscheinen.

Die Spaltenzahl der Strompfade legt die Schriftfeld-Vorlage fest; im Seitendialog lässt sie sich nicht einstellen.

Typische Fehler: Die Spule meldet bei der Prüfung „Spule ohne gezeichneten Kontakt“. Dann haben die Kontakte ein anderes Kennzeichen; ordnen Sie sie zu.
