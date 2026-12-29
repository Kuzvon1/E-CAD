# Vorgabe M13 bis M15 – vom Schaltplaneditor zum Arbeitswerkzeug

Auftrag des Anwenders vom 2026-12-29. Grundlage: Durchsicht von Doku, Handbuch und Code im Stand nach M12 (nur gelesen, Programm nicht gestartet).

Diese Datei ist die Vorgabe, nicht der fertige Umsetzungsplan. Den Plan mit Aufgaben, Dateibesitz, Wellen und Contracts erstellt wie immer der `architect` als `docs/plans/M13.md`, `M14.md`, `M15.md`. Alle Regeln aus `CLAUDE.md` gelten weiter. Angaben unter „Stand heute“ prüft er am Code nach, bevor er darauf aufbaut.

| Meilenstein | Ziel | Dateiformat |
|---|---|---|
| M13 | Zeichnen ohne Handarbeit: Kontakte nummerieren, Texte schieben, Symbole in Leitungen setzen | bleibt bei Stand 11 |
| M14 | Artikel kennen ihre Kontakte, Anschlüsse und Symbole | Stand 12 |
| M15 | Drucken, PDF mit Sprüngen, Schriftfeld-Editor, dauerhafte Bibliotheken | Stand 13 (wegen Bildern) |

Die Reihenfolge ist Absicht: M13 hilft sofort, ohne das Format anzufassen. M14 ändert das Format und soll fertig sein, bevor viele echte Projekte entstehen.

---

## Startprompts

**Einmal, zum Einrichten:**

```
Lies CLAUDE.md, docs/STATUS.md und docs/plans/M13-M15-VORGABE.md vollständig.
Übernimm die Meilensteine M13, M14 und M15 mit Zielen und Abnahme in docs/ROADMAP.md
und ihre Funktionen mit Status ☐ in docs/FEATURES.md. Ergänze in docs/STATUS.md den nächsten Schritt.
Setze noch nichts um. Committe nur diese Doku-Änderungen und melde mir danach
Widersprüche zwischen Vorgabe und Code, falls du welche findest.
```

**Danach je Meilenstein eine eigene Session:**

```
/milestone M13

Zusätzliche Vorgabe: docs/plans/M13-M15-VORGABE.md, Abschnitt M13. Lies auch docs/PROBEPROJEKT.md,
falls vorhanden. Lege mir vor der Umsetzung die Entscheidungen vor, die unter
„Entscheidungen für den Anwender“ stehen.
```

Für M14 und M15 die Nummer an beiden Stellen austauschen.

---

## Vorab: Probeprojekt (Anwender)

Einen kleinen, echten Schaltschrank komplett durchzeichnen: Einspeisung, ein Motorabgang, Steuerung mit Schütz und zwei Hilfskontakten, Klemmenleiste, ein Kabel, Stückliste, Aufbauplan, PDF. Alles notieren, was stört, in `docs/PROBEPROJEKT.md`:

| Nr. | Was wollte ich tun | Was ist passiert | Wie schlimm (1 blockiert, 2 nervt, 3 Kleinigkeit) |
|---|---|---|---|

Einträge mit 1 kommen in M13, auch wenn sie unten nicht stehen. Einträge mit 2 und 3 ordnet der `architect` zu und nennt dem Anwender, was er weglässt.

---

# M13 – Zeichnen ohne Handarbeit

## Stand heute

| Punkt | Befund im Code |
|---|---|
| Kontaktnummern | `placeSymbol` (`core/src/commands/devices.ts`) legt jede Instanz mit `connectionNames: {}` an. Jeder Schließer heißt dadurch 13/14. Die Regel `device.duplicateConnectionName` meldet es nur |
| Texte verschieben | Das Modell kann es: `textPlacements.<slot>.offset`, auch für den Kontaktspiegel, dazu `label.offset` an Leitungen und Verbindern. In `apps/desktop/src/renderer` gibt es keine Bedienung, das Eigenschaftenfenster schaltet nur die Sichtbarkeit |
| Symbol auf Leitung | `placeSymbol` fasst Leitungen nicht an. `splitWire` gibt es bereits in `commands/wires.ts` |
| Automatisch verbinden | nicht vorhanden |
| Seiten blättern | kein Tastenkürzel für vorige und nächste Seite |

