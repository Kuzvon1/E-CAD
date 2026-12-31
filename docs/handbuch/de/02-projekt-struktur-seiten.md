---
menu: file.open, file.newFromTemplate, file.save, file.close, file.projectProperties, file.quit, edit.pageProperties, view.nextTab, view.previousTab, view.closeTab
features:
  - Projektdatei (.ecad, SQLite, Migrationen)
  - Strukturkennzeichen Anlage/Ort/Funktion (=, +, -)
  - Seitenbaum, Seitentypen, Seitenformate A4–A0
  - Zeichnungsrahmen und Schriftfeld mit Feldern
  - Projektvorlagen, Projekteigenschaften
  - Schriftfeld-Editor
  - Mehrere Seiten in Reitern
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

Sie können mehrere Seiten gleichzeitig offen halten. Jede Seite bekommt einen Reiter über der Zeichenfläche. Die Reiterleiste erscheint erst ab zwei offenen Seiten.

![Zwei Seiten in Reitern über der Zeichenfläche](../bilder/reiter.png)

Eine Seite in einem neuen Reiter öffnen:

- Im Seitenbaum: Klick mit der mittleren Maustaste, Klick mit `Strg` oder rechte Maustaste und `In neuem Reiter öffnen`.
- Von einem Querverweis aus: Doppelklick mit `Strg`, oder rechte Maustaste auf das Objekt und `In neuem Reiter öffnen`.

Ein normaler Klick im Seitenbaum ändert die Seite des aktiven Reiters. Ist die Seite schon offen, wird ihr Reiter gewählt.

Wechseln: Klick auf den Reiter, `Ansicht › Nächster Reiter` (`Strg+Tab`) oder `Ansicht › Voriger Reiter` (`Strg+Umschalt+Tab`). Liegt der Fokus auf einem Reiter, wechseln auch die Pfeiltasten.

Schließen: das Kreuz am Reiter, die mittlere Maustaste, `Ansicht › Reiter schließen` (`Strg+F4`) oder `Entf`, wenn der Fokus auf dem Reiter liegt. Die rechte Maustaste bietet `Schließen` und `Andere schließen`. Der letzte Reiter lässt sich nicht schließen.

- Jeder Reiter merkt sich Ausschnitt, Vergrößerung und Auswahl.
- Ein begonnenes Zeichnen oder Ziehen endet beim Wechsel.
- `Bearbeiten › Zurück` und `Vor` gelten für alle Reiter gemeinsam.
- Wird eine Seite gelöscht, schließt ihr Reiter. `Rückgängig` holt die Seite zurück, den Reiter nicht.
- Höchstens 20 Reiter. Darüber schließt das Programm den am längsten unbenutzten und meldet das.
- Reiter werden nicht gespeichert. Nach dem Öffnen eines Projekts ist nur die erste Seite offen.
- Berichtsseiten bekommen keinen Reiter.

`Strg+W` schließt weiterhin das ganze Projekt, nicht den Reiter.

## Schriftfeld

`Vorlagen …` in der Werkzeugleiste öffnet das Fenster `Schriftfeld-Vorlagen`. Dort wählen Sie eine Vorlage und dann:

