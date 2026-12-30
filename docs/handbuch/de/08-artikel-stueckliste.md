---
menu: tools.manageArticleLibrary, tools.importArticles, tools.manageProjectArticles, tools.assignArticles, tools.suggestArticle, tools.swapArticle, tools.updateArticlesFromLibrary
features:
  - Artikeldatenbank, CSV/XLSX-Import, ECLASS-Feld
  - Artikelzuordnung, Zubehör, Varianten
  - Funktionen am Artikel (Kontakte, Anschlüsse, Symbole)
  - Funktionen eingeben: Editor, neutrale Vorlagen, Import
  - Artikel vorschlagen und tauschen
  - Stückliste, Betriebsmittelliste
  - Inhaltsverzeichnis, Deckblatt automatisch
---

# Artikel und Stückliste

Ein **Artikel** ist ein bestellbares Teil (Hersteller, Bestellnummer, Typ, Preis, Maße). Er kann auch seine Kontakte und Anschlüsse kennen. ECAD Studio liefert keine Herstellerdaten mit: Sie legen Artikel selbst an oder importieren eigene Tabellen.

## Artikelstamm

`Extras › Artikelstamm …`: Artikel suchen, neu anlegen, bearbeiten, löschen. Der Stamm ist eine eigene Datei und gilt für alle Projekte; Sie können einen anderen öffnen oder einen neuen anlegen.

## Funktionen eines Artikels

Tragen Sie an einem Schütz, Relais oder Schutzschalter ein, welche Kontakte und Anschlüsse er hat. Dann kann das Programm