## Aufgaben

### 13.1 Kontakte automatisch nummerieren
Kommt ein Kontakt zu einem Betriebsmittel, das dieselben Anschlussnamen schon trägt, bekommt er die nächste freie Ordnungsziffer. Die Funktionsziffer bleibt.

| Schon am Gerät | Neu gesetzt | Ergebnis |
|---|---|---|
| nichts | Schließer | 13/14 |
| 13/14 | Schließer | 23/24 |
| 13/14, 23/24 | Öffner | 31/32 |
| 13/14, 21/22 | Schließer | 33/34 |
| 11/12/14 | Wechsler | 21/22/24 |
| 17/18 | Schließer, anzugverzögert | 27/28 |
| 1/2 | Hauptkontakt, einpolig | 3/4 |

- Die Ordnungsziffer gilt für alle Hilfskontakte des Geräts gemeinsam, nicht getrennt nach Schließer und Öffner.
- Überlastkontakte 95 bis 98 werden nie hochgezählt.
- Ist nichts Eindeutiges mehr frei, bleibt die Vorgabe des Symbols stehen und die vorhandene Regel meldet es. Nie raten.
- Gilt beim Platzieren, beim Zuordnen zu einem vorhandenen Gerät und beim Einfügen aus der Zwischenablage. Bereits gezeichnete Kontakte ändern sich nie von selbst. Von Hand gesetzte Namen bleiben.
- SPS-Kanäle, Klemmen und Stecker sind ausgenommen, ihre Namen kommen aus dem Modell.
- Die Regel liegt in `core/src/rules`, damit M14 sie durch die Artikeldaten ersetzen kann. `standards-expert` prüft die Tabelle.

### 13.2 Texte verschieben
- Kennzeichen, Funktionstext, Querverweis, Kontaktspiegel, Leitungsnummer und Beschriftung von Verbindern mit der Maus ziehen.
- Anschlussbezeichnungen (13, 14) bleiben fest: Für sie gibt es keine Lage je Symbol im Dateiformat. Bei Bedarf in M14 mit der Formatänderung ergänzen.
- Der Text lässt sich einzeln anfassen, ohne das Symbol zu bewegen. Beim Ziehen zeigt eine dünne Hilfslinie, wozu er gehört.
- Fang auf ein feines Raster, mit `Alt` frei. Pfeiltasten verschieben den gewählten Text.
- Kontextmenü: `Text zurücksetzen`, `Alle Texte dieses Symbols zurücksetzen`.
- Drehen, Spiegeln, Kopieren, Makros, PDF und DXF übernehmen die Lage.
- Die Aussage „lässt sich nicht verschieben“ im Handbuch (Kapitel 06) und in STATUS entfällt.

### 13.3 Symbol in eine Leitung setzen
- Liegen zwei gegenüberliegende Anschlüsse eines Symbols auf demselben Leitungsstück, wird die Leitung aufgetrennt und an beide Anschlüsse gehängt. Alles in einem Undo-Schritt.
- Mehrpolig ebenso, zum Beispiel ein dreipoliger Schütz über L1, L2, L3. Pole ohne Leitung bleiben offen.
- Die Vorschau zeigt vor dem Klick, welche Leitungen aufgetrennt werden.
- Querschnitt und Farbe gelten danach auf beiden Seiten. Liegt zwischen den Teilen kein leitender Durchgang mehr, darf keine doppelte Leitungsnummer entstehen.
- Trägt die Leitung eine Kabelader, legt der `architect` das Verhalten fest. Es darf keine stille Doppelbelegung entstehen.
- Gilt auch beim Einfügen aus der Zwischenablage und beim Verschieben eines noch nicht angeschlossenen Symbols.
- Neuer Befehl `Löschen und Leitung schließen` für Symbole mit zwei gegenüberliegenden Anschlüssen. Das normale Löschen bleibt, wie es ist.

