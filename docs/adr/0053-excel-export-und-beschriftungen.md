# ADR 0053 – Excel: XLSX-Schreiber und Beschriftungs-Roundtrip

Status: angenommen (M9-Planung, 2026-12-22)

## Kontext
Beschriftungen (Funktionstexte, Seitentitel, Klemmenbemerkungen) werden oft in Excel gesammelt bearbeitet. ADR 0037 verlangt eine neue Prüfung, falls ein XLSX-Schreiber nötig wird. Die Optionen sind dieselben wie dort: SheetJS auf npm veraltet, ExcelJS mit vielen Abhängigkeiten.

## Entscheidung
- **Eigener Schreiber in io.** Gebraucht werden nur Text, Zahl, Kopfzeile, Spaltenbreite, ausgeblendete Spalten. ZIP mit CRC-32 gibt es im Leser schon; Packen wird injiziert.
- **Text bleibt Text:** Kennzeichen wie `=A1+S1-K1` stehen als Zeichenkette mit Format „Text“ in der Zelle. Der Formelschutz der CSV (`'`) entfällt.
- **Berichte als XLSX** neben PDF und CSV, auch die Beschriftungsliste `BSL`.
- **Beschriftungsmappe** (eigene Datei, fünf Blätter): Betriebsmittel, Klemmen und Pins, Gruppenschilder, Seiten, Struktur. Bearbeitet wird nur die Spalte „Text“. Die `BSL` selbst wird nicht zurückgelesen: Sie zeigt Kennzeichen und Klemmennamen, deren Änderung Verweise und Eindeutigkeit berührt; das bleibt im Programm.
- **Schlüssel ist die ID** in einer ausgeblendeten Spalte. So darf im Projekt inzwischen umbenannt und in Excel sortiert oder gefiltert werden. Anders als beim SPS-Austausch (ADR 0042, Abgleich über Namen) geht die Datei immer in dasselbe Projekt zurück.
- **Stand beim Export** in einer zweiten ausgeblendeten Spalte. Haben Projekt und Datei denselben Text verschieden geändert, ist das ein Konflikt; überschrieben wird nur auf ausdrückliche Wahl.
- Import mit Vorschau, ein Undo-Schritt, gelöscht wird nie. Fehlende Zeilen ändern nichts. Ein geleerter Text leert das Feld und steht so in der Vorschau.

## Folgen
- Wer die ausgeblendeten Spalten löscht, kann die Datei nicht mehr einlesen; der Leser sagt das.
- In ein anderes Projekt lässt sich die Mappe nicht einspielen (alle Einträge „fehlt“).
- SPS-Symbolnamen und -Kommentare bleiben beim SPS-Austausch, damit es für jeden Text einen Weg gibt.

## Ergänzung: lange Zellen in Berichten

Die Spalte „Betriebsmittel“ der Stückliste wird bei vielen gleichen Artikeln länger als die Zellgrenze (10 000 Zeichen in XLSX, CSV und PDF; 800 Stück ergeben gut 11 000). Die Grenzen bleiben. `splitLongRows` (reports) verteilt solche Zellen auf Folgezeilen direkt darunter, bevor CSV, XLSX und Berichtsseiten entstehen:

- Geteilt wird nach `, ` oder `; `, ohne Trennstelle hart, nie in einem Ersatzpaar. Nichts wird weggelassen.
- Folgezeilen tragen die Gruppe, die Fortsetzung und „Fortsetzung Pos. n“, keine Mengen und Preise; Summen bleiben richtig.
- Zeilen innerhalb der Grenze bleiben unverändert.

Sortiert man in Excel um, stehen Folgezeilen nicht mehr bei ihrer Zeile; die Kennzeichnung nennt die Position. In PDF und Bildschirmansicht werden so lange Zellen weiterhin auf die Spaltenbreite gestaucht (ADR 0032) und sind dann nicht lesbar.

## Ergänzung: Problemcodes beim Einlesen der Beschriftungsmappe

- `formulaWithoutValue`: Die Zelle „Text“ oder „Stand beim Export“ enthält eine Formel ohne gespeicherten Wert.
- `errorValue`: Die Zelle enthält einen Fehlerwert wie `#NV`.

In beiden Fällen wird die Zeile nicht übernommen, damit kein Text still geleert wird.