- `Kopieren und bearbeiten` (bei der mitgelieferten Vorlage) oder `Bearbeiten` (bei eigenen): öffnet den [Schriftfeld-Editor](#schriftfeld-bearbeiten),
- `Kopieren`, `Umbenennen`, `Löschen`,
- `Allen Seiten zuweisen …` (neben jeder Vorlage): setzt die Vorlage auf allen Seiten auf einmal ein,
- `Importieren …` und `Exportieren …`, um Vorlagen an andere Projekte weiterzugeben. Bilder im Schriftfeld gehen mit.

![Das Fenster mit den Schriftfeld-Vorlagen](../bilder/vorlagen-fenster.png)

Die mitgelieferte Vorlage `Standard` bleibt immer unverändert.

**Allen Seiten zuweisen:** Das Programm fragt vorher zurück und nennt, wie viele Seiten die Vorlage neu bekommen, wie viele davon geänderte Strompfade haben und wie viele Leitungsnummern betroffen sind (diese ändern sich nicht). Seiten ohne Rahmen bleiben ohne Rahmen. `Auch als Standard für neue Seiten und Berichte` ist angekreuzt. Dann gilt die Vorlage auch für neue Seiten und die Berichtsseiten; eine eigene Berichtsdefinition mit anderer `Rahmenvorlage` behält diese. Ein Schritt `Bearbeiten › Rückgängig` nimmt alles zurück. Passt die Vorlage auf ein benutztes Blatt nicht, ändert sich nichts und die Meldung nennt das Blatt.

Welche Vorlage eine Seite benutzt, stellen Sie außerdem einzeln ein:

- **Für eine vorhandene Seite:** `Bearbeiten › Seiteneigenschaften …`, Feld `Schriftfeld-Vorlage`. Ohne Rahmen geht eine Seite mit „– ohne Rahmen –“.
- **Für neue Seiten:** `Datei › Projekteigenschaften …`, Feld `Standardvorlage`. Sie gilt auch für die Berichtsseiten, solange dort keine andere `Rahmenvorlage` gewählt ist. Vorhandene Seiten ändern sich dadurch nicht.

Typische Fehler: Der Titel im Schriftfeld fehlt. Tragen Sie ihn rechts in den Eigenschaften der Seite ein. Ein Kunde oder Bearbeiter fehlt: Tragen Sie ihn in den Projekteigenschaften ein.

## Schriftfeld bearbeiten

Der Schriftfeld-Editor ändert eine Vorlage mit der Maus und mit Zahlen. Sie öffnen ihn über `Vorlagen …`, Vorlage wählen, `Kopieren und bearbeiten` bzw. `Bearbeiten`. Die Kopie entsteht erst beim Speichern. `Abbrechen` hinterlässt nichts.

![Der Schriftfeld-Editor mit einem Logo](../bilder/schriftfeld-editor.png)

- Oben: `Name`, `Rückgängig`, `Wiederholen`, `Speichern`, `Abbrechen`.
- Links: die Werkzeuge `Auswählen`, `Linie`, `Rechteck`, `Text`, `Feld`, `Bild` und darunter die Liste `Elemente`.
- Mitte: `Schriftfeld` (hier arbeiten Sie) oder `Vorschau`.
- Rechts: die Werte des gewählten Elements. Ist nichts gewählt: Größe des Schriftfelds, Rahmen und Strompfade.

**Werkzeuge**

- `Linie` und `Rechteck`: Anfang und Ende anklicken oder ziehen.
- `Text`: Stelle anklicken, dann rechts den Text eingeben.
- `Feld`: links unter `Inhalt des Felds` wählen, was angezeigt wird, dann die Stelle anklicken. Zur Wahl stehen Werte zu Projekt, Seite, Struktur und Änderungen. Für eigene Werte gibt es `Andere Projekteigenschaft …` und `Anderer Seitenwert …`.
- `Bild`: eine PNG- oder JPEG-Datei wählen. Das Bild sitzt zuerst in der Mitte des Schriftfelds. Siehe [Firmenlogo ins Schriftfeld](#firmenlogo-ins-schriftfeld).

Mit `Auswählen` wählen Sie ein Element an, mit `Umschalt` mehrere. Sie verschieben es mit der Maus oder den Pfeiltasten um einen Schritt des `Fangraster`, mit `Umschalt` um zehn. Die Griffe ändern die Größe. Halten Sie `Alt` gedrückt, rastet die Maus nicht ein. Maße geben Sie in Millimetern ein, mit Komma oder Punkt. `Entf` oder `Löschen` entfernt das Element. Mit dem Mausrad vergrößern Sie, mit der mittleren Taste verschieben Sie, `Alles zeigen` holt alles ins Bild.

**Rahmen und Strompfade** (ohne Auswahl, rechts): Breite und Höhe des Schriftfelds, die vier Ränder, die Linienbreite des Rahmens. Unter `Strompfade` wählen Sie `Feldeinteilung am Rahmen` und die `Einteilung der Strompfade`: `Nach Zielbreite` oder `Feste Anzahl`.

**Vorschau:** `Vorschau` zeigt das Blatt in A4 hoch und A3 quer. `Vorschau mit langen Texten` zeigt, ob lange Namen noch in die Felder passen.

**Speichern** (`Speichern` oder `Strg+S`): Ist die Vorlage schon in Gebrauch, zeigt das Programm vorher, was sich ändert:

- wie viele Seiten die Vorlage benutzen, ob sie Vorgabe für neue Seiten oder die Vorlage der Berichtsseiten ist,
- wie viele Seiten geänderte Strompfade bekommen. Querverweise und Kontaktspiegel folgen von selbst.
- wie viele Leitungsnummern eine Pfadangabe tragen. **Diese Nummern ändern sich nicht.** Führen Sie danach bei Bedarf `Extras › Leitungen nummerieren …` aus.

Ein Schritt `Bearbeiten › Rückgängig` nimmt die Änderung wieder zurück.

Passt das Schriftfeld auf ein benutztes Blatt nicht, steht unten zum Beispiel „A4 Hochformat: Das Schriftfeld passt nicht in den Rahmen.“ Dann lässt sich nicht speichern. Machen Sie das Schriftfeld kleiner.

Ein nicht gespeicherter Entwurf bleibt erhalten, auch nach dem Beenden. Beim nächsten Öffnen fragt das Programm: `Weiter bearbeiten`, `Später` oder `Entwurf verwerfen`. Bei einer freigegebenen Revision fragt das Speichern zuerst nach einer neuen Revision, der Entwurf bleibt dabei erhalten.

## Firmenlogo ins Schriftfeld

Sie brauchen Ihr Logo als PNG- oder JPEG-Datei. Die mitgelieferte Vorlage `Standard` hat keinen freien Platz. In diesem Beispiel bekommt das Schriftfeld deshalb unten einen Streifen von 20 mm.

### 1. Kopie anlegen

1. Wählen Sie `Vorlagen …` in der Werkzeugleiste.
2. Klicken Sie auf `Standard` und dann auf `Kopieren und bearbeiten`.
3. Geben Sie oben unter `Name` zum Beispiel `Standard mit Logo` ein.

### 2. Platz schaffen

1. Achten Sie darauf, dass nichts gewählt ist. Tragen Sie rechts unter `Größe des Schriftfelds` bei `Höhe (mm)` den Wert `76` ein (vorher 56) und drücken Sie `Eingabe`.
2. Wählen Sie links `Rechteck` und ziehen Sie irgendwo ein kleines Rechteck auf.
3. Tragen Sie rechts ein: `X (mm)` 0, `Y (mm)` 56, `Breite (mm)` 180, `Höhe (mm)` 20, `Linienbreite (mm)` 0,5.

### 3. Logo einsetzen

1. Wählen Sie links `Bild` und die Logodatei.
2. Tragen Sie rechts ein: `X (mm)` 2, `Y (mm)` 58, `Breite (mm)` 48. Die Höhe folgt dem Seitenverhältnis Ihres Bildes. Ist sie größer als 16, verringern Sie die Breite.
3. Klicken Sie auf `Speichern`.

### 4. Vorlage zuweisen

Die Kopie wirkt erst, wenn sie zugewiesen ist.

1. Klicken Sie im Fenster `Schriftfeld-Vorlagen` neben `Standard mit Logo` auf `Allen Seiten zuweisen …`.
2. Lassen Sie `Auch als Standard für neue Seiten und Berichte` angekreuzt und klicken Sie auf `Zuweisen`.
3. Schließen Sie das Fenster mit `Schließen`.

![Das Schriftfeld einer Seite mit Logo](../bilder/schriftfeld-logo.png)

Für weitere Projekte: Speichern Sie die Vorlage mit `Exportieren …` und lesen Sie sie im anderen Projekt mit `Importieren …` ein. Oder legen Sie ein leeres Projekt mit diesen Einstellungen an und nutzen Sie `Datei › Neu aus Vorlage …`.