### 13.4 Automatisch verbinden
- Stehen beim Platzieren zwei freie Anschlüsse genau in einer Flucht, zeigen aufeinander und liegt nichts dazwischen, entsteht die Leitung von selbst. Gilt auch für Potenzialverbinder und Unterbrechungsstellen.
- Die Vorschau zeigt die entstehenden Leitungen.
- Umschaltbar in Werkzeugleiste und Menü `Ansicht`, gespeichert als App-Einstellung, nicht in der Projektdatei. `Strg` beim Klicken unterdrückt es einmalig.
- Nie: durch ein Symbol hindurch, über Eck, an bereits belegte Anschlüsse oder auf Seitenarten, die nicht zur Verdrahtung zählen.
- Beim Verschieben vorhandener Symbole entsteht nichts Neues.

### 13.5 Seiten blättern
`Bild auf` und `Bild ab` öffnen die vorige und nächste Seite in der Reihenfolge des Seitenbaums. `shortcuts.ts`, Menü, Übersicht und Handbuch mitziehen.

## Abnahme M13
- **A1 Kontakte:** Alle Zeilen der Tabelle aus 13.1 als Test. In der App: ein Schütz mit drei Schließern und zwei Öffnern ohne Handeingabe, `Projekt prüfen` meldet keine doppelte Anschlussbezeichnung.
- **A2 Texte:** Kennzeichen und Kontaktspiegel verschieben, speichern, neu öffnen, PDF ausgeben. Die Lage ist überall gleich.
- **A3 Einsetzen:** Dreipoliges Symbol auf drei Leitungen. Die Netzliste stimmt bytegleich mit einer von Hand erstellten Datei überein. Ein Undo stellt den alten Stand her.
- **A4 Verbinden:** Selbsthaltung aus dem Handbuch (24 V, F1, S1, S2, K1, 0 V): Der senkrechte Strang entsteht ohne Leitungswerkzeug, nur der parallele Selbsthaltekontakt wird von Hand angeschlossen. Die Netzliste ist gleich der ganz von Hand gezeichneten Fassung.
- **A5 Bestand:** v1- bis v11-Projekte öffnen unverändert, vorhandene Golden-Tests bleiben ohne neue Vorlagen grün.
- **A6 Tempo:** Die Vorschau mit 13.3 und 13.4 hält auf der Seite mit 2 000 Symbolen und 3 000 Leitungen das bestehende Budget für einen Schritt beim Ziehen.

## Entscheidungen für den Anwender (M13)
1. **Automatisch verbinden ab Werk an?** Empfehlung: ja, mit gut sichtbarem Schalter.
2. **Reicht dir die Zählweise aus 13.1**, oder nummeriert ihr Hilfskontakte anders?

---

# M14 – Artikel mit Funktionen

Das ist der wichtigste Schritt. Heute ist ein Artikel ein Bestelldatensatz. Danach weiß er, was das Gerät elektrisch kann.

## Stand heute

| Punkt | Befund im Code |
|---|---|
| `ArticleData` (`contracts/articles.ts`) | Hersteller, Bestellnummer, Preis, Maße, ECLASS, Zubehör, freie Merkmale. Keine Kontakte, keine Anschlüsse, keine Symbole |
| Speicherung | Projekt: `article.data` als JSON. Stamm `*.ecadparts`: `article_data.data` als JSON, eigene Migrationskette, Stand 1 |
| Kontaktspiegel | zeigt nur gezeichnete Kontakte. ADR 0027 sieht „freie“ Kontakte ausdrücklich als spätere Erweiterung vor |
| Kontaktpole | `rules/contactPoles.ts` liefert Kontaktart und Haupt-/Hilfsstrom je Symbol und ist als Grundlage geeignet |

## Aufgaben

### 14.1 Funktionen am Artikel
Neue Liste `functions` in `ArticleData`, additiv, leer erlaubt. Je Eintrag mindestens:
- Funktionsart (`FunctionKind`) und Kontaktart
- Anschlussbezeichnungen in fester Reihenfolge
- Haupt- oder Hilfsstrom
- optional ein bevorzugtes Symbol (Bibliothek und Schlüssel) und ein kurzer Text