- das ganze Gerät [einfügen](04-symbole-betriebsmittel.md#vom-artikel-auf-das-blatt), mit den richtigen Bezeichnungen,
- zeigen, welche Kontakte noch frei sind,
- melden, wenn mehr gezeichnet ist, als das Gerät hat,
- passende Artikel vorschlagen.

### Eintragen

1. `Extras › Artikelstamm …`, dann `Neuer Artikel …` oder einen Artikel wählen und `Bearbeiten …`.
2. Wählen Sie im Abschnitt `Funktionen` eine `Vorlage` und klicken Sie auf `Vorlage einsetzen`. Es gibt Vorlagen für Schütze, Hilfsschütze, Relais, Motorschutz- und Leitungsschutzschalter, Fehlerstromschutzschalter, Überlastrelais, Sicherung, Netzteil, Taster, Leuchtmelder, Not-Halt und Hilfskontaktblöcke.
3. **Vergleichen Sie jede Zeile mit dem Gerät oder dem Datenblatt.** Die Vorlagen sind Startwerte ohne Herstellerbezug.
4. Ändern Sie, was abweicht. `Funktion hinzufügen` ergänzt eine Zeile, `×` entfernt sie.
5. `Speichern`.

![Die Funktionen eines Schützes nach dem Einsetzen der Vorlage](../bilder/artikel-funktionen.png)

| Spalte                      | Bedeutung                                                                 |
| --------------------------- | ------------------------------------------------------------------------- |
| `Vorschau`                  | das Schaltzeichen, mit dem die Funktion gezeichnet wird                   |
| `Funktionsart`              | zum Beispiel Schützspule, Hauptkontakt, Schließer                         |
| `Kontaktart`, `Stromkreis`  | Schließer, Öffner, Wechsler oder kein Kontakt; Hauptstrom oder Hilfsstrom |
| `Anschlüsse je Pol`         | ein Pol mit Schrägstrich, mehrere Pole mit Leerzeichen: `1/2 3/4 5/6`     |
| `Bevorzugtes Schaltzeichen` | nur nötig, wenn Sie ein anderes als die Vorgabe möchten                   |
| `Text`                      | kurze Notiz für Listen, erscheint nicht auf dem Blatt                     |

- **Eine Zeile ist ein Schaltzeichen.** Zwei Schließer sind zwei Zeilen, die drei Hauptkontakte eines Schützes sind eine.
- **Die Reihenfolge zählt:** Von oben nach unten werden die Kontakte vergeben. Mit `↑` und `↓` ordnen Sie um.
- **Wechsler** schreiben Sie wie üblich: gemeinsamer Anschluss, Öffner, Schließer, also `11/12/14`.

Über der Tabelle wählen Sie, was für den Artikel gilt:

| Auswahl                          | Wann                                                                    |
| -------------------------------- | ----------------------------------------------------------------------- |
| `Nicht erfasst`                  | Sie haben noch nichts eingetragen. Das Programm vergleicht dann nichts. |
| `Hat keine elektrische Funktion` | Schilder, Halter, Gehäuse                                               |
| `Funktionen erfasst`             | Es gilt die Tabelle.                                                    |

Sind schon Zeilen da, fragt `Vorlage einsetzen` nach: `Hinten anfügen` oder `Vorhandene ersetzen`.

### Vorlage auf Auswahl

So versorgen Sie viele gleichartige Artikel auf einmal:

1. Haken Sie im Artikelstamm die Artikel links in der Liste an.
2. `Vorlage auf Auswahl …`, dann die `Vorlage` wählen.
3. Prüfen Sie die Spalte `Ergebnis`: `wird eingetragen`, `schon gleich` oder `hat andere Funktionen`.
4. Artikel mit anderen Funktionen bleiben unverändert, solange Sie bei ihnen `Überschreiben` nicht anhaken.
5. Bestätigen Sie mit `Auf … Artikel anwenden`.

### Kurzschreibweise

Unter der Tabelle steht dieselbe Liste als kurzer Text. Sie können ihn ändern, kopieren und in eine [Importtabelle](12-import-export.md#artikel-mit-funktionen) schreiben. Der Aufbau: ein Wort, dahinter die Anschlüsse, zwischen den Einträgen ein Semikolon oder eine neue Zeile.

| Beispiel                                                 | Ergibt                                                    |
| -------------------------------------------------------- | --------------------------------------------------------- |
| `Schützspule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22` | 4 Funktionen: Schütz mit einem Schließer und einem Öffner |
| `Relaisspule A1/A2; W 11/12/14 21/22/24`                 | 3 Funktionen: Relais mit zwei Wechslern                   |
| `Motorschutz 1/2 3/4 5/6; S 13/14; Ö 21/22`              | 3 Funktionen: Motorschutzschalter mit Hilfskontakten      |
| `Überlast 1/2 3/4 5/6; ÜÖ 95/96; ÜS 97/98`               | 3 Funktionen: Überlastrelais                              |
| `S 53/54 63/64`                                          | 2 Funktionen: Hilfskontaktblock mit zwei Schließern       |
| `S 13/14 "Rückmeldung"`                                  | 1 Funktion mit Text                                       |
| `-`                                                      | 0 Funktionen: hat keine elektrische Funktion              |

Diese Wörter gibt es. Groß- und Kleinschreibung ist gleichgültig, die englischen gelten auch im deutschen Programm.

| Wort          | Auch             | Bedeutung                              | Mehrere Pole ergeben |
| ------------- | ---------------- | -------------------------------------- | -------------------- |
| `S`           | `NO`             | Schließer, Hilfsstrom                  | je Pol eine Funktion |
| `Ö`           | `OE`, `NC`       | Öffner, Hilfsstrom                     | je Pol eine Funktion |
| `W`           | `CO`             | Wechsler                               | je Pol eine Funktion |
| `SV`          | `NOD`            | Schließer, anzugverzögert              | je Pol eine Funktion |
| `ÖV`          | `NCD`            | Öffner, anzugverzögert                 | je Pol eine Funktion |
| `SR`          | `NOR`            | Schließer, abfallverzögert             | je Pol eine Funktion |
| `ÖR`          | `NCR`            | Öffner, abfallverzögert                | je Pol eine Funktion |
| `SF`          | `NOE`            | Schließer, voreilend                   | je Pol eine Funktion |
| `ÖS`          | `NCL`            | Öffner, nacheilend                     | je Pol eine Funktion |
| `ÜS`          | `OLNO`           | Schließer des Überlastrelais           | je Pol eine Funktion |
| `ÜÖ`          | `OLNC`           | Öffner des Überlastrelais              | je Pol eine Funktion |
| `TS`          | `PBNO`           | Taster, Schließer                      | je Pol eine Funktion |
| `TÖ`          | `PBNC`           | Taster, Öffner                         | je Pol eine Funktion |
| `NotHalt`     | `EStop`          | Not-Halt, Öffner                       | je Pol eine Funktion |
| `Haupt`       | `Main`           | Hauptkontakte                          | eine Funktion        |
| `Motorschutz` | `MotorProtector` | Hauptbahnen eines Motorschutzschalters | eine Funktion        |
| `Überlast`    | `Overload`       | Hauptbahnen eines Überlastrelais       | eine Funktion        |
| `LS`          | `Breaker`        | Leitungsschutzschalter                 | eine Funktion        |
| `FI`          | `RCD`            | Fehlerstromschutzschalter              | eine Funktion        |
| `FILS`        | `RCBO`           | FI/LS-Schalter                         | eine Funktion        |
| `Sicherung`   | `Fuse`           | Sicherung                              | eine Funktion        |
| `Spule`       | `Coil`           | Spule allgemein                        | eine Funktion        |
| `Schützspule` | `ContactorCoil`  | Schützspule                            | eine Funktion        |
| `Relaisspule` | `RelayCoil`      | Relaisspule                            | eine Funktion        |
| `Leuchte`     | `Lamp`           | Leuchtmelder                           | eine Funktion        |
| `Netzteil`    | `PSU`            | Netzteil                               | eine Funktion        |

Ist etwas falsch, nennt das Programm die Stelle, gezählt in Zeichen ab dem Anfang des Textes:

| Falsch                    | Meldung                                                |
| ------------------------- | ------------------------------------------------------ |
| `S 13/14; W 11/12`        | Stelle 12: „11/12“ hat die falsche Zahl an Anschlüssen |
| `Spuhle A1/A2`            | Stelle 1: „Spuhle“ ist kein bekanntes Schlüsselwort    |
| `S 13/14 21/22;; Ö 31/32` | Stelle 15: „;“ steht hier an falscher Stelle           |

Typische Fehler:

- `S 1/2` ist ein **Hilfskontakt**, auch wenn die Zahlen nach Hauptkontakt aussehen. Hauptkontakte schreiben Sie mit `Haupt`.
- `Haupt 1/2 3/4 5/6` ist **ein** dreipoliges Schaltzeichen. `Haupt 1/2; Haupt 3/4; Haupt 5/6` sind drei einpolige.
- Eine Anschlussbezeichnung hat höchstens 16 Zeichen, ohne Leerzeichen, `/`, `;` und Anführungszeichen.
- Der Text zeigt manchmal Einträge mit `@`. Das sind Funktionen, für die es kein kurzes Wort gibt. Ändern Sie solche Zeilen am besten in der Tabelle.
- Ein bevorzugtes Schaltzeichen steht nicht im Text. Beim Kopieren in einen anderen Artikel geht es verloren.

## Import

`Extras › Artikel importieren …`: CSV- oder XLSX-Datei wählen, Spalten zuordnen, Vorschau prüfen, `Importieren`. Bestellnummer und Hersteller müssen zugeordnet sein. Fehlerhafte Zeilen werden genannt. Die Datei wird nur gelesen.

Mit einer Spalte `Funktionen` kommen auch die Kontakte mit, siehe [Artikel mit Funktionen](12-import-export.md#artikel-mit-funktionen). Fehlt die Spalte oder ist die Zelle leer, bleiben vorhandene Funktionen erhalten.

![Spaltenzuordnung beim Artikelimport](../bilder/artikel-import.png)

## Zuordnen

1. Betriebsmittel wählen (auch mehrere).
2. `Extras › Artikel zuordnen …`, Artikel suchen, Menge angeben, `Zuordnen`.
3. Zubehör des Artikels wird mit zugeordnet.

Ein Betriebsmittel kann mehrere Artikel haben, etwa Schütz und Hilfskontaktblock. Ihre Kontakte zählen zusammen. Was schon gezeichnet ist, behält beim Zuordnen seine Bezeichnungen.

Der Artikel wird als Kopie ins Projekt übernommen. Varianten: Geben Sie bei der Zuordnung eine Variante an und wählen Sie in den Projekteigenschaften die aktive Variante (leer = Grundausführung).

## Vorschlagen und tauschen

**Verglichen werden nur Kontakte und Anschlüsse. Strom, Spannung, Leistung und Kurzschlussfestigkeit prüft das Programm nicht.** Das müssen Sie selbst am Datenblatt prüfen.

### Artikel vorschlagen

Sie haben zuerst gezeichnet und suchen nun den passenden Artikel:

1. Wählen Sie auf dem Blatt ein Schaltzeichen des Geräts. Es darf nur **ein** Gerät gewählt sein.
2. `Extras › Artikel vorschlagen …`. Die Liste nennt Artikel aus Ihrem Stamm, die alles Gezeichnete abdecken. Oben steht der, bei dem am wenigsten übrig bleibt.
3. Klicken Sie einen Artikel an. Darunter sehen Sie je Kontakt, ob seine Bezeichnung `bleibt` oder ob er `wird umbenannt`.
4. Bei Umbenennungen, die Sie nicht wollen, entfernen Sie das Häkchen. `Zuordnen`.

![Vorschlag für ein gezeichnetes Schütz](../bilder/artikel-vorschlag.png)

Hat das Gerät schon einen Artikel, sucht das Programm nur für die Kontakte, die dieser nicht abdeckt. Haben Sie am Schütz zwei Schließer mehr gezeichnet, als es hat, erscheinen so die passenden Hilfskontaktblöcke.

Artikel ohne eingetragene Funktionen erscheinen nie als Vorschlag. Ist die Liste leer, tragen Sie zuerst die [Funktionen](#funktionen-eines-artikels) ein oder stellen Sie `Quelle` auf `Artikelstamm` und wählen selbst.

### Artikel tauschen

1. Wählen Sie ein Schaltzeichen des Geräts, dann `Extras › Artikel tauschen …`.
2. Hat das Gerät mehrere Artikel, wählen Sie oben, welcher ersetzt werden soll.
3. Wählen Sie den neuen Artikel. Die Vorschau zeigt, welche Bezeichnungen bleiben und welche sich ändern. `nicht abgedeckt` heißt: Der neue Artikel hat dafür keinen Kontakt. Der Kontakt bleibt gezeichnet, mit seiner alten Bezeichnung.
4. Entfernen Sie das Häkchen bei unerwünschten Umbenennungen und klicken Sie auf `Tauschen`.

![Beim Tausch wird 33/34 in 43/44 umbenannt, ein Öffner bleibt übrig](../bilder/artikel-tausch.png)

- `Strg+Z` nimmt den ganzen Tausch in einem Schritt zurück.
- Menge und Variante bleiben.
- Hat der neue Artikel keine Funktionen, wird nichts umbenannt.
- Hat ein anderer Artikel des Geräts keine Funktionen, sind die Umbenennungen zunächst nicht angehakt. Er könnte die Kontakte ja haben.
- Beide Befehle sind ausgegraut, wenn kein oder mehr als ein Gerät gewählt ist. Zum Tauschen muss schon ein Artikel zugeordnet sein.

## Projektartikel

`Extras › Projektartikel …` zeigt, welche Artikel benutzt werden und vom Stamm abweichen. `Extras › Projektartikel aus Stamm aktualisieren …` überschreibt die Projektkopien mit den Stammdaten; der Stamm selbst bleibt unverändert. Hat der Stamm keine Angabe zu Funktionen, behält das Projekt seine.

## Stückliste und Betriebsmittelliste

Die **Betriebsmittelliste** nennt alle Geräte, die **Stückliste** die Artikel mit Menge. Beide sind Berichte, siehe [Berichte](09-berichte.md). Betriebsmittel ohne Artikel fehlen in der Stückliste; die Prüfung weist darauf hin.

Sehr lange Aufzählungen in einer Zelle werden umbrochen und auf der Folgeseite fortgesetzt. Hutschienen und Kabelkanäle aus dem Schaltschrank erscheinen, wenn ihnen ein Artikel zugewiesen ist, siehe [Schaltschrank](11-schaltschrank.md).
