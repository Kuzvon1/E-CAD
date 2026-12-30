---
menu: file.open, file.newFromTemplate, file.save, file.close, file.projectProperties, file.quit, edit.pageProperties, view.nextTab, view.previousTab, view.closeTab
features:
  - Projektdatei (.ecad, SQLite, Migrationen)
  - Strukturkennzeichen Anlage/Ort/Funktion (=, +, -)
  - Seitenbaum, Seitentypen, Seitenformate A4–A0
  - Zeichnungsrahmen und Schriftfeld mit Feldern
  - Projektvorlagen, Projekteigenschaften
---
# Projekt, Struktur, Seiten

## Projektdatei

Ein Projekt ist eine einzige Datei mit der Endung `.ecad`. Sie enthält Seiten, Betriebsmittel, verwendete Symbole, Artikelkopien und Revisionen.

- `Datei › Neu` (`Strg+N`) legt ein Projekt an.
- `Datei › Öffnen …` (`Strg+O`) öffnet ein vorhandenes. Auch ein Doppelklick auf eine `.ecad`-Datei öffnet sie nach der Installation.
- `Datei › Neu aus Vorlage …` fragt nach einer vorhandenen Projektdatei und legt daraus ein neues, noch nicht gespeichertes Projekt an. Die Vorlage selbst bleibt unverändert.
- `Datei › Speichern` (`Strg+S`) schreibt die Datei, `Datei › Speichern unter …` unter neuem Namen. Unten zeigt die Statuszeile „Geändert“ oder „Gespeichert“.
- `Datei › Projekt schließen` (`Strg+W`) und `Datei › Beenden` fragen nach, wenn noch nicht gespeichert ist.

Wurde die Datei inzwischen von einem anderen Programm geändert, fragt ECAD Studio vor dem Überschreiben nach.

Ältere Projekte werden beim Öffnen auf den aktuellen Stand gebracht. Beim ersten Speichern entsteht daneben eine Sicherung `<Name>.v<Zahl>-backup.ecad` mit dem alten Stand. Ein Projekt aus einer neueren Programmfassung öffnet eine ältere Fassung nicht.

## Projekteigenschaften

`Datei › Projekteigenschaften …` (oder die Schaltfläche gleichen Namens in der Werkzeugleiste) enthält Name, Beschreibung, Projektnummer, Kunde, Bearbeiter, Freigabe und Firma. Diese Werte erscheinen im Schriftfeld. Weiter unten liegen die Einstellungen zu Kennzeichnung, Leitungen, Querverweisen, Klemmen, Artikeln, SPS und Schaltschrank. Beim Schaltschrank sind geänderte Werte mit `geändert` markiert und `Auf Startwerte zurück` setzt sie zurück.

## Struktur: Anlage, Ort, Betriebsmittel

Die Kennzeichen folgen dem Aufbau `=Anlage +Ort -Betriebsmittel`, zum Beispiel `=A1+S1-K1`.

1. Öffnen Sie links den Reiter `Seiten`.
2. `Funktion =` legt eine Anlage an, `Ort +` einen Einbauort. Geben Sie einen Code (Großbuchstaben und Ziffern, mit Buchstabe beginnend) und eine Beschreibung ein. Knoten dürfen ineinander liegen.
3. Wählen Sie einen Knoten im Baum und legen Sie mit `Seite +` eine Seite darunter an.

Seiten ohne Zuordnung stehen unter `ohne Zuordnung`.

![Der Seitenbaum mit Anlage, Ort und mehreren Seiten](../bilder/projekt-seitenbaum.png)

## Seiten

- Eine Seite öffnen Sie mit Doppelklick im Baum.
- `Bearbeiten`, `Duplizieren` und `Löschen` stehen im Reiter `Seiten`. Löschen entfernt auch alle Objekte der Seite, nach Rückfrage.
- `Bearbeiten › Seiteneigenschaften …` ändert Seitenart, Anlage, Ort, Nummer, Titel, Format (A4 bis A0), Ausrichtung, Raster, Schriftfeld-Vorlage und Schriftfeldwerte.
- Seitenarten sind: Schaltplan, Deckblatt, Übersicht, Schaltschrankaufbau, Übersichtsplan (einpolig), Fluidplan und Fließbild. Siehe [Weitere Seitenarten](17-weitere-seitenarten.md).

Die Seitennummer im Schriftfeld („x / y“) rechnet das Programm, Berichtsseiten zählen mit.

## Reiter

`Ansicht › Nächster Reiter`, `Ansicht › Voriger Reiter` und `Ansicht › Reiter schließen` sind in dieser Fassung noch ausgegraut.

## Schriftfeld

`Vorlagen …` in der Werkzeugleiste verwaltet Schriftfeld-Vorlagen: `Kopieren`, `Umbenennen`, `Löschen`, `Importieren …` und `Exportieren …`. Die mitgelieferte Vorlage bleibt unverändert. Ohne Rahmen geht eine Seite mit „– ohne Rahmen –“.

Typische Fehler: Der Titel im Schriftfeld fehlt. Tragen Sie ihn rechts in den Eigenschaften der Seite ein. Ein Kunde oder Bearbeiter fehlt: Tragen Sie ihn in den Projekteigenschaften ein.