**Achtung Wechsler:** Üblich ist die Schreibweise 11/12/14 (gemeinsam, Öffner, Schließer). Intern gilt nach ADR 0026 die Reihenfolge gemeinsam, Schließer, Öffner. Die Umsetzung an genau einer Stelle, mit Test.

### 14.2 Eingeben ohne Tipparbeit
- **Editor** im Artikelfenster: Tabelle der Funktionen mit Vorschau des Symbols.
- **Neutrale Vorlagen**, ohne Herstellerdaten, wie bei den SPS-Baugruppen. Mindestens: Schütz 3-polig mit 1 S, mit 1 Ö und mit 1 S + 1 Ö; Hilfsschütz 4 S, 3 S + 1 Ö, 2 S + 2 Ö; Relais mit 1, 2 und 4 Wechslern; Motorschutzschalter mit und ohne Hilfskontakte; Überlastrelais mit 95/96 und 97/98; LS-Schalter 1- bis 4-polig; FI-Schalter 2- und 4-polig; Sicherung; Netzteil; Taster; Leuchtmelder; Not-Halt mit 1 Ö und 2 Ö; Hilfskontaktblöcke 2 S, 1 S + 1 Ö, 2 Ö.
- **Mehrere Artikel auf einmal:** Vorlage auf eine Auswahl im Stamm anwenden, mit Vorschau. Vorhandene Funktionen nie still überschreiben.
- **Import:** eigene Spalte „Funktionen“ in CSV und XLSX in Kurzschreibweise, zum Beispiel `Spule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22; W 11/12/14`. Fehler werden mit Zeile und Stelle genannt. Die genaue Schreibweise legt der `architect` fest und dokumentiert sie im Handbuch.

### 14.3 Gerät aus dem Artikel einfügen
- `Einfügen › Gerät …`: Artikel im Stamm oder Projekt suchen, Hauptsymbol auf das Blatt setzen. Kennzeichen, Artikelzuordnung und Anschlussnamen stehen sofort.
- Danach bietet das Programm die übrigen Funktionen nacheinander an. `Esc` lässt den Rest offen.
- Im Reiter `Betriebsmittel` zeigt jedes Gerät seine Funktionen: gezeichnet mit Seite und Pfad, oder frei. Freie Funktionen lassen sich aus der Liste auf das Blatt ziehen.
- Ein Gerät ohne Artikel funktioniert weiter wie bisher.

### 14.4 Kontakte aus dem Vorrat
- Wird ein Kontakt zu einem Gerät mit Funktionen gesetzt, nimmt er die nächste freie passende Funktion samt Anschlussnamen. Das ersetzt für diese Geräte die Zählung aus 13.1.
- Ist keine frei, wird gesetzt und gemeldet. Nie blockieren, weil der Artikel oft erst später feststeht.
- **Mehrere Artikel an einem Gerät zählen zusammen**, zum Beispiel Schütz und aufgesetzter Hilfskontaktblock. Doppelte Anschlussnamen zwischen ihnen werden gemeldet. Ob Zubehör des Artikels mitzählt, entscheidet der `architect` und begründet es im ADR.
- Was belegt ist, wird aus den gezeichneten Symbolen **berechnet**, nicht gespeichert. Weicht der `architect` davon ab, braucht es einen ADR mit Grund.

### 14.5 Freie Kontakte und Prüfung
- Der Kontaktspiegel zeigt auf Wunsch auch freie Kontakte, erkennbar ohne Seitenangabe. Projekteinstellung, bei bestehenden Projekten aus.
- Neue Regeln:

| Regel | Schwere | Fall |
|---|---|---|
| mehr Kontakte gezeichnet als vorhanden | Warnung | dritter Schließer an einem Gerät mit zweien |
| Anschlussname gibt es am Artikel nicht | Warnung | 43/44 gezeichnet, Artikel hat 13/14 und 21/22 |
| Kontaktart passt nicht | Warnung | 21/22 als Schließer gezeichnet |
| Artikel ohne Funktionen | Hinweis, ab Werk aus | erinnert an fehlende Stammdaten |

### 14.6 Artikel vorschlagen und tauschen
- **Vorschlag:** Für ein gezeichnetes Gerät die Artikel aus dem Stamm nennen, deren Funktionen alles Gezeichnete abdecken, die mit den wenigsten überzähligen Kontakten zuerst. Es wird nichts ohne Klick zugeordnet.
- Der Dialog sagt deutlich, dass nur Kontakte verglichen werden. Strom, Spannung, Leistung und Kurzschlussfestigkeit prüft das Programm nicht.
- **Tausch:** Beim Wechsel des Artikels zeigt eine Vorschau, welche gezeichneten Kontakte übernommen, umbenannt oder nicht abgedeckt werden. Ein Undo-Schritt.

### 14.7 Zwei Lücken, die dasselbe Format berühren
Nur wenn 14.1 bis 14.6 fertig sind. Sonst zurückstellen und in STATUS vermerken.
- Klemmentyp mit eigener Funktion je Ebene, zum Beispiel Etagenklemme mit PE und L.
- Wahlschalter mit gemischten Kontakten: Kontaktart je Durchgang statt je Symbol.

### 14.8 Speichern
- Migration 12, additiv. v1 bis v11 öffnen verlustfrei mit Sicherungskopie. Umsetzschritt 11 auf 12 für JSON-Ordner, Revisionsstände und Makrodateien.
- Der Artikelstamm bekommt Stand 2 mit Sicherungskopie. Eine ältere Programmfassung muss sauber melden, dass die Datei neuer ist.
- Zwischenablage, Makros, Revisionsvergleich, Übersetzung, Abgleich mit dem Stamm und Plugin-Schnittstelle auf das neue Feld prüfen.

## Abnahme M14
- **B1 Durchlauf:** Leeres Projekt, Artikel aus der Vorlage „Schütz 3-polig mit 1 S + 1 Ö“ anlegen, Gerät einfügen, alle Kontakte setzen. Anschlussnamen, Querverweise, Kontaktspiegel und Stückliste stimmen ohne Handeingabe.
- **B2 Hilfskontaktblock:** Zweiten Artikel mit 2 S zuordnen, dann sind genau zwei weitere Schließer frei. Der dritte zusätzliche löst die Warnung aus.
- **B3 Prüfung:** Je Regel ein Fall, der meldet, und einer, der still bleibt.
- **B4 Import:** Tabelle mit 1 000 Artikeln samt Funktionen, darunter fehlerhafte Zeilen. Gute Zeilen kommen an, jede fehlerhafte wird genannt.
- **B5 Vorschlag:** Bei fünf Testartikeln entspricht die Reihenfolge einer von Hand erstellten Erwartung.
- **B6 Bestand:** Projekte, Makros und Stammdateien aus M12 öffnen verlustfrei. Ein Projekt ohne Funktionen sieht pixelgleich aus und meldet nichts Neues.
- **B7 Tempo:** Die Budgets des Lasttests aus M12 gelten weiter, mit Funktionen an allen Geräten.

## Entscheidungen für den Anwender (M14)
1. **Neues Dateiformat, Stand 12.** Danach öffnet die Fassung aus M12 diese Projekte nicht mehr. Empfehlung: ja, jetzt, solange es wenige echte Projekte gibt.
2. **Mehrere Artikel an einem Gerät zählen zusammen.** Empfehlung: ja, sonst sind Hilfskontaktblöcke nicht abbildbar.
3. **Fehlende Kontakte nur melden, nicht sperren.** Empfehlung: ja.

---

# M15 – Ausgabe, Vorlagen, Bibliotheken

## Stand heute

| Punkt | Befund im Code |
|---|---|
| Drucken | nur Handbuchkapitel lassen sich drucken, Pläne nur über den PDF-Umweg |
| PDF | Lesezeichen vorhanden, keine anklickbaren Verweise in `packages/io/src/pdf` |
| Schriftfeld | `TemplatesDialog` kann kopieren, umbenennen, löschen, importieren und exportieren. Gestalten geht nur in der JSON-Datei |
| Bilder | `TemplateGraphic` und die Seitenobjekte kennen nur Linien, Flächen, Texte und Maße |
| Symbolbibliotheken | `CatalogStore` hält importierte Bibliotheken nur bis zum Beenden |
| Makros | neu speichern ja, umbenennen und bearbeiten nein |
| Seiten | immer nur eine Seite offen |

## Aufgaben

### 15.1 Drucken
- `Datei › Drucken …` (`Strg+P`): aktuelle Seite, Auswahl oder ganzes Projekt samt Berichtsseiten, mit Vorschau.
- Skalierung `Wirkliche Größe` oder `An Papier anpassen`. Bei Anpassung steht der Faktor im Dialog, weil der Maßstab eines Aufbauplans dann nicht mehr stimmt.
- Hoch- und Querformat je Seite automatisch. Gleiche Zeichenbefehle wie beim PDF.
- Die Sperren aus ADR 0004, 0068 und 0072 bleiben, keine neue Netzverbindung.

### 15.2 PDF mit Sprüngen
- Anklickbar: Querverweise an Kontakten, Kontaktspiegel, Unterbrechungsstellen, Potenzialverbinder, Zeilen im Inhaltsverzeichnis und Seitenangaben in Berichten.
- Das Sprungziel zeigt die Stelle, nicht nur die Seite.
- Nur Sprünge innerhalb der Datei, keine Netzadressen.
- Liegt das Ziel nicht im Export, entsteht kein toter Verweis.
- Die Ausgabe bleibt deterministisch. Golden-Dateien nur dort erneuern, wo Verweise hinzukommen.

### 15.3 Schriftfeld-Editor
- Rahmen und Schriftfeld im Programm gestalten: Linien, Rechtecke, Texte und Felder setzen, verschieben und in der Größe ändern. Editor-Kern des Symbol-Editors wiederverwenden, soweit er passt.
- Feldquellen aus einer Liste wählen, mit verständlichen Namen und Beispielwert.
- Anzahl der Strompfade und Feldeinteilung einstellbar. Damit entfällt der offene Punkt aus M4.
- Vorschau auf A4 hoch, A3 quer und mit langen Texten.
- Die mitgelieferte Vorlage bleibt geschützt, `Kopieren und bearbeiten` führt direkt in den Editor. Vor dem Speichern steht da, wie viele Seiten die Vorlage nutzen.

### 15.4 Firmenlogo und Bilder
- PNG und JPEG in Schriftfeldvorlagen und als Objekt auf Seiten. SVG-Dateien werden nicht angenommen, weil sie Skripte und Verweise enthalten können.
- Obergrenzen für Dateigröße, Bildpunkte und Gesamtmenge je Projekt, fremde Dateien im Worker prüfen. Metadaten beim Übernehmen entfernen.
- Gleiche Bilder nur einmal in Projekt und PDF ablegen.
- PDF, PNG, SVG-Export und Druck zeigen das Bild. DXF lässt es weg und sagt das.
- Migration 13, additiv, mit allen Umsetzschritten wie in M14.

### 15.5 Bibliotheken, die bleiben
- Importierte Symbolbibliotheken liegen im Benutzerordner und sind nach dem Neustart da, ähnlich wie Makros.
- Verwalten: anzeigen, ersetzen (mit Hinweis auf die Version), entfernen. Benutzte Symbole bleiben im Projekt.
- Symbole im Symbol-Editor auch in eine eigene Bibliothek speichern, nicht nur ins Projekt.
- Eine beschädigte Datei wird übersprungen und genannt, das Programm startet trotzdem.

### 15.6 Makros pflegen
Umbenennen, in einen anderen Ordner verschieben, Beschreibung und Wertesätze ändern. `Zum Bearbeiten öffnen` setzt den Inhalt auf eine leere Seite und speichert ihn unter demselben Namen zurück, nach Rückfrage. Makros über mehrere Seiten bleiben außen vor.

### 15.7 Mehrere Seiten offen
Reiter über der Zeichenfläche, je Reiter eigene Lage und Vergrößerung. `Strg+Tab` wechselt, Mittelklick schließt. Der Sprung über einen Querverweis öffnet auf Wunsch einen neuen Reiter. Zwei Seiten nebeneinander sind nicht Teil von M15.

## Abnahme M15
- **C1 Drucken:** Aufbauplan in wirklicher Größe drucken und nachmessen. Automatisch wird die erzeugte Druckdatei geprüft, das Papier misst der Anwender mit dem Lineal (100 mm, Abweichung höchstens 1 mm).
- **C2 Sprünge:** Im Projekt-PDF führen Kontakt zu Spule, Spule zu Kontakt, beide Seiten einer Unterbrechungsstelle und das Inhaltsverzeichnis an die richtige Stelle. Der Test liest die Ziele aus der Datei, der Anwender klickt einmal in seinem PDF-Programm.
- **C3 Schriftfeld:** Vorlage kopieren, Logo einsetzen, auf 10 Strompfade stellen und zuweisen, ohne JSON zu öffnen. Querverweise nennen danach die neuen Pfade.
- **C4 Bibliothek:** Importieren, beenden, starten: Die Bibliothek ist da. Mit einer absichtlich beschädigten Datei startet das Programm mit Hinweis.
- **C5 Bilder:** Zehn Seiten mit demselben Logo vergrößern Projekt und PDF nur um ein Bild. Zu große und manipulierte Dateien werden abgelehnt.
- **C6 Großes Projekt:** Das Projekt-PDF des Lasttests mit rund 8 500 Blättern entsteht weiterhin, auch mit Sprüngen. Dauer messen und in STATUS nennen.

## Entscheidungen für den Anwender (M15)
1. **Dateiformat Stand 13 wegen der Bilder.** Empfehlung: ja. Alternative: Bilder weglassen, dann bleibt es bei Stand 12.
2. **`Strg+P` für Drucken.** Im Handbuchfenster druckt es weiter das Kapitel.

---

# Gilt für alle drei

**Fertig heißt:** Abnahme erfüllt, `pnpm run ci` und E2E grün, Reviewer-Freigabe, Handbuch, FEATURES, STATUS und ARCHITECTURE nachgezogen, neue ADR ab 0081. Danach einen neuen Installer bauen und dem Anwender in drei Sätzen sagen, was er ausprobieren soll.

**Kein Datenverlust:** Vor jeder Formatänderung Fixture des alten Stands einfrieren. Alte Projekte öffnen, speichern, erneut öffnen und vergleichen.

**Rechtliches:** Keine Artikeldaten, Symbole oder Dateiformate von EPLAN, WSCAD oder anderen Herstellern übernehmen. Vorlagen in M14 sind neutral und selbst erstellt.

## Bewusst nicht enthalten

| Punkt | Grund |
|---|---|
| 3D-Schaltschrank, Bohrbilder, Maschinendaten | groß, für die ersten eigenen Projekte nicht nötig |
| Mehrbenutzerbetrieb und Rechte | vom Anwender zurückgestellt (ADR 0061, 0062) |
| Öffnen von EPLAN-Projekten | geschlossenes Format, durch `CLAUDE.md` ausgeschlossen |
| Online-Artikelportal | keine Datenquelle, Offline-Grundsatz |
| Auslegung von Schutzgeräten und Leitungen, Kurzschluss- und Wärmeberechnung | braucht belegte Fachdaten und eigene Prüfung |
| Geräte- und Strukturkästen, änderbare Tastenkürzel | sinnvoll, aber nach M15; Reihenfolge nach dem Probeprojekt |

## Offen aus M12, unabhängig davon
- Prüfung des Installers auf einem zweiten PC (`docs/AUSLIEFERUNG.md`)
- Fachliche Durchsicht der Norm-Regeln, Kennbuchstaben, Wechsler sowie Fluid- und Verfahrenssymbole
- Austausch mit einem echten CAD- und SPS-Programm
