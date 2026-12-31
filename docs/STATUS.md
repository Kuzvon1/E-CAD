# Status

Stand: 2026-12-31 – Führung beim ersten Start und Tutorial (0.16.0) fertig.

## Aktueller Meilenstein
Keiner in Arbeit. M0 bis M15 und der Auftrag „Führung und Tutorial“ sind umgesetzt; weiteres ist nicht beauftragt.

Arbeit immer von `origin/main` abzweigen. Der alte lokale Branch `main` trägt die unbereinigte Historie und wird nie gepusht oder gemergt.

## Nächster Schritt
Anwender startet 0.16.0 (die Führung erscheint einmal), arbeitet das Tutorial durch und meldet, wo es hakt.

Aus M15 noch offen:
- Aufbauplan in wirklicher Größe drucken und 100 mm mit dem Lineal nachmessen (höchstens 1 mm Abweichung). Auf einem echten Drucker ist noch nichts geprüft.
- Im Projekt-PDF einmal auf einen Querverweis klicken.
- Eigenes Logo in eine Kopie des Schriftfelds setzen und allen Seiten zuweisen (Handbuch 02).

Danach entscheidet er über das nächste Ziel. Vorschläge aus der Vorgabe: Geräte- und Strukturkästen, änderbare Tastenkürzel.

Unabhängig davon offen aus M12:
1. Anwender: Prüfanleitung in `docs/AUSLIEFERUNG.md` auf einem zweiten PC abarbeiten (etwa 20 Minuten). Danach kann die Version 1.0.0 heißen.
2. Anwender: Durchsicht der Fluid- und Verfahrenssymbole und des Wechslers, DXF im CAD-Programm, AR APC im SPS-Programm (`tmp/m9-beispiele/`, nicht in Git).

## Was 0.16.0 liefert (Führung und Tutorial)
Auftrag des Anwenders vom 2026-12-31, ohne eigenen Meilenstein, ADR 0100.
- **Führung** (`renderer/tour`): 13 Schritte über alle Teile des Fensters, mit Maus oder Tastatur, deutsch und englisch. Erscheint einmal von selbst, auch nach einer Aktualisierung; danach über `Hilfe › Führung durch das Programm`.
- **Tutorial** (`docs/handbuch/de/tutorial-*.md`, `Hilfe › Tutorial`): zehn Teile mit zwölf Bildern an einem Förderbandantrieb, von den Artikeln über Hauptstrom, Steuerung, Kabel, SPS und Schrank bis zu Stückliste, PDF, Revision und Makro. Nur deutsch.
- **Fehler behoben:** Das Kabelfenster speicherte die Länge hundertfach zu groß (1/100 mm statt mm), Stückliste und Kabelplan zeigten 1200 m statt 12 m. Vorhandene Projekte ändern sich nicht von selbst, weil sich richtige und falsche Werte nicht unterscheiden lassen (Hinweis im Handbuch 07).
- Dateistand bleibt 13, keine neuen Abhängigkeiten.
- Tests: E2E `tour`; E2E `tutorial` spielt alle zehn Teile mit den Werten aus dem Text nach und prüft Netze, Adern, Stückliste und „ohne Befund“. typecheck, lint, format und build grün; 8467 Vitest (dazu 3 übersprungen) und 37 Zeitbudget-Tests im eigenen Lauf; 265 E2E gegen das gepackte Programm, davon 25 Leistungstests allein. Im ersten Lauf lag beim Lasttest eine einzelne Pause beim Loslassen bei 123 ms (Budget 100), die Wiederholung ergab höchstens 67 ms.
- Installer: `apps/desktop/release/ECAD Studio Setup 0.16.0.exe` (nicht in Git), SHA-256 `63f155e5e5863ef04674ce1393468242a9bdd27164618488b0cb6179b86018fb`, gebaut aus 65c4088. Selbsttest des enthaltenen Programms 12 von 12; die Installation selbst wurde nicht ausgeführt.
- Kein eigener Reviewer-Gang, der Umfang ist klein.

## Was M15 liefert
- **Drucken** (ADR 0092): `Datei › Drucken …` (`Strg+P`) mit Vorschau, aktuelle, ausgewählte oder alle Seiten samt Berichten, wirkliche Größe oder an das Papier angepasst mit Faktor. Papier und Bogenzahl stehen im Dialog. Ausgabe auch in eine Datei, ohne Drucker.
- **PDF mit Sprüngen** (ADR 0093): Querverweise, Kontaktspiegel, Unterbrechungsstellen, Potenzialverbinder, Inhaltsverzeichnis und Seitenangaben in Berichten. Ziele nur innerhalb der Datei. Der Kabelplan hat keine Pfadspalte und keine Sprünge.
- **Schriftfeld-Editor** (ADR 0096): Linien, Rechtecke, Texte, Felder und Bilder, Strompfade und Feldeinteilung, Vorschau, Wirkung vor dem Speichern, „Allen Seiten zuweisen …“ in einem Undo-Schritt.
- **Logo und Bilder** (ADR 0094): PNG und JPEG auf Seiten und in Vorlagen, eigener Leser im Worker, Metadaten werden entfernt, gleiche Bilder einmal gespeichert. SVG und CMYK werden abgelehnt.
- **Symbolbibliotheken** (ADR 0097) bleiben im Benutzerordner, mit Verwaltung und Speichern eigener Symbole. Beschädigte Dateien werden genannt, das Programm startet.
- **Makros** (ADR 0098): Angaben ändern, Zeichnung in der Werkstatt bearbeiten, Zwischenstand übersteht einen Absturz. Speichern trifft nie das Projekt.
- **Reiter** (ADR 0099): bis zu 20 Seiten mit eigener Lage, die Leiste erscheint ab zwei Seiten.
- **Persistenz** (ADR 0095): Dateistand 13 mit Sicherungskopie. 0.14.0 öffnet neue Projekte und JSON-Ordner nicht. Makros und Vorlagen ohne Bild bleiben austauschbar. Keine neuen Abhängigkeiten.
- Abnahme: C1 `desktop/test/m15Print`, E2E `m15-print` (100 mm ± 0,1 mm in der Druckdatei), Papier **offen (Anwender)**; C2 `desktop/test/m15Links`, E2E `m15-links`, Klick im PDF-Programm **offen (Anwender)**; C3 E2E `m15-c3`, `m15-assign`; C4 E2E `m15-libraries`; C5 `desktop/test/m15Images`, `io/test/image`, E2E `m15-images`; C6 E2E `m12-load-perf`; Bestand `desktop/test/m15Existing` (v1 bis v12 wie unter 0.14.0).
- Review `docs/reviews/M15-review.md`: zwei Gänge, kein Datenverlust, fünf wichtige Befunde behoben.
- Tests (2026-12-31): typecheck, lint, format und build grün; 8457 Vitest (dazu 3 übersprungen) und 37 Zeitbudget-Tests im eigenen Lauf; 261 E2E gegen das gepackte Programm, davon 25 Leistungstests allein; 32 E2E laufen nur auf Aufruf.
- Installer: `apps/desktop/release/ECAD Studio Setup 0.15.0.exe` (nicht in Git), SHA-256 `52e4eac9a2a9f29d6c7df6623d6aa0b34ee423f59cd0297ac4d32827d806ea81`, gebaut aus 26a22e1. Selbsttest des enthaltenen Programms 12 von 12; die Installation selbst wurde nicht ausgeführt.

| Leistung (2026-12-31) | gemessen | Budget |
|---|---|---|
| Projekt-PDF des Lasttests mit 6 180 Blättern und 147 020 Sprüngen (C6) | 19,9 s, 21 MB | 30 s, 80 MB |
| Speicher aller Prozesse dabei, Spitze | 1,9 GB | – |
| Lasttest: Loslassen, Ziehen, jeweils längstes | 62 ms, 21 ms | 100 ms, 33 ms |
| Reiter wechseln, 500 Objekte | 14 ms | 100 ms |
| Druckdatei mit 100 Blättern A3, je 500 Objekte | 9,8 s | 5 s (Annahme, **gerissen**) |
| 20 eigene Bibliotheken zu 1 MB, bis die Liste steht | 1,9 s | 1,5 s (Annahme, **gerissen**) |

Die beiden gerissenen Werte waren Annahmen der Planung und gelten als hinnehmbar: Der Druck zeigt seinen Fortschritt und lässt sich abbrechen, die Bibliotheken laden nach dem Start, ohne die Oberfläche aufzuhalten. Der Lasttest hat mit den heutigen Vorlagen 6 180 statt rund 8 500 Blätter.

## Was M14 liefert
- **Funktionen am Artikel** (ADR 0085): Spule, Kontakte und Anschlüsse mit Bezeichnung. „Nicht erfasst“ und „hat keine“ sind verschieden. Eingabe über den Editor, 28 neutrale Vorlagen, Vorlage auf mehrere Artikel oder Importspalte „Funktionen“ in Kurzschreibweise (ADR 0088).
- **Gerät aus dem Artikel einfügen:** Hauptsymbol setzen, danach die übrigen Funktionen nacheinander. Die Geräteliste zeigt gezeichnete und freie Funktionen, freie lassen sich auf das Blatt ziehen.
- **Kontakte aus dem Vorrat** (ADR 0086, 0087): Neue Kontakte nehmen die nächste freie passende Funktion, mehrere Artikel und Zubehör zählen zusammen. Ohne Angabe am Artikel zählt das Programm wie in M13.
- **Freie Kontakte im Kontaktspiegel** (Projekteinstellung, ab Werk aus) und fünf Prüfregeln (ADR 0091).
- **Artikel vorschlagen und tauschen** (ADR 0089): mit Vorschau der Umbenennungen, ein Undo-Schritt. Verglichen werden nur Kontakte und Anschlüsse.
- **Etagenklemmen** mit Funktion je Ebene, **Wahlschalter** mit gemischten Kontakten. Schaltzeichen für den Überlastkontakt 97/98.
- **Bedienung:** Bäume lassen sich mit der Maus aufklappen, die Statuszeile hat eine feste Höhe.
- **Persistenz** (ADR 0090): Dateistand 12, Artikelstamm Stand 2, Makros Version 2, je mit Sicherungskopie bzw. Lesen der alten Fassung. 0.13.0 öffnet nichts davon. Keine neuen Abhängigkeiten.
- Abnahme: B1 und B2 `core/test/acceptance/m14/{flow,block}`, `desktop/test/m14Accept`, E2E `m14-insert`; B3 `core/test/rules/check/articleFunctions`; B4 `io/test/importFunctions`, E2E `m14-articles`; B5 `acceptance/m14/suggest` mit von Hand geschriebener Erwartung; B6 `db/test/{m14migration,articleLibraryV2}`, `desktop/test/m14Existing` (v1 bis v11 gleich wie vorher); B7 E2E `m12-load-perf` mit Funktionen an 13 250 Geräten, `core/test/deviceFunctions/perf`.
- Review `docs/reviews/M14-review.md`: drei Gänge. Der erste fand vertauschte Anschlüsse an Netzteil, Motor und Sensor, der zweite Fehler, die durch die Korrekturen entstanden. Seitdem prüft `core/test/deviceFunctions/properties.test.ts` Eigenschaften über alle Vorlagen und Zufallsartikel.
- Tests (2026-12-30): typecheck, lint, format und build grün; 8036 Vitest (dazu 3 übersprungen, Zeitbudget-Tests in einem eigenen Lauf) und 214 E2E gegen das gepackte Programm, davon 19 Leistungstests allein; 26 Bildläufe für das Handbuch laufen nur auf Aufruf.
- Leistung im Lasttest mit Funktionen: Loslassen höchstens 75 ms (Budget 100), Ziehen höchstens 19 ms (Budget 33). Vorschlag aus 100 000 Artikeln rund 0,6 s.
- Installer: `apps/desktop/release/ECAD Studio Setup 0.14.0.exe` (nicht in Git), SHA-256 `5331470399bb4e01090ef68bd5f983f1683ffc0903b6b339e0be7c22b3b526fb`, gebaut aus 4bd0528. Selbsttest des enthaltenen Programms 11 von 11; die Installation selbst wurde nicht ausgeführt.

## Was M13 liefert
- **Kontakte nummerieren** (ADR 0081): Kommt ein Kontakt zu einem Betriebsmittel, erhält er die nächste freie Ordnungsziffer, beim Platzieren, Zuordnen, Einfügen, bei Makros und beim Duplizieren einer Seite. 95 bis 98 und mehrpolige Hauptkontakte zählen nie. Schon gezeichnete Kontakte ändern sich nicht.
- **Symbol in eine Leitung setzen** (ADR 0082): auch mehrpolig, mit Vorschau, ein Undo-Schritt. Querschnitt und Farbe gelten auf beiden Seiten, die Kabelader nur auf einer; doppelte Nummern werden gelöscht und in der Statuszeile genannt. `Löschen und Leitung schließen` nennt bei Ablehnung den Grund.
- **Automatisch verbinden** (ADR 0083): fluchtende freie Anschlüsse, ab Werk aus, beschrifteter Schalter in der Werkzeugleiste und unter `Ansicht`. Nie zwischen verschiedenen Potenzialen, auch nicht über Schaltglieder.
- **Texte verschieben** (ADR 0084): mit der Maus oder den Pfeiltasten, einzeln oder je Symbol zurücksetzbar; gleiche Lage in Bild, PDF, DXF und SVG.
- **Seiten blättern** mit `Bild auf` und `Bild ab`.
- **Verschieben auf großen Seiten:** Beim Ziehen zeichnet das Programm nur geänderte Bereiche (Nachtrag in ADR 0075), Median je Bild 46 → 7 bis 10 ms.
- **Tests räumen auf:** ein Temp-Ordner je Lauf, der danach verschwindet (`test/tempRoot.ts`).
- Dateistand bleibt 11, keine Migration, keine neuen Abhängigkeiten.
- Abnahme: A1 `core/test/rules/contactNumbering`, `acceptance/m13/contacts`, E2E `m13-contacts`; A2 `textPlacement` in core, render, io, db, E2E `m13-texts`; A3 `acceptance/m13/insert` (Netzliste von Hand), E2E `m13-wiring`; A4 `acceptance/m13/connect`, E2E `m13-wiring`, `m12-handbook`; A5 vorhandene Golden und Fixtures unverändert; A6 E2E `m13-wiring-perf`, `m13-texts-perf`, längster Schritt 27 ms bei 33 ms Budget.
- Review `docs/reviews/M13-review.md`: drei Gänge. Die ersten beiden fanden drei Fälle, in denen Klemmen 24V und 0V verbunden hätten, behoben und mit Zufallstests abgesichert.
- Tests: typecheck, lint, format und build grün; 7172 Vitest (dazu 3 übersprungen, Zeitbudget-Tests in einem eigenen Lauf) und 194 E2E gegen das gepackte Programm, davon 18 Leistungsspecs allein; 19 Bildläufe für das Handbuch laufen nur auf Aufruf (2026-12-30).
- Installer: `apps/desktop/release/ECAD Studio Setup 0.13.0.exe` (nicht in Git), SHA-256 `b33bb688af4a1bc29aa21d6e76a6d925082e329a09eda3f30c0e59f38375b4d9`, gebaut aus d4c9a26. Nicht installiert und nicht auf GitHub veröffentlicht.

## Was M12 liefert
- **Zeichnen** (ADR 0075): Beim Zoomen und Verschieben zeigt das Programm ein fertiges Zwischenbild, danach das volle Bild (pixelgleich geprüft).
- **Große Projekte** (ADR 0076): Listen hängen nur sichtbare Zeilen ein, Berichte rechnen in Stücken, der freigegebene Stand entsteht im Worker, während des Ziehens wird nichts kopiert.
- **Berichte** (ADR 0077): Umbruch in der Zelle mit Fortsetzung auf der Folgeseite statt unlesbarer Stauchung; Beträge, Mengen und Werte mit Einheit werden nie getrennt. Projekt-PDF bis 20 000 Blätter.
- **Schienen und Kanäle in der Stückliste** (ADR 0078): Zuweisung im Schrankfenster, je Profil ein Artikel, ohne Verschnitt. Keine Migration, Dateistand bleibt 11.
- **Annahmen:** Füllgrad, Abstand, Ersatzmaße und geschätzte Längen tragen dort, wo sie wirken, das Zeichen „Annahme“; „Auf Startwerte zurück“ in den Projekteinstellungen.
- **Wiederherstellung** (ADR 0073): Nach einem Absturz bietet der Start die ungespeicherte Arbeitskopie an, speichert nie von selbst. Kopien mit Änderungen verfallen frühestens 14 Tage nach dem ersten „Später“.
- **Absturzprotokoll und Diagnosepaket** (ADR 0074): nur lokal, ohne Projektinhalte, Namen und Pfade, mit Vorschau.
- **Bedienung** (ADR 0080): alles per Tastatur, F6 zwischen Bereichen, Übersicht der Kürzel, Fokus in Dialogen, Kontrast, Zoom der Oberfläche 80 bis 200 %.
- **Handbuch:** 21 Kapitel deutsch, Kurzfassung englisch, im Programm mit F1, Suche und 21 Bildern. Ein Test verlangt jedes Menü, jede fertige Funktion und jedes Kürzel; das Einstiegsbeispiel läuft als E2E.
- **Auslieferung** (ADR 0071, 0072, 0079): Windows-Installer je Benutzer ohne Adminrechte, `.ecad` per Doppelklick, `app://` statt `file://`, Fuses gesperrt, Selbsttest `--self-test`. Aktualisierung nur als Konzept.
- Abnahme ROADMAP: (a) Installer – Lauf am 2026-12-29 mit bereinigter Umgebung: installieren, Selbsttest 11 von 11, Doppelklick, darüberinstallieren, deinstallieren, danach keine Reste; **zweiter PC offen**. (b) Lasttest – E2E `m12-load-perf`, alle Budgets eingehalten. (c) Handbuch – `test/manual.test.ts`, E2E `m12-handbook`.
- Installer: `apps/desktop/release/ECAD Studio Setup 0.12.0.exe` (nicht in Git), 107 MB, SHA-256 `9a0f8b90e85a4985a880e7ce59aa5acce78d5084741045ab5eb2b26f2423678a`, gebaut aus 11f07bc.
- Tests: Im Gesamtlauf der E2E fiel einer durch, weil der Test die Datei zu früh las; angepasst und grün. Testfenster sind seit 2026-12-28 unsichtbar und ohne Fokus (`testWindow.ts`).

| Lasttest, 500 Seiten, 76 500 Objekte, ohne Grafikkarte | vorher | jetzt |
|---|---|---|
| Bildabstand beim Zoomen (Seite mit 2 000 Symbolen und 3 000 Leitungen) | 48,6 ms | 13,9 ms |
| Ein Schritt beim Ziehen, längster | rund 240 ms | 16 ms |
| Fenster steht beim Loslassen | 230–400 ms | höchstens 55 ms |
| Verschieben mit angelegten Berichten | 800 ms | 64 ms |
| Main steht beim Freigeben | 0,8 s | 34 ms |
| Öffnen bis zur gezeichneten Seite | – | 3,1 s |
| Projekt-PDF mit rund 8 500 Blättern | scheiterte | 17 s |

## Was M11 liefert
- **Makros** (ADR 0065): Auswahl als Makro speichern, mit abzufragenden Werten und Wertesätzen; Makrobibliothek mit Ordnern, Import und Export (`*.ecadmacro.json`); Einfügen mit Vorschau am Cursor, neuen Kennzeichen, Adern, Klemmen, SPS-Kanälen und Artikeln, je Einfügen ein Undo. Teile lassen sich an vorhandene Geräte hängen. „Das entsteht“ nennt vorher neue Kennzeichen und Verbindungen.
- **Seitenarten** (ADR 0066): Übersichtsplan (einpolig), Fluidplan und Fließbild. Dieselben Betriebsmittel, Querverweise zur Hauptdarstellung, aber nie Teil von Netzliste, Verbindungen, Kontaktspiegel und Verdrahtung. Linienarten je Seitenart, eigene Prüfregeln.
- **Symbole** (ADR 0067): 305 in vier Bibliotheken, neu 31 für den Übersichtsplan, 20 Gebäudeautomation, 56 Fluidtechnik, 20 Verfahrenstechnik. Fachprüfung in `docs/reviews/M11-symbol-fachpruefung.md`.
- **Kontaktsymbole korrigiert** (Anwender, 2026-12-23): Drehpunkt unten, Zusatzzeichen am festen Kontakt, Öffner rechts. Anschlüsse und Durchgänge unverändert; bestehende Projekte über „Symbole aus Bibliothek aktualisieren“.
- **Plugins und Skripte** (ADR 0068, 0069): abgeschottet ohne Dateien, Netz und Oberfläche, Rechte mit Zustimmung, Grenzen für Zeit, Speicher und Datenmenge, abbrechbar. Schnittstelle 1.0 mit Typdatei. Beispiel-Plugin mit Anleitung in `examples/plugins/funktionstexte/`, drei Beispielskripte im Programm.
- **Persistenz** (ADR 0070): Dateistand 11 ohne neue Tabellen; v1 bis v10, JSON-Ordner und Revisionsstände bleiben lesbar. Keine neuen Abhängigkeiten.
- Abnahme ROADMAP: (a) Makro mit Auto-BMK – `core/test/macro` (Netzlisten von Hand), E2E `m11-macros` G1; (b) Plugin-Beispiel lauffähig – E2E `m11-plugins` G3, Skripte G4. Dazu E2E G2 (Seitenarten), `m11-sandbox`, `m11-hostile`, `m11-gaps`, `core/test/acceptance/m11`.
- Tests: 6694 Vitest-Tests (dazu 3 übersprungen), 130 Playwright-E2E-Tests (2026-12-28). Im Gesamtlauf rissen zwei Zeitbudgets (`articleLibraryPerf`, `compare` mit 500 Seiten) und der Bildvergleich `m4-xref` G2; allein wiederholt waren alle drei grün (G2 dreimal). Die fünf Leistungsspecs liefen allein und grün.
- Leistung: Netze mit 76 500 Objekten 114 → 117 ms, Verbindungen 184 → 193 ms, Querverweise 54 → 50 ms gegenüber M10; Makro mit 47 Objekten 15 ms, das hundertste auf derselben Seite 66 ms; Makroliste mit 1 000 Dateien nach Programmstart 0,7 s; Sandbox startet in 0,1 s und braucht 99 MB; während der Angriffstests antwortet das Programm in höchstens 178 ms.

## Was M10 liefert
- **Regelprüfung** (ADR 0058, 0059): 20 neue Regeln, darunter 9 `norm.*` (Farben PE/N, geschalteter Schutzleiter, Schutzleiterklemme …) als Warnung oder Hinweis. Einstellungen je Regel, eigene Regeln per Formular mit Treffervorschau, Regeldatei `*.ecadrules.json`, Ausnahmen je Befund mit Begründung; wird der Befund gefährlicher, erscheint er wieder.
- **Revisionen** (ADR 0060): beginnen, prüfen, freigeben, vergleichen. Jede Freigabe legt den vollständigen Stand gepackt in der Projektdatei ab. Danach ist das Projekt gesperrt, bis eine neue Revision beginnt (`checkEditAllowed`, `document/editGuard.ts`, auch für Undo, Redo und Importe). Seitenliste mit geänderten und abgeleiteten Seiten, gegen das gezeichnete Bild geprüft.
- **Berichte und Schriftfeld:** Revisionsliste (auch als Berichtsseite), Vergleichsbericht als PDF, CSV, XLSX; Vorlage „mit Änderungsliste“ mit drei Zeilen im Schriftfeld.
- **Übersetzungen** (ADR 0063): Wörterbuch je Projekt, Übersetzungsmanager, Austausch als CSV und XLSX mit Vorschau, Ansicht in Fremdsprache nur zum Lesen, Sprachwahl in den Exporten. Fehlt eine Übersetzung, steht der Quelltext da.
- **Persistenz** (ADR 0064): Migration 10, additiv; v1 bis v9 öffnen verlustfrei mit Backup. JSON-Ordner aus M9 (Stand 9) bleiben lesbar. Keine neuen Abhängigkeiten.
- **Zurückgestellt** (Anwender, 2026-12-23): Zusammenführen von Kopien und Rollen (ADR 0061, 0062).
- Abnahme ROADMAP: (a) Revisionsbericht stimmt – von Hand geschriebene Erwartung in `core/test/fixtures/m10/revision`, `reports/test/revisionReports`, `render/test/revisionPages`, E2E m10-revision; (b) 20+ Fehlerfälle – F1 bis F32 in `core/test/acceptance/m10`.
- Tests: 5372 Vitest-Tests (dazu 2 übersprungen), 89 Playwright-E2E-Tests (2026-12-23). `articleLibraryPerf` riss im Gesamtlauf das Zeitbudget und war allein grün; `m4-xref` G2 (Bildvergleich) fiel in einem Lauf unter Fremdlast einmal durch, danach sechsmal allein und im zweiten Gesamtlauf grün.
- Leistung (Median aus drei Läufen, 500 Seiten, 76 600 Objekte): Stand packen 0,9 s, 5,8 MB; Vergleich 0,3 s, ungünstigster Fall 0,8 s; Sprachsicht 39 ms; Regelprüfung mit 100 Seiten 278 ms.

## Was M9 liefert
- **PDF:** ganzes Projekt als Vektor-PDF in Blattreihenfolge mit Lesezeichenbaum (ADR 0051).
- **DXF** (ADR 0052): Export jeder Seitenart und der Montageflächen 1:1, Import mit Vorschau (Einheit, Maßstab, Lage, Layer) als Grafik in einem Undo-Schritt.
- **Bilder:** Seiten als SVG und PNG.
- **Excel** (ADR 0053): Beschriftungsmappe mit Rückimport (Vorschau, Konflikte einzeln wählbar), alle 13 Berichte als XLSX; sehr lange Aufzählungen laufen auf Folgezeilen weiter.
- **JSON-Ordner** `*.ecadjson` für Git (ADR 0054), deterministisch, Rückimport verlustfrei.
- **AutomationML nach AR APC 1.4.0** (ADR 0056, 0057) als zweites Profil neben dem eigenen, mit Hinweisen auf Verluste. Zustimmung des AutomationML e. V. mit zwei Auflagen (Quellenangabe in `NOTICE`, keine Originalbibliotheken).
- **Worker** im Main-Prozess für Schreiben und Lesen (ADR 0055); Schriftfeldtexte bleiben im Feld; Seitenliste und Berichtsbaum rollen getrennt. Keine Datenbankmigration, keine neuen Abhängigkeiten.
- Abnahme ROADMAP: (a) DXF-Roundtrip – `io/test/dxf` (200 Zufallsseiten), `desktop/test/m9Acceptance`, E2E m9-exchange G2; (b) PDF-Golden – `io/test/pdf`, E2E G1; (c) JSON deterministisch – `io/test/projectJson`, `m9Acceptance` (v1 bis v9 bytegleich), E2E G4.
- Echtes Excel 16: Beschriftungsmappe und Stückliste ohne Reparatur geöffnet, alle Zellen gleich; nach Ändern, Sortieren und Speichern zeigt die Vorschau genau die zwei Änderungen. Die Stückliste mit Folgezeilen wurde nicht in Excel geöffnet.
- Tests: 4899 Vitest-Tests, 85 Playwright-E2E-Tests (2026-12-23). E2E ohne die Zeitmessungen mit vier Workern (1,3 min), danach `perf`, `perf-symbols` und `m3-check` allein (2,5 min).
- Leistung: Projekt-PDF mit 500 Seiten 0,6 s, 500 DXF 1,7 s, JSON-Export und -Import je 1,4 s; Perf-E2E G7 Bildabstand 48,5 ms (die 55,5 ms vom Vortag waren Fremdlast).

## Was M8 liefert
- `packages/core`:
  - Schrankmodell (ADR 0045): Schrank je Ort → Montageflächen (Platte, Tür, Seitenwand) → Hutschienen und Kabelkanäle; je Betriebsmittel höchstens eine Platzierung, auf der Schiene als Abstand vom Schienenanfang. Alles in wirklichen Maßen.
  - Bauteilmaße aus dem Projektartikel (ADR 0046), Klemmenleisten aus der Summe ihrer Einträge; ohne Maß Ersatzmaß, gestrichelt mit `?` und Befund.
  - Kollision, Mindestabstand, Überstand, Tiefe, Steckplatzfolge, nicht platziert (ADR 0048) als 11 Regeln `cabinet.*`, dieselbe Rechnung für Ziehvorschau und „Projekt prüfen“.
  - Verdrahtungsmodell (ADR 0049): Leitungen im Schrank mit geschätzter Länge über das Kanalnetz, Potenzialketten je Querschnitt als Vorschlag, PE und PEN nie als Kette, Kanalfüllgrad.
  - Befehle, Lösch-Kaskaden, Eigenschaften, Schrankbaum, Zwischenablage.
- `packages/db`: Migration 9 (ADR 0050), v1–v8 öffnen verlustfrei mit Backup.
- `packages/render`: maßstäbliche Schrankansicht mit Maßketten auf der Seite und im Fenster.
- `packages/reports`: Verdrahtungsliste (`VDL`), Beschriftungsliste (`BSL`), Kanalbelegung (`KBL`), auch als Berichtsseiten mit Vorlagen und als CSV.
- `apps/desktop`: Fenster „Schaltschrankaufbau“ (Assistent, Ziehen mit Fang, Eingabe als Zahl, Schiene/Kanal aufziehen, Befunde mit Sprung, Füllgrad), Aufbauplan-Seite anlegen, Ansicht im Seiteneditor, „Aufbauplan als PDF“, Projekteinstellungen „Schaltschrank“.
- Abnahme ROADMAP: (a) Aufbauplan des Beispielschranks mit Maßen als PDF – `render/test/cabinet`, `io/test/cabinetPlan` (Platte 100 × 140 mm und Tür 112 × 152 mm im PDF nachgemessen, 1:5), E2E m8-plan (G2); (b) Kollisionstests – `core/test/cabinet/check*` (K1–K12), `m8qa`, E2E m8-cabinet (G1). Listen gegen von Hand erstellte Tabellen (`packages/core/test/fixtures/m8/`).
- Tests: 4339 Vitest-Tests (282 Dateien), 76 Playwright-E2E-Tests (2026-12-22).
- Leistung (1000 Betriebsmittel, davon 500 im Schrank mit 60 Klemmenleisten): Aufbau mit Prüfung ≈ 8 ms, Verdrahtung ≈ 19 ms, Zeichenfläche ≈ 8 ms, Ziehen je Mausbewegung ≈ 7 ms (nur Rechnung), Regelprüfung 73 statt 46 ms.

## Was M7 liefert
- `packages/core`:
  - SPS-Hardware (ADR 0039): Station (Steuerung oder dezentral) → Baugruppe = Betriebsmittel (`-A2`) mit Rack/Steckplatz → Kanäle mit Signalart, Anschlüssen, Symbolname, Kommentar, Nennsignal. SPS-Symbole sind Darstellungen mit Kanalzuordnung je Anschluss. Herstellerneutrale Baugruppenvorlagen.
  - Adressen (ADR 0040): neutral als Byte/Bit gespeichert, Schreibweise je Projekt umschaltbar (`E0.0`, `I0.0`, `%IX0.0`), Worte zählen in Bytes (`EW64`/`%IW64` = Byte 64 und 65); Adressvergabe ab Startbyte, dezentrale Stationen im Adressraum ihrer Steuerung.
  - Kanalbelegung (ADR 0041): Sensor/Aktor je Kanal aus den Netzen berechnet (über Klemmen, Stecker, Kabel, Kontakte), Versorgungsnetze auch hinter Sicherungen gesperrt; nie gespeichert.
  - Vorprüfung beim Platzieren (nächster freier Kanal, Signalart, belegt), Befehle, Kaskaden, Zwischenablage, Eigenschaftenfenster, Navigatorbaum, 9 Regeln `plc.*`.
  - Busteilnehmer (ADR 0043): Netzwerk, Protokoll als Freitext, Teilnehmeradresse und Stationsname.
- `packages/db`: Migration 8 (ADR 0044), v1–v7 öffnen verlustfrei mit Backup.
- `packages/io`: SPS-Austausch CSV und AutomationML (CAEX 3.0, eigene Rollenbibliothek, ADR 0042), schreiben und lesen; CSV übersteht Öffnen und Speichern in deutschem Excel (mit Excel 16 geprüft). Keine neuen Abhängigkeiten.
- `packages/reports`: SPS-Belegungsliste, Adressübersicht, Busteilnehmerliste, auch als Berichtsseiten mit Vorlagen.
- `packages/symbols`: Adresse an 14 Kanalsymbolen, Symbolname und Kommentar an Einkanalsymbolen (umbrochen, höchstens 18 mm breit).
- `apps/desktop`: Fenster „SPS und Bus“ (Hardware, Netzwerke), Dialog beim Platzieren, Navigator-Register „SPS“, Projekteinstellung Adressschreibweise, Export/Import mit Vorschau (neu, geändert alt → neu, übersprungen, nicht in der Datei; löscht nie), Spaltennamen im Vorlagen-Editor.
- Abnahme ROADMAP: (a) Kanalbelegung beim Platzieren geprüft und ausgewertet – `core/test/plcPlacement`, `core/test/plc/assignments*`, E2E m7-plc (G1); (b) Export wieder importierbar – `io/test/plcExchange`, `core/test/plc/import`, `desktop/main/plc/plcAcceptance`, E2E m7-exchange (G2). Berichte gegen von Hand erstellte Tabellen (`packages/core/test/fixtures/m7/`).
- Tests: 3885 Vitest-Tests (247 Dateien), 72 Playwright-E2E-Tests (2026-12-22).
- Leistung (100 Seiten, 2000 verdrahtete Kanäle): Belegung ≈ 18–24 ms, Regelprüfung ≈ 114–128 ms, Belegungsliste ≈ 20–28 ms, Kanaländerung ≈ 5 ms; Import 10 000 Kanäle Vorschau und Übernahme je ≤ 0,15 s (nur core).

## Was M6 liefert
- `packages/core`:
  - Artikelmodell (ADR 0034/0035): Projektartikel als Kopie aus dem Stamm (Hersteller, Typ, Bestellnummer, Bezeichnung, Preis in 1/10 000 je Währung, Maße B/H/T, Datenblatt-Link nur http/https, ECLASS-ID und -Version, Warengruppe, Merkmale, Zubehör), Zuordnungen an Betriebsmittel, Klemmen/Pins, Brücken, Zubehör, Klemmentypen (Teil und Endplatte), Kabel und Kabeltypen (je m), Menge in 1/1000, Projektvariante (z. B. „USA“) je Besitzer und Zweck.
  - `resolveArticleUsages` (Vererbung über Typen, Einzelabweichung, Zubehör, Varianten, Meterware), Befehle für Artikel, Zuordnungen und Berichtsdefinitionen, Lösch-Kaskaden, Zwischenablage mit Artikeln, Eigenschaftenfenster-Gruppe „Artikel“, Navigator-Artikelbaum, Abgleich mit dem Stamm (`diffProjectArticles`).
  - Ebenen-Schreibweise N3 (Anwender 2026-12-21): Mehrstockklemmen immer mit Ebene (`-X3:5.1`, `-X3:5.2`), einstöckige ohne; eine Funktion `formatStripEntryLevelName` für Netzliste, Referenzen und Berichte.
  - Suchen/Ersetzen im Projekt (11 Bereiche, Ersetzen nur in freien Texten, mit Undo).
  - Regelprüfung: 5 Regeln `article.*` (fehlendes Zubehör, Kabellänge fehlt, Endplatte ohne Artikel, Betriebsmittel ohne Artikel, unbenutzter Projektartikel), `RuleTarget` `article`.
- `packages/db`: Migration 7 (Artikel, Zuordnungen, Berichtsvorlagen, Berichtsdefinitionen; v1–v6 verlustfrei mit Backup), Artikelstamm `*.ecadparts` (eigene SQLite-Datei, Schema v1 mit Migrationskette, Suche nach Wörtern und Facetten, Upsert in einer Transaktion, ungültige Datensätze werden übersprungen statt den Stamm zu sperren).
- `packages/io`: Import CSV (Trennzeichen und Kodierung automatisch, UTF-8/Windows-1252) und XLSX (eigener Leser: ZIP stored/deflate mit Grenzen gegen Zip-Bomben, XML ohne DTD/Entitäten), Vorschlag der Spaltenzuordnung de/en, Zahlen exakt (Tausendertrenner nur in Dreiergruppen). Keine neuen Abhängigkeiten.
- `packages/reports`: Stückliste (Gruppierung ohne/Ort/Funktion/Hersteller/Warengruppe, Summen je Gruppe und gesamt exakt, Warnzeilen), Betriebsmittelliste, Inhaltsverzeichnis, Deckblatt; Vorlagen (`applyReportTemplate`: Spalten, Sortierung, Gruppierung, Filter, Summen; Datei `*.ecadreport.json`); Berichtsseiten-Satz mit Blattzählung über das ganze Projekt, Fixpunkt für das Inhaltsverzeichnis, Übernahme unveränderter Berichte.
- `packages/render`: Blattzählung „Blatt x von y“ inkl. Berichtsseiten, Seiten-IDs `report:<Definition>:<n>`.
- `apps/desktop`: Fenster Artikelstamm, Import-Assistent, „Artikel zuordnen“ (aus Menü, Eigenschaften, Navigator, Leisten-/Kabel-/Typfenstern), Projektartikel mit Abgleich; Seitenbaum-Bereich „Berichte“ (vorn/hinten, `STL/1` …), Berichte im Projekt, Standardberichte anlegen, Vorlagen-Editor mit Vorschau und Import/Export, Berichtsseiten-Ansicht, automatische Aktualisierung (nur bei Bedarf bzw. im Leerlauf), Suchen/Ersetzen-Panel (Strg+Umschalt+F), Projekteinstellung „Artikel“ (Variante), Datenblatt öffnen mit Rückfrage, CSV-Dialekt in den App-Einstellungen, Berichtsseiten als PDF.
- Abnahme ROADMAP: (a) Stückliste summiert korrekt – Förderband 835,855 € (Anzeige 835,86 EUR), Variante USA 870,855 €, gegen von Hand erstellte Tabellen (`packages/core/test/fixtures/m6/`) in `reports/test/bom.golden.test.ts` und bytegleich als CSV aus der App (E2E m6-reports G3); (b) Berichte automatisch aktualisiert – E2E m6-reports G2 (Klemme ergänzt → Stückliste und Berichtsseite ohne Neuöffnen, Undo); (c) Berichtsvorlagen anpassbar – E2E G3 (Spalten, Gruppierung, Filter, Speichern), Unit-Tests Sortierung/Summen, Vorlagendatei exportieren/importieren (E2E).
- Tests: 3409 Vitest-Tests (210 Dateien), 70 Playwright-E2E-Tests, `pnpm run ci` grün (2026-12-22).
- Leistung (ohne GPU): Stückliste 5040 Betriebsmittel ≈ 21–32 ms, Artikelauflösung ≈ 15–23 ms, Seitensatz 2712 Blätter ≈ 0,6–1,0 s, Suche 500 Seiten/50 000 Objekte ≈ 7,5 ms, Import XLSX 20 000 Zeilen ≈ 0,6 s, CSV ≈ 0,16 s, Stamm-Suche 100 000 Artikel ≈ 35–105 ms; Textänderung in großem Projekt löst keine Berichtsneuberechnung mehr aus (813 → 0,02 ms), Symbol verschieben mit Neuberechnung ≈ 0,4 s (im Leerlauf, wenn Berichte nicht sichtbar).

## Was M5 liefert
- `packages/core`:
  - Klemmenleisten und Steckverbinder (ADR 0028): Leiste = Betriebsmittel (`-X1`) mit Einträgen (Klemme mit Typ und Ebenen, Pin, Zubehör) in gespeicherter Reihenfolge, Brücken je Ebene, Klemmentypen als Projektdaten (11 Vorlagen), Reserveklemmen ohne Darstellung, Stift und Buchse desselben Pins gelten als gesteckt.
  - Kabel (ADR 0029): Kabel = Betriebsmittel (`-W1`) mit Adern (Nummer/Farbe IEC 60757, Querschnitt, Schutzleiter, Schirm), Kabeltypen als Projektdaten (26 Vorlagen), Ader an der Leitung gespeichert; Kabeldefinitionslinie ordnet beim Zeichnen gekreuzte Leitungen zu (byOrder/byColor), Kurzaufbau `4G1,5`, `3x2,5+1G1,5`.
  - Netze mit Klemmen, Ebenen, Brücken und Steckern; Sicherungsklemmen bleiben nach Ober-/Unterseite getrennt; Netzliste lageunabhängig (ADR 0020 Nachtrag). Abgeleitete Punkt-zu-Punkt-Verbindungen `computeConnections` mit intern/extern und Kabelseiten A/B (ADR 0030).
  - Befehle für Leisten, Einträge, Brücken, Zubehör, Typen, Kabel, Adern, Aderzuordnung, „In Klemmenleiste übernehmen“; Lösch-Kaskaden, Zwischenablage (Review M4 N10 behoben), Eigenschaftenfenster, Navigator.
  - Regelprüfung: 6 neue Regeln (`terminal.notInStrip`, `terminal.withoutRepresentation`, `cable.coreUsedTwice`, `cable.coreConflict`, `cable.crossSectionMismatch`, `cable.colorMismatch`), Förderband ohne Befund.
  - Review M4 N6 (Pfadreferenz mit vollständiger Kennung), N9 (Spiegel-Offset in Seitenachsen), N11 (Randregel senkrechte Verbinder) erledigt.
- `packages/db`: Migration 6 (7 Tabellen, Layer `cables`, Einstellungen „Klemmen“/„Berichte“), v1–v5 öffnen verlustfrei mit Backup.
- `packages/symbols`: Platzhalter `strip.entryName` an 13 Klemmen-/Steckersymbolen, neu `terminal.triple`, `plug.4p`, `socket.4p` (178 Symbole).
- `packages/reports` (neu): Klemmenplan, Kabelplan, Verbindungsliste als Modell → Tabelle → Seitenmodell (A3 quer, Umbruch, Fortsetzung, Warnzeilen) und CSV; Textkatalog de/en.
- `packages/io` (neu): eigener deterministischer Vektor-PDF-Writer (TrueType-Teilmenge Noto Sans, ToUnicode, Lesezeichen), CSV-Serializer (Dialekt `excelDe` mit Semikolon/BOM/Formelschutz und `rfc4180`), Export-Validatoren. Keine neuen Fremdabhängigkeiten.
- `packages/render`: Kabeldefinitionslinie, Berichtsseiten-Display-Liste, `DisplayItem.role` statt WeakSet (Review M4 N1).
- `apps/desktop`: Fenster Klemmenleisten/Stecker, Klemmentypen, Kabel, Kabeltypen; Werkzeuge Klemme platzieren und Kabeldefinitionslinie („x von n Leitungen zugeordnet“); Navigator-Tab „Klemmen/Kabel“; Berichtsfenster mit Vorschau, Filter, Blättern, live neu berechnet; Export PDF/CSV über IPC `report:*`; Schaltplanseiten als PDF; Menü „Berichte“; Status nur selektiv abonniert (Review M3 M6).
- Abnahme ROADMAP: Klemmenplan und Kabelplan des Beispielprojekts „Förderband“ stimmen exakt mit von Hand erstellten Golden-Tabellen (`packages/core/test/fixtures/m5/`), dazu Golden für Seitenmodell, CSV und PDF; Export PDF und CSV in der App per E2E G3 geprüft.
- Tests: 2868 Vitest-Tests (168 Dateien), 62 Playwright-E2E-Tests (G1–G3 für M5).
- Leistung (ohne GPU): Klemmenplan 336 Leisten ≈ 26 ms, Verbindungsliste 5040 Verbindungen ≈ 18–30 ms, `computeConnections` ≈ 68 ms bei ≈ 10 000 Verbindungen, Netze inkrementell 100 Seiten ≈ 4 ms (456 Seiten/912 Leisten ≈ 30 ms), 50 PDF-Seiten < 1 s.

## Was M4 liefert
- `packages/core`:
  - Strompfade (ADR 0025): Pfad = Spalte der Feldeinteilung des Rahmens, optional feste Spaltenzahl `zones.columnCount` in der Schriftfeldvorlage; `computePagePaths`, `getPathAt`, Pfadreferenz `/5.3` (Struktur nur bei Abweichung, z. B. `=A2/5.3`). Platzhalter `{column}` der Leitungsnummerierung nutzt dieselbe Funktion.
  - Kontaktpole (ADR 0026): Tabelle Haupt-/Hilfsstrom je Funktionsart, Einstufung über Anschlussbezeichnung, Wechsler `[gemeinsam, Schließer, Öffner]`, `contact.power.nc` als Hauptstrom-Öffner (Fachprüfung A2 gelöst).
  - Querverweismodell und inkrementelle Engine (ADR 0026): vollständig abgeleitet, nie gespeichert; meldet geänderte Objekte auch auf anderen Seiten; Spule ↔ Kontakte, Haupt- ↔ Nebendarstellung, Unterbrechungsstellen und Potenzialverbinder mit Gegenort; Property-Test (500 Schritte) gegen vollständige Berechnung.
  - Kontaktspiegel (ADR 0027): Tabelle unter der Spule, Haupt- und Hilfskontakte getrennt, Wechsler zeilengleich, Spaltenbreite aus Textbreite, Modi Tabelle/Liste/Aus.
  - Eigenschaftenfenster (Gruppe Querverweise), Navigator mit Seite.Pfad, Regel `device.secondaryWithoutMain` (info).
- `packages/db`: Migration 5 (Layer `crossReferences`, Projekteinstellungen `crossReferences`), v1–v4 öffnen verlustfrei mit Backup, Einstellungen ladetolerant.
- `packages/symbols`: Platzhalter `crossReference` an 87 Symbolen, `contactKind` für LS-/FI-/Haupt-/Lasttrennschalter, Motorschutzschalter, Überlastrelais, SPS-Relais; Pol-Test über die ganze Bibliothek.
- `packages/render`: Querverweis-Items auf eigenem Layer (ausblendbar, Symbol-Hüllkörper unverändert), inkrementelle Aktualisierung, Overlay Hover und Sprungmarke, Golden Seiten 3/5/7.
- `apps/desktop`: Querverweise live, Doppelklick springt zum Ziel (mit Sprungmarke), Verlauf Zurück/Vor (Alt+←/→), „Querverweis folgen“ mit Zielauswahl, Projekteinstellungen „Querverweise“, Hover-Hinweis in der Statusleiste, inkrementeller Klickbereich-Index.
- Abnahme ROADMAP: Spule auf Seite 3, Kontakte auf Seite 5/7 – Querverweise werden live aktualisiert, belegt in core (Abnahmetest a–g inkl. Verschieben, Löschen, Undo/Redo, Neuzuordnen, Umnummerieren, Ausschneiden/Einfügen), render (Golden, inkrementell) und E2E (G1–G3, m4qa).
- Tests: 2132 Vitest-Tests (124 Dateien), 57 Playwright-E2E-Tests.
- Leistung (ohne GPU): Querverweise vollständig 5000 Symbole ≈ 14 ms, inkrementell ≈ 0,6 ms, Zusatz beim Verschieben von 50 Symbolen ≈ 1,4 ms; Perf-Seite mit 2000 Querverweis-Items Zeichenzeit mit LOD ≈ 6 ms; erster Hover nach Commit 0,15 ms.

## Was M3 liefert
- `packages/core`:
  - Leitungsmodell (ADR 0018): Leitung als Seitenobjekt mit festen Ankern an Anschlüssen, Knoten, Potenzialverbindern und Unterbrechungsstellen; Knoten mit Punkt ab drei Leitungen; Potenziale als Projektdaten; Leitungsattribute Querschnitt (1/1000 mm²), Farbe (IEC 60757), Nummer.
  - Orthogonales Auto-Routing (A*, Kreuzungsstrafe, Ausweichform L/Z/U, Gummiband), p95 ≈ 2–4 ms auf A3 mit 300 Symbolen.
  - Leitungs-Commands (Zeichnen, Abzweig, Mehrfachleitungen, Segment/Knickpunkte/Enden verschieben, Neu routen) und Mitführen der Leitungen in allen M1/M2-Befehlen (Verschieben, Drehen/Spiegeln, Löschen, Zwischenablage, Seite duplizieren, Projektsymbole).
  - Verbindungsmodell (ADR 0019): Netze galvanisch, Potenzialweitergabe gerichtet über Schaltglieder [oben → unten], inkrementelle Berechnung = vollständige (Property-Test); Netzliste `ecad-studio.netlist` v1, kanonisch und ID-frei (ADR 0020).
  - Leitungsnummerierung (ADR 0021): Vorlage mit Platzhaltern, je Netz oder je Leitung, Potenzialnetze tragen den Potenzialnamen, Handnummern bleiben, Kollisionen werden abgelehnt; optional beim Zeichnen.
  - Regelprüfung Basis (ADR 0022): 17 Regeln, u. a. offene Anschlüsse/Enden, Kurzschluss zwischen Potenzialen (PE/PEN/0 V-Fälle als Warnung), Mischpotenziale, Doppel-BMK, unpaarige Unterbrechungsstellen, Leitung über fremdem Anschluss.
  - Ladetoleranz für unbekannte Felder in Austauschdateien (ADR 0023).
- `packages/db`: Migration 4 (Tabelle `potential`, Anker-/Potenzialspalten mit Fremdschlüsseln, drei neue Layer), v1–v3 öffnen verlustfrei mit Backup.
- `packages/symbols`: Brücken und Potenzialdurchgänge je Symbol geprüft (175 Tabellenfälle), ausdrücklich gesetzt bei Stromwandler, 2-Leiter-Näherungsschaltern und Strommesser.
- `packages/render`: Leitungen, Knoten, Verbinder, Leitungsnummern, Ansicht in Aderfarbe, Netz-Hervorhebung, Markierungen offener Enden und Regelbefunde, inkrementelle Aktualisierung.
- `apps/desktop`: Leitungswerkzeug (L) mit Fang und Routing-Vorschau, Mehrfachleitungen, Griffe zum Bearbeiten, Potenzialverbinder und Unterbrechungsstellen, Potenziale verwalten, Netz hervorheben (seitenübergreifend), Eigenschaften für Leitungen (Querschnitt „1,5 mm²“, Farbe), Projekteinstellungen „Leitungen“, Nummerierungsdialog mit Vorschau, Netzliste exportieren (`*.ecadnet.json`), Meldungsfenster „Projekt prüfen“ mit Sprung zum Befund.
- Abnahme ROADMAP: Netzlisten von Motorstarter (Schütz, Überlast, Steuerstromkreis über zwei Seiten mit Unterbrechungsstelle und Potenzialverbindern), Wendeschütz und Stern-Dreieck stimmen **bytegleich** gegen von Hand erstellte JSON-Dateien (`packages/core/test/fixtures/circuits/*.netlist.json`), in core, nach Speichern/Laden und beim Export aus der App (E2E G5).
- Tests: 1700 Vitest-Tests (102 Dateien), 53 Playwright-E2E-Tests (G1–G7).
- Leistung (ohne GPU): 2000 Symbole + 3000 Leitungen mit LOD Zeichenzeit Median 9,4 ms, inkl. Rasterung 19,8 ms, Bildabstand Median 34,7 ms (≈ 29 fps); Netzberechnung 100 Seiten vollständig ≈ 35 ms, inkrementell ≈ 4 ms; Regelprüfung ≈ 100 ms.

## Was M2 liefert
- `packages/symbols`: eigene Symbolbibliothek `ecad.iec60617` mit 175 Symbolen in 13 Kategorien (eigene Zeichnungen nach IEC-60617-Gestalt, Anschlussraster 4 mm, Daten CC0 1.0), Katalog mit Suche de/en, SVG-Ausgabe, Strukturprüfung, Golden-SVG je Symbol; Symbol-Editor-Kern (Entwurf, Undo, Hit-Test, Fang, Export `*.ecadlib.json`). Fachprüfung in `docs/reviews/M2-symbol-fachpruefung.md`.
- `packages/core`: Symbolformat (JSON, optional `contactKind`), Betriebsmittel mit mehreren Darstellungen (Haupt-/Nebensymbol), eindeutige Kennzeichen, Funktionsdefinitionen und Kennbuchstaben, Auto-BMK (Lücken füllen/fortzählen, Zählbereich Struktur/Projekt), Symbol-Layout in 8 Lagen, Commands (Platzieren, Zuordnen, Neu kennzeichnen, Drehen/Spiegeln, Kopieren/Einfügen/Duplizieren seiten- und projektübergreifend, Projektsymbole aktualisieren), Eigenschaftenfenster und Betriebsmittel-Navigator.
- `packages/db`: Migration 3 (Betriebsmittel, Projektsymbole, neue Layer), v1/v2 öffnen verlustfrei mit Backup.
- `packages/render`: Symbolinstanzen in Display-Liste, SVG und Canvas, inkrementelle Aktualisierung, Platzier-Vorschau, Anschlussmarken.
- `apps/desktop`: Symbolbibliothek-Panel (Suche, Kategorien, Vorschau, Drag&Drop), Platzieren mit Drehen/Spiegeln und Fang an Anschlüssen, Auto-BMK und BMK-Dialog, Eigenschaftenfenster, Navigator mit Sprung, Rückfragen beim Zuordnen und Anlegen von Strukturknoten, Zwischenablage, Kontextmenü, Bibliothek importieren/exportieren, Symbol-Editor-Oberfläche.
- Tests: 1118 Vitest-Tests (72 Dateien), 45 Playwright-E2E-Tests (Gesamtabnahme G1–G6).
- fps (gemessen ohne GPU): 2000 Symbolinstanzen mit LOD Median 27,7 ms, p95 34,8 ms, volle Darstellung Median 34,7 ms; 10 000 Objekte mit LOD Median 20,9 ms.

## Was M1 liefert
- `packages/core`: Geometrie in 1/100 mm (Integer, y nach unten), Dokumentmodell (Projekt, Struktur `=`/`+`, Seiten A4–A0 hoch/quer, Seitentypen, Layer, sieben Objektarten Linie/Polylinie/Rechteck/Kreis/Bogen/Text/Bemaßung), ChangeSets mit Validierung, Undo/Redo (Merge-Fenster 1 s, Limit 500), Commands, R-Baum, Seitenabfragen und Seitenbaum, Kennzeichen nach IEC 81346, Rahmenraster (gerade Feldteilung), Schriftfeldvorlagen mit Platzhalterfeldern.
- `packages/db`: Migration 2 (eine Tabelle je Entität, additiv, v1-Dateien öffnen verlustfrei), Dokument-Store mit Revisionsprüfung.
- `packages/render`: DOM-freie Display-Liste, SVG-Ausgabe für Golden-Tests, Canvas-2D-Backend mit Kamera, Overlay und Interaktions-LOD.
- `apps/desktop`: Editor mit Werkzeugleiste für alle sieben Objektarten, Zoom/Pan/Raster/Fang, Auswahl, Undo/Redo im Menü, Seitenbaum mit Struktur, Seitendialog, Layer-Fenster, Projekteigenschaften, Schriftfeldvorlagen Import/Export (`*.ecadframe.json`), Neu aus Vorlage, Schrift „ECAD Standard“ (Noto Sans, OFL), Flush-Handshake vor Speichern/Schließen/Beenden, Resync bei Revisionskonflikt.
- Tests: 566 Vitest-Tests (46 Dateien), 28 Playwright-E2E-Tests. Golden-Roundtrip: Zeichnen → Speichern → Laden ergibt pixelgleiches Bild (Toleranz 0) und identische Display-Liste.
- fps (10 000 Objekte, 1600×1000, 300 Frames Zoom/Pan, gemessen ohne GPU, also Software-Rasterung):
  - mit Interaktions-LOD (Abnahmewert): Median 27,8 ms (≈ 36 fps), p95 41,7 ms, mittlere Zeichenzeit 6,0 ms.
  - volle Darstellung ohne LOD (nur Messung): Median 76,4 ms (≈ 13 fps), p95 277,8 ms, mittlere Zeichenzeit 15,8 ms.

## Befehle
- E2E-Fenster sind standardmäßig unsichtbar und ohne Fokus (`ECAD_E2E_WINDOW=background`, nur unpaketiert); `ECAD_E2E_WINDOW=foreground` für den alten Ablauf (Anwender, 2026-12-21).
- `pnpm install`, danach einmalig `pnpm --filter @ecad/desktop exec install-electron` (lädt das Electron-Binary, braucht Netz).
- `pnpm dev`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm e2e`.
- Gesamtprüfung: `pnpm run ci` (Alias `pnpm verify`). `pnpm ci` ist in pnpm 12 ein eingebauter Befehl (Clean Install) und führt unser Skript nicht aus.
- Golden neu erzeugen: render `ECAD_UPDATE_GOLDEN=1 pnpm test`, Desktop-Display-Liste `ECAD_UPDATE_GOLDEN=1 pnpm e2e`, Desktop-Bild `pnpm e2e -- --update-snapshots`.

## Entscheidungen
- SQLite über `node:sqlite` statt better-sqlite3: keine native Build-Toolchain unter Windows nötig (ADR 0002).
- App arbeitet auf einer Arbeitskopie, Speichern ersetzt die Datei atomar (ADR 0003).
- TypeScript auf 6.0 gepinnt, weil typescript-eslint 8.76 TypeScript < 6.1 verlangt (ADR 0001).
- Eigener schlanker Logger statt electron-log, damit alle Renderer-Logs durch die validierte IPC laufen (ADR 0005).
- Verwaiste Arbeitskopien bleiben 14 Tage erhalten (ADR 0003, Nachtrag).
- Begleitdateien (`-wal` usw.) werden beim Öffnen in einer Wegwerfkopie eingespielt statt abgelehnt.
- Electron 45.8.2 ist von der pnpm-Mindestalter-Regel ausgenommen (`pnpm-workspace.yaml`); Eintrag entfernen, sobald die Version alt genug ist.
- Zielplattform ist Windows (Anwender, 2026-12-18). Code bleibt plattformneutral, wo es nichts kostet.
- Lizenz des Projekts: **Apache-2.0** (Anwender, 2026-12-18), in allen package.json eingetragen. Neue Abhängigkeiten müssen Apache-2.0-kompatibel sein (kein GPL/AGPL im ausgelieferten Code).
- Renderer Canvas 2D mit DOM-freier Display-Liste statt WebGL, weil dieselbe Liste SVG-Golden-Tests und später PDF speist (ADR 0007).
- Koordinaten Integer in 1/100 mm, Winkel in 1/1000 Grad, Standardraster 4 mm (ADR 0008).
- Dokumentmodell lebt im Renderer, Main persistiert ChangeSets mit Revisionsprüfung (ADR 0013).
- Seitennummerierung je Struktur (Funktion + Ort), z. B. `=A1+S1/3`, weil das in der Elektrodokumentation üblich ist; per Projekteinstellung später erweiterbar.
- Schrift Noto Sans Regular (unhinted, SIL OFL 1.1), lokal gebündelt; unhinted, weil beim stufenlosen Zoom deutlich schneller (ADR 0007, Nachtrag). Lizenztext liegt im Build unter `licenses/NotoSans-OFL.txt` und in `NOTICE`.
- Interaktions-LOD im Renderer (ab 2000 Items: Strichlinien durchgezogen, Texte ab 200 Textbefehlen als Balken, halbe Pixeldichte; 150 ms nach der letzten Eingabe volles Bild), weil ohne GPU sonst keine 30 fps erreichbar sind (ADR 0007, Nachtrag). Vom Reviewer als Abnahme akzeptiert.
- Schriftfeldränder sind so begrenzt, dass auf A4 hoch mindestens 50 mm Innenmaß bleiben; der Renderer zeichnet bei ungültigem Rahmen nur die Blattkante statt abzustürzen.
- Symbole in eigenem offenen JSON-Format, SVG nur abgeleitet; Symbole werden als Kopie ins Projekt übernommen; mitgelieferte Symboldaten CC0 1.0 (Code Apache-2.0); Betriebsmittel in eigener Tabelle mit eindeutigen Kennzeichen; Anschlussraster 4 mm (alle vom Anwender bestätigt, 2026-12-19; ADR 0014–0016).
- Standard-Kennbuchstaben einstellig (K, Q, F …); am Symbol werden nur die von der Seite abweichenden Strukturteile gezeigt (ADR 0016).
- Leuchtdrucktaster = Taster + Leuchte als zwei Symbole eines Betriebsmittels statt eines kombinierten Symbols (Fachprüfung A4).
- Einfügen zwischen Projekten: eigene Symbole mit gleichem Schlüssel und anderer Zeichnung werden unter einem Suffix-Schlüssel kopiert, nie stillschweigend ersetzt.
- Export der Projektsymbole nur für eigene Symbole (Lizenzangabe `LicenseRef-User-Defined`), damit fremde Lizenzen nicht falsch angegeben werden.
- perf-E2E werten bei Überschreitung den besseren von zwei Läufen, weil die Bildabstände in 144-Hz-Stufen springen und Fremdlast sonst falsche Fehlschläge erzeugt.
- Kennzeichen müssen mit einem Buchstaben beginnen (bewusste Verschärfung gegenüber IEC 81346); Rahmenzonen werden aus der Zielfeldbreite berechnet (gerade Anzahl) statt exakt nach ISO 5457 Tabelle.

- M3-Formatentscheidungen (vom Anwender bestätigt, 2026-12-20): Leitung als Objekt mit festen Ankern; Attribute an der Leitung, Nummer je Netz; Potenziale als Projektdaten, gleichnamige Verbinder projektweit verbunden; Unterbrechungsstellen projektweit über gleiche Bezeichnung; Querschnitt in 1/1000 mm², Farbe als IEC-60757-Kürzel (ADR 0018–0021).
- Potenzialweitergabe gerichtet [oben → unten], weil sonst Einspeisenetze beim Wendeschütz Mischpotenziale trügen (ADR 0019, Nachtrag).
- Doppelstockklemmen brücken je Spalte, damit eine Brücke über beide Ebenen keine falschen Kurzschlüsse erzeugt (ADR 0019, Nachtrag).
- Perf-Abnahme auf Zeichenzeit statt Bildabstand, Bildabstand mit Wächter ≤ 50 ms; „> 30 fps“ auf der Leitungsseite ohne GPU vorläufig nicht garantiert (ADR 0007, Nachtrag M3).
- Schwere-Override einer Regel wirkt nur, wenn er vom Standard abweicht, damit fachliche Herabstufungen (PE/0 V) erhalten bleiben (ADR 0022, Nachtrag).
- Nummerierung lehnt Kollisionen von Potenzialnamen mit Handnummern ab, statt still umzubenennen.
- Kanonische Netzlisten sind von Prettier ausgenommen (`.prettierignore`), weil sie bytegleich verglichen werden.
- Zeitmessungen in Unit-Tests werten den besten von mehreren Läufen, Budgets bleiben unverändert (sonst lastabhängig rot).

- M4 (2026-12-20): Strompfad = Spalte der Feldeinteilung, Format `/5.3` mit Struktur nur bei Abweichung, Querverweise nie gespeichert, Kontaktspiegel als Tabelle, Migration 5 additiv (eigener Layer, Einstellungen). Standardvorlage bleibt bei 8 Pfaden auf A3 (Anwender, 2026-12-20).
- Hauptbahnen von Überlastrelais, LS-, FI- und Hauptschaltern als Hauptstrom-Schließer geführt, damit angebaute Geräte im Kontaktspiegel erscheinen (fachlich offen, Review N7).
- Wahlschalter mit mehreren Stellungen ohne Pole, weil gemischte Pole je Symbol noch nicht abbildbar sind.
- Querverweis an waagerechten Unterbrechungsstellen am Seitenrand steht unter der Beschriftung statt außerhalb des Rahmens.

- Ebene-Schreibweise bei Mehrstockklemmen: immer mit Suffix, auch Ebene 1 (`-X3:5.1`), einstöckig ohne (Anwender, 2026-12-21; ADR 0028 Nachtrag M6).
- M5-Formatentscheidungen (vom Anwender bestätigt, 2026-12-20, „passt“): Klemmenleiste = Betriebsmittel mit Einträgen (Stecker analog mit Pins); Kabel = Betriebsmittel mit Adern, Ader an der Leitung, Kabeltypen als Projektvorlagen; lose Klemmen älterer Projekte nur auf Befehl umbauen; Berichte in M5 als Fenster mit PDF/CSV, Berichtsseiten in M6 (ADR 0028–0033).
- Eigener PDF-Writer statt Bibliothek (deterministisch, offline, keine neuen Abhängigkeiten); CSV standardmäßig für deutsches Excel (Semikolon, Dezimalkomma, BOM, Formelschutz per Hochkomma).
- Slot-Regel: Ober- und Unterseite einer Spalte ohne galvanische Gruppe = eine Klemmstelle (Sicherungsklemme = 1 Ebene); im Netz bleiben die Seiten aber getrennt.
- Potenzialverbinder gelten im Klemmenplan als „intern“; Ebene 1 ohne Suffix (`-X3:5`), ab Ebene 2 mit (`-X3:5.2`) – ab M6 bei Mehrstockklemmen auch Ebene 1 mit Suffix (siehe oben).
- Kabeltitel nutzen „–“ statt „→“, weil die gebündelte Schrift keinen Pfeil hat.

- M6-Grundsatzentscheidungen (vom Anwender bestätigt, 2026-12-21, „das passt auch so“): eigener Artikelstamm `*.ecadparts` mit Kopie der benutzten Artikel ins Projekt; Artikel an Klemmen/Kabeln über den Typ (Kabel je m), Einzelabweichung möglich; Variante = Projektvariante; Berichtsseiten nur als Definition gespeichert, immer berechnet, je Bericht nummeriert (`STL/1`), Vorlagen `*.ecadreport.json`; eigener XLSX-Leser ohne Fremdbibliothek (ADR 0034–0038).
- Mehrstockklemmen immer mit Ebene, auch Ebene 1 (`-X3:5.1`), einstöckige ohne (Anwender, 2026-12-21, Review M5 N3).
- Gesamtsummenzeile heißt bei mehreren Gruppen „Gesamt EUR“, Gruppensummen „Summe EUR“; Warnzeilen stehen vor den Summen in der Gruppe ihrer Herkunft.
- Regel „Betriebsmittel ohne Artikel“ nur als Info und abschaltbar (Projekteinstellung), weil ältere Projekte sonst für jedes Gerät melden; „Endplatte ohne Artikel“ nur an Leisten, die schon Artikel tragen.
- Ungültige Datensätze im Stamm werden übersprungen und gezählt statt den Stamm zu sperren (Review W1).
- Berichtsseiten werden nur bei sichtbaren Berichten sofort, sonst im Leerlauf neu berechnet; die Blattzählung kann bis dahin kurz den alten Seitenumfang eines Berichts zeigen (Review W3).
- Textobjekte auf gesperrten Layern sind bei Suchen/Ersetzen nicht ersetzbar.
- Rote Perf-E2E am 2026-12-21 abends waren Fremdlast, keine Regression (HEAD und Stand vor W3 messen gleich); Bildabstand-Wächter 50 ms liegt bei 144 Hz nur eine Periode über dem Normalwert 48,6 ms. `perf.e2e` Zeitlimit 120 s wie G7 (Messgrenzen unverändert).

- M7-Formatentscheidungen (vom Anwender bestätigt, 2026-12-22): Karte = Betriebsmittel mit Kanälen; Adresse als Byte/Bit mit umschaltbarer Schreibweise; dezentrale Stationen teilen den Adressraum der Steuerung; AutomationML mit eigenem, offen dokumentiertem Aufbau (Abgleich mit der Vereinsempfehlung in M9); CSV mit einer Zeile je Kanal, Import nur mit Vorschau und ohne Löschen (ADR 0039–0042).
- „Seite duplizieren“ löst die Kanalzuordnung in der Kopie, weil ein Kanal sonst doppelt belegt wäre.
- `plc.typeMismatch` meldet nicht, wenn eine Black Box im Netz liegt oder Spule/Leuchte am Digitaleingang hängt (Fehlalarme vermeiden, Review M7 W4).

- M8-Formatentscheidungen (vom Anwender bestätigt, 2026-12-22, „passt auch so, alle 4 punkte“): Schrank in wirklichen Maßen, Aufbauplan nur Ansicht; ein Betriebsmittel = ein Platz; Lage auf der Schiene als Abstand vom Schienenanfang; ein Schrank je Ort (ADR 0045–0050).
- Potenzialketten nur zwischen Anschlüssen gleichen Querschnitts, jede Teilkette mit eigener Zeile zum Potenzial; so speist kein dünnes Glied einen dickeren Anschluss (Review M8 W6).
- PE und PEN werden nie verkettet, weil der Ausbau eines Geräts sonst den Schutzleiter der folgenden unterbricht (Review M8 W5).
- Beim Ziehen mehrerer Teile, von Schienen und Kanälen zeigt das Fenster keine Bewertung, sondern „Geprüft wird nach dem Loslassen“ (Review M8 W2).
- Füllgrad-Grenze 40 %, Mindestabstand 10 mm, Leitungsdurchmesser und Längenzuschläge sind Annahmen, keine Normwerte; je Projekt einstellbar.

- M9-Entscheidungen des Anwenders (2026-12-22): JSON für Git als Ordner mit einer Datei je Seite (ADR 0054); AutomationML nach der Vorlage des Vereins mit dessen schriftlicher Zustimmung (ADR 0056).
- DXF-Import erzeugt keine Leitungen, weil DXF Leitung, Symbol und Rahmen nicht unterscheidet und eine falsche Netzliste richtig aussähe (ADR 0052).
- AR-APC-Import: lieber keine Adresse als eine geratene; eine lesbare Adresse am Symbol hat Vorrang (Review M9 W1, W6, N16).

- M10-Entscheidungen (vom Anwender bestätigt, 2026-12-23): Freigegeben heißt gesperrt; jede Freigabe speichert den ganzen Stand; Übersetzungen als Wörterbuch je Projekt; Dateiformat Stand 10 mit Sicherungskopie. Arbeiten zu mehreren wird „nicht unbedingt“ gebraucht, deshalb ohne Zusammenführen und ohne Rollen („super, passt“).
- Regel `device.multipleMain` entfällt: Das Modell verhindert eine zweite Hauptdarstellung schon.
- Ändert der Anwender nur die Schwere einer Regel, wird eine Ausnahme neu abgefragt; lieber einmal zu viel gefragt als ein Fehler verdeckt.
- Eine offene Revision lässt sich nur löschen, wenn das Projekt noch dem freigegebenen Stand entspricht, sonst wäre die Sperre umgangen.

- M11-Entscheidungen (vom Anwender bestätigt, 2026-12-23, „ist okay“): Dateistand 11 mit Sicherungskopie; eigene Seiten für Übersichtsplan, Fluidplan und Fließbild, die nie zur Verdrahtung zählen; Makros als eigene Dateien ohne Verbindung zum Projekt; Plugins ohne Zugriff auf Dateien und Internet (ADR 0065–0070).
- Schaltzeichen der Kontakte korrigieren: Drehpunkt unten, Zusatzzeichen (Kreuz, Halbkreis, Trennstrich) am festen Kontakt, für Bestand und neue einpolige Symbole; Anschlüsse bleiben (Anwender, 2026-12-23, „ja jetzt korrigieren“). Bestehende Projekte behalten ihr Bild bis „Symbole aus Bibliothek aktualisieren“.

- M12 (2026-12-28/29): Copyright-Zeile „ECAD Studio“ und Probeinstallation vom Anwender freigegeben („ja und ja“). Kennungen fest ab der ersten Weitergabe: App-ID `ecadstudio.desktop`, Benutzerordner `%APPDATA%\ECAD Studio`, Version 0.12.0 (dem Anwender genannt, kein Einspruch).
- Testfenster unsichtbar und ohne Fokus, weil der Anwender an beiden Bildschirmen arbeitet (Anwender, 2026-12-28).
- Lint läuft in drei Arbeitern, ein Prozess überschritt 4 GB Speicher.

- M13-Entscheidungen (Anwender, 2026-12-29, „wir nehmen deine vorschläge“), gehen dem Wortlaut der Vorgabe vor:
  - Kontakte nummerieren (13.1): Es gilt die Zähltabelle. Auslöser ist die am Gerät schon belegte Ordnungsziffer, nicht erst ein gleicher Anschlussname; sonst bliebe ein Öffner neben 13/14 und 23/24 bei 21/22 statt 31/32.
  - Automatisch verbinden (13.4): Verschiedene Potenziale werden nie automatisch verbunden, sonst entstünde zwischen fluchtenden Verbindern 24V und 0V ein Kurzschluss.
  - Automatisch verbinden (13.4): ab Werk **aus**, mit gut sichtbarem Schalter („es soll ab werk aus sein“, Anwender, 2026-12-29); weicht von der Empfehlung der Vorgabe ab.
  - Zeitkontakt (13.1): Der anzugverzögerte Schließer heißt weiter 57/58 („wie in der bibliothek“). Die Tabellenzeile 17/18 → 27/28 gilt damit nicht als Vorgabe für das Bibliothekssymbol; welche Ziffer ein zweiter Zeitkontakt bekommt, legt die Planung von M13 fest und passt die Zeile für Abnahme A1 an. Festgelegt: 67/68 (ADR 0081).

- M14-Entscheidungen (Anwender, 2026-12-29, „ja wie empfohlen“): Dateistand 12; mehrere Artikel an einem Gerät zählen zusammen; fehlende Kontakte werden nur gemeldet, nie gesperrt.
- M14, Festlegungen des Orchestrators: Zubehör zählt beim Vorrat mit. Fehlt Zubehör im Projekt, gilt der Vorrat als unvollständig, damit keine falsche Warnung entsteht. Eine Preisliste ohne Funktionen löscht keine Funktionen.

- M15-Entscheidungen (Anwender, 2026-12-30, „setze deine empfehlungen durch“, während er weg war): Dateistand 13 wegen der Bilder; `Strg+P` druckt Pläne, im Handbuchfenster weiter das Kapitel.
- M15, Festlegungen des Orchestrators: „Allen Seiten zuweisen“ ergänzt, weil ein Logo sonst Seite für Seite einzusetzen wäre; Seiten ohne Rahmen bleiben ohne Rahmen. Beim Drucken wird nie vergrößert.

## Offene Fragen an den Anwender
- Vorlagen aus M14 fachlich durchsehen (nicht blockierend), `docs/reviews/M14-funktionen.md`: Bezeichnung des N-Pols an FI- und LS-Schaltern, Not-Halt mit zwei Öffnern erscheint mit zwei Pilzköpfen, Netzteil ohne PE, Zeitwechsler als anzugverzögert, Hilfskontaktblöcke ab 53/54, Hilfsschütz mit Kennbuchstabe KF.
- Norm-Regeln fachlich durchsehen (nicht blockierend): Texte und Schwere der neuen Regeln, vor allem Motorschutz (nur Motorschutzschalter, Überlastrelais, thermischer Auslöser zählen), N-Farbe und Schutzleiterklemme. Grenze 50 V AC / 120 V DC nur über Sekundärquellen belegt (IEC 61140).
- Potenziale in der Verdrahtungsliste (nicht blockierend): Standard ist die vorgeschlagene Kette, umschaltbar auf „wie gezeichnet“. Der Anwender hat sich dazu nicht geäußert.
- Zählweise von `%IW` (nicht blockierend): Umgesetzt ist die Bytezählung (`%IW64` = Byte 64 und 65). Die Antwort „bits“ (2026-12-22) war nicht eindeutig; eine wortweise Zählung ließe sich als weitere Schreibweise ergänzen.
- Kennbuchstaben gegen die Norm gegenprüfen (nicht blockierend): Die Zweibuchstaben-Codes der Schutzgeräte wurden vom Reviewer korrigiert (Überspannung FA, Fehlerstrom FB, Überstrom FC); LS-Schalter einbuchstabig Q, zweibuchstabig FC, Motorschutzschalter QA – uneinheitlich, aber vertretbar. Außerdem Zeitmarken und Vor-/Nacheilmarken der Kontakte (Fachprüfung H4–H6) und die Form des Lasttrennschalters (A7).

## Offene Punkte (nicht blockierend)
### Aus M15 (Review `docs/reviews/M15-review.md`)
- Berichtsseiten lassen sich im Druckdialog nicht einzeln wählen, nur mit „Alle Seiten“ oder über die Berichts-PDF.
- Der Druckdialog merkt sich keine Einstellungen.
- Berichts-PDF, PNG und DXF nennen die Zahl unlesbarer Bilder nicht (K3).
- Die Passprüfung beim Zuweisen einer Vorlage prüft auch Blätter, die nicht betroffen sind (K4).
- Die mitgelieferte Vorlage hat keinen freien Platz für ein Logo; das Schriftfeld muss dafür höher werden.
- Ohne E2E: Konflikt im Angaben-Dialog der Makros, nichtelektrische Makros und eigene Bibliotheken in der Werkstatt.
- `Strg+Tab` und `Strg+F4` als echte Tasten prüfen; im unsichtbaren Testfenster kommen Menükürzel nicht an.

### Aus M14 (Review `docs/reviews/M14-review.md`)
- N7: Steht am Artikel nur eine allgemeine Spule, fehlt er im Vorschlag für ein gezeichnetes Zeitrelais. Die Kurzschreibweise hat dafür kein eigenes Wort, nur `@art`.
- N8: Nicht abgedeckte Teile ohne Kontakt nennt nach einem Tausch nur der Dialog, nicht die Prüfung.
- `properties.test.ts` tauscht nur an Geräten mit einem Artikel; Fälle mit zwei Artikeln und Zubehör ergänzen (der Reviewer rechnete 4 000 davon ohne Fehler).
- Der Funktionseditor kennt eigene Projektsymbole nicht als bevorzugtes Schaltzeichen.
- Das Eigenschaftenfenster nennt unter „Querverweise“ keine freien Kontakte. Die Geräteliste zeigt „Anschlüsse prüfen“ nicht.
- Undo beendet eine laufende Einfügefolge; weiter geht es über „Freie Funktionen setzen“.

### Aus M13 (Review `docs/reviews/M13-review.md`)
- N6: Ein selbst angelegtes Symbol mit einem Durchgang von einem Pol zum anderen kann beim Einsetzen in eine 24V- und eine 0V-Leitung ein Schaltglied zwischen beide legen. Netzliste stimmt; in der mitgelieferten Bibliothek gibt es kein solches Symbol.
- Innerhalb einer Wende- oder Stern-Dreieck-Schaltung bleiben manche zulässigen Verbindungen offen (Handbuch 21). Neue, getrennte Abgänge sind nicht betroffen.
- Klick mit Einsetzen bei 76 500 Objekten: 142 bis 193 ms bei nummerierter Leitung (Budget 300 ms), ohne jede Nummer 104 ms statt 100 ms, Leitungsstück ohne Nummer in einem nummerierten Netz 151 bis 172 ms; der erste Klick bis 370 ms. Gemessen vor der letzten Korrektur.
- Verschieben mit sehr großer Auswahl bleibt träge (388 Objekte 112 ms, alles 300 ms je Bild), wie vor M13.
- Beim Ziehen eines Symbols aus der Bibliothek gibt es keine Vorschau der Leitungen.
- Die Beschriftung der Kabellinie lässt sich nicht verschieben und dreht nicht mit.
- Sind beide Seiten einer aufgetrennten Leitung auf gesperrten Layern, bleibt die Nummer doppelt (Handbuch, `wireNumber.duplicate`).
- Zeitbudget-Test `ReportPageService.perf` reißt im Gesamtlauf öfter (54 bis 73 ms statt 50), allein grün.

### Aus M12 (Review `docs/reviews/M12-review.md`)
- „Projekt prüfen“ hält das Fenster bei 500 Seiten rund 1,6 s an (mit Hinweis „Prüfung läuft“), Öffnen 1,4 s. Abhilfe wäre eine Regelprüfung in Stücken in core.
- JSON-Import sehr großer Projekte hält das Programm an: rund 2,4 s je Stück bei 500 Seiten, bis 4 s bei 1 000 Seiten.
- Installer nicht signiert: SmartScreen warnt, Smart App Control kann den Start verweigern. Ein laufendes Programm beendet der Installer ohne Frage nach Ungespeichertem.
- Nicht geprüft: Bildschirmvorleser, Zeichnen mit Grafikkarte, Stromausfall als eigener Test, F1 und Drucken mit echter Taste, Linux und macOS.
- N16: Hebt sich ein Ziehen genau auf und wird verworfen, bleibt die interne Sicht bis zur nächsten Änderung bestehen; der Inhalt stimmt.
- Liste in „Seiten exportieren“ hängt bei Tausenden Blättern alle Zeilen ein.
### Aus M11 (Review `docs/reviews/M11-review.md`)
- Gestalt der Fluid- und Verfahrenssymbole ist öffentlich nicht belegt; Durchsicht durch den Anwender (Mittelstellungen der Ventile, Druck- und Logikventile, Messstellen).
- Wechsler (`contact.co*`, `push.co`, Wahlschalter, `plc.relay.co`) behalten den gemeinsamen Anschluss oben; die Form nach Norm ginge nur mit verschobenen Anschlüssen.
- FI-Schalter trägt das Leistungsschalterkreuz (Fachprüfung H3); Kennbuchstabe GB an `powerSupply` und `plcPowerSupply` sowie TC am Frequenzumrichter gegenprüfen; weitere Hinweise H4 bis H13.
- Bei Bestandssymbolen (Spulen, Sicherungen, Klemmen, Überlastrelais, Motoren mit PE) berühren Anschlussnamen die Zeichnung.
- ✓ (M12) Plugins und Skripte sind im installierten Programm nicht geprüft (M12). WebGL ist nur durch Hülle und CSP gesperrt, nicht im Grafikprozess (ADR 0068).
- Seitenart „Übersicht“ zählt wie bisher zur Netzliste, auch einpolig gezeichnete Linien dort.
- Vorhandene Makros lassen sich nicht umbenennen oder bearbeiten, nur neu speichern. Direkt nach dem Import von 1 000 Makros dauert die Liste 1,5 bis 2,5 s; mit 5 000 Betriebsmitteln in einem Makro steht der Einfügedialog je Eingabe rund 1,4 s (N4).
- Abgleich mitgelieferter Symbole gilt nicht für selbst importierte Bibliotheken (N13) und nicht für Projektdateien (ADR 0014 Nachtrag).
- Im Skriptfenster läuft ein Skript zur Zeit; Kommentare der Beispielskripte sind nur deutsch.
- Leistungstest `m3-check`: Bildabstand schwankt auf dem Entwicklungsrechner zwischen 48,6 und 62 ms (Grenze 50 ms), mit dem Stand von M10 genauso; Zeichenzeit unverändert 17 ms.
### Aus M10 (Review `docs/reviews/M10-review.md`)
- ✓ (M12) N16: Beim Freigeben steht das Programm bei 500 Seiten rund 0,8 s (Ziel 100 ms verfehlt): `loadDocument` liest in einem Zug, dazu Übergabe an den Worker 0,3 s. Test `m10qaMainBlocking` (nur mit `ECAD_QA_PERF=1`). Lösung in M12.
- Berichtsseiten (z. B. Stückliste) und „Blatt x von y“ stehen nicht in der Seitenliste einer Revision; Dialog und Bericht weisen darauf hin.
- JSON-Ordner enthalten keine gespeicherten Stände; nach dem Import ist mit alten Revisionen kein Vergleich möglich.
- Projektname und -beschreibung: `page.translationMissing` prüft sie nicht; im fremdsprachigen Vergleich bleiben sie im Original.
- Nicht übersetzbar: Beschreibung von SPS-Station und Busnetz, Bemaßungstext, freie Schriftfeldwerte. Symbolnamen im Vergleich bleiben deutsch.
- Regeleinstellungen, Textlagen und Spalten von Berichtsvorlagen stehen im Vergleich nur als „geändert“.
- `compareStates` lehnt mehr als 200 000 Änderungen ab (Fehlermeldung, kein Absturz).
- Menü „Bericht als PDF/CSV exportieren“ verwendet beim ersten Öffnen die Quellsprache.
- Übersetzungsdatei nicht in echtem Excel erprobt.
### Aus M9 (Review `docs/reviews/M9-review.md`)
- Kein Versuch mit einem fremden CAD- oder SPS-Programm (Anwender).
- ✓ (M12) Sehr lange Aufzählungen (Stückliste, Spalte Betriebsmittel) werden im PDF und in der Ansicht auf die Spaltenbreite gestaucht und sind dort nicht lesbar (ADR 0053); Umbruch in der Zelle fehlt.
- AR APC: Bereiche ohne Länge oder mit Länge in Byte bleiben bei mehreren Unterbaugruppen ohne Adresse, mit Hinweis. Zählt eine fremde Datei die Kanäle durchlaufend je Baugruppe, werden vorhandene Kanäle neu angelegt statt wiedergefunden (Zählweise im Dokument nicht festgelegt).
- XLSX-Export mit 20 000 × 8 Zellen hält Main 114–125 ms an (Ziel 100 ms); JSON-Import großer Projekte läuft in Main (`applyChanges`), Blockade nicht gemessen.
- Leere CSV-Felder und leere XLSX-Füllzeilen zählen nicht zu `maxCells`; DXF-Schraffuren mit vielen Bogen-Randpfaden vor der Punktprüfung nicht gemessen. Sehr breite, dünn gefüllte Tabellen (etwa 50 000 × 45) werden abgelehnt.
- DXF: Inseln in Schraffuren werden zugefüllt, Muster-Schraffuren und ATTRIB-Texte nur gezählt.
- Ändert eine spätere Version die mitgelieferte Schriftfeldvorlage, scheitert der JSON-Import älterer Projekte (`builtinModify`); jede künftige Migration braucht einen Umsetzschritt für JSON.
- ✓ (M10) `project_symbol_by_source` fehlt in `UNIQUE_COLUMNS` (db, am Code gelesen, nicht getestet).
- ✓ (M12) Projektnamen wie `CON` ergeben unter Windows 10 womöglich ungültige Dateinamen.
- ✓ (M12) Worker aus einem paketierten Programm (asar) nicht geprüft (M12).
### Aus M8 (Review `docs/reviews/M8-review.md`)
- ✓ (M12) Schienen, Kanäle und Feldkabel fehlen in Stückliste bzw. Füllgrad; Klemmenleiste über zwei Schienen, Mindestabstand am Artikel und Wärme sind nicht vorgesehen (Plan M8, Abgrenzung).
- N7: Die Einspeisung einer Potenzialkette ist nicht festgelegt (Hinweis im Gruppenkopf, nicht in der CSV); den Summenstrom einer Kette prüft das Programm nicht.
- N10: Gleiche Kennzeichen an verschiedenen Orten sind in der Ansicht nicht unterscheidbar.
- N11: Außenmaße des Gehäuses erscheinen nicht im Plan.
- N18: Fallen zwei Leitungen gleicher Nummer durch die Kette weg, zählt die Beschriftungsliste nur ein Schild.
- Bei Maßstab 1:10 und kleiner ist die Klemmenteilung nicht sichtbar.
- Schrankansicht einfügen geht nur auf Aufbauplanseiten, auf anderen Seiten nur über Kopieren.
- Schwere von `cabinet.ductOverfilled` gilt auch für den Hinweis auf Leitungen ohne Durchmesser.
- ✓ (M9) Lange Seiten- und Berichtstitel laufen im Schriftfeld über den Rahmen (Textbreite wird zu schmal genähert, vermutlich schon vor M8); Reserve in render beim Zeichnen der Schriftfeldfelder ergänzen, ändert Golden-Dateien.
- Zeichenzeit des Schrankfensters bei 500 Bauteilen in der Oberfläche nicht gemessen; Maßhaltigkeit auf echtem Papier nicht geprüft.
### Aus M7 (Review `docs/reviews/M7-review.md`)
- Ältere Projekte zeigen Adressen am SPS-Symbol erst nach „Symbole aus Bibliothek aktualisieren“.
- N19: Hinter einem Schütz geschaltete 24 V (Not-Halt) gelten nicht als Versorgungsnetz, die Belegung kann dort zusätzliche Geräte nennen; Abhilfe: eigenes Potenzial am geschalteten Strang (ADR 0041).
- N20: Lasttrennschalter von 24 V direkt auf dem Ausgangsnetz verhindert das Finden der Spule (nur Info).
- N6: Adressübersicht zeigt Lücken innerhalb einer Baugruppe nicht.
- N10/N21: Kanalreihenfolge und geleerter Funktionstext aus der Datei werden beim Import nicht übernommen (ADR 0042).
- N17: Vorlage für Widerstandsfühler (mehr als zwei Anschlüsse) fehlt.
- N22: Warnung `charactersLost` auch bei eigenen `rfc4180`-Exporten mit echtem „?“.
- Alte CSV nach Umbenennen einer Baugruppe legt mit „Fehlendes anlegen“ die alte Baugruppe erneut an (Vorschau zeigt „neu“).
- AutomationML-Ausgabe nur mit eigenem Strukturprüfer geprüft (M9), nicht gegen das CAEX-Schema; Bezug zur Basisbibliothek teils unbelegt (ADR 0042, 0056).
- CSV mit englischem Excel nicht geprüft.
- Render-LOD-Bündelung (Review M4 N12) war für M7 vorgemerkt, nicht umgesetzt.
### Aus M6 (Review `docs/reviews/M6-review.md`)
- ✓ (M9) N5: Import ohne Gesamtgrenze für Zellen, Parsen synchron im Main-Prozess; `maxCells` und Worker/`utilityProcess` einplanen (spätestens M9).
- N7: `AppSettings.articleLibraryPath` geht an den Renderer; Kommentar „Pfade verlassen Main nicht“ oder Contract angleichen.
- N8: Endung wird nach dem Speichern-Dialog angehängt (Vorlagen jetzt mit Rückfrage; Stamm-Datei und Schriftfeldvorlagen noch nach altem Muster).
- N16: Perf-Unit-Tests werten den besten Einzellauf; Contract-Texte sagen „Median“ – angleichen oder `bestMedianMsSpaced` nutzen. Einige ältere Einzelmessungen können unter Last noch reißen.
- XLSX-Leser: `_rels/.rels` wird nicht ausgewertet (Arbeitsmappe fest `xl/workbook.xml`), ZIP-Namen nur ASCII; Datumszellen bleiben Rohzahlen. Anwender sollte eine eigene Excel-Datei testen.
- Klemmentyp-/Kabeltypfenster listen Artikel je Typ unterhalb der Tabelle (bei vielen Typen lang).
- Inhaltsverzeichnis: Fortsetzungsseiten (z. B. VBL/1, VBL/2) tragen denselben Titel; Warnzeile auf der Seite mit Präfix „Warnung:“, in CSV ohne.
- ✓ (M12) Berichtsneuberechnung läuft im Hauptthread (≈ 0,4 s bei 500 Seiten nach Symbolverschiebung, nur bei sichtbaren Berichten sofort); Worker spätestens M12.
- Stamm auf Netzlaufwerk: nur ein Schreiber.
- Einmaliger Hänger in G7 (Geste lief nicht zu Ende, 120 s Zeitlimit) beim Vergleichslauf 2026-12-22, danach nicht wieder; bei Wiederholung `document.visibilityState` und rAF-Rate protokollieren.
### Aus M5 (Review `docs/reviews/M5-review.md`)
- ✓ (M6) N3 entschieden und umgesetzt (Anwender, 2026-12-21): Bei Mehrstockklemmen wird Ebene 1 immer mit Suffix geschrieben (`-X3:5.1`, `-X3:5.2`), einstöckige Klemmen ohne (`-X3:5`). (ADR 0028 Nachtrag M6).
- ✓ (M12) W5: Inkrementelle Netzberechnung wächst linear mit der Projektgröße (456 Seiten/912 Leisten ≈ 30 ms je Commit); Zwischenspeicher für Leistenknoten, Budget für große Projekte festlegen.
- ✓ (M6) N1: Drehsinn senkrechter Berichtstexte (`rotation 90 000` = unten nach oben, render zeichnet 270°) auf benannte Konstante umstellen; ESLint-Grenze für reports/io ergänzen.
- ✓ (M9) N8: PDF-Erzeugung blockiert Main – für M9 (große Projekte) einen Worker einplanen.
- ✓ (M6) N10: README zur gebündelten Schrift ergänzen (OFL, Teilmengen-Einbettung).
- Brücke zwischen Sicherungsklemme und normaler Klemme verbindet im Netz nicht (bewusst, ADR 0020 Nachtrag).
- ✓ (M14) Gemischte Etagenklemme (z. B. PE + L) nicht abbildbar, weil ein Klemmentyp nur eine Funktion trägt.
- Kennbuchstaben X/XD bzw. W/WD gegen IEC 81346-2 (XF/XG, WF/WG für Signal/Daten) prüfen.
- ✓ (M6) `AppSettings` um `csvDialect` erweitern, dann entfällt `report-preferences:*`.
- i18n-Parameternamen der Abweichungsregeln (`number`/`numbers`) durch sprechende Namen ersetzen.
- ✓ (M6) Warnzeilen benennen Verbindungen teils über die Position („Verbindung 5“), teils „von – nach“; vereinheitlichen.
- Perf-E2E G7 braucht ≈ 55 s (Zeitlimit jetzt 120 s, Zeichenzeit-Grenze unverändert).
### Aus M4 (Review `docs/reviews/M4-review.md`)
- ✓ N1 (render/Contract): Querverweis-Items per WeakSet markiert; additives Contract-Feld (z. B. `DisplayItem.role`) einführen.
- N2: Hit-Test-Logik doppelt in Desktop und core; core-Variante mit vorberechneten Layouts anbieten.
- ✓ (M10) N5: Mehrere Hauptdarstellungen eines Geräts lässt das Modell nicht zu, eine Regel ist unnötig.
- ✓ N6 (Norm): Pfadreferenz mehrdeutig, wenn der Zielseite der abweichende Strukturknoten fehlt.
- N7 (Norm): Thermische Strombahnen des Überlastrelais als Schließer im Spiegel – mit standards-expert klären.
- ✓ N9: Offset des Kontaktspiegels dreht beim Drehen der Spule mit, der Spiegel bleibt aufrecht.
- ✓ N10: Projektübergreifendes Einfügen von Spule und Kontakt nacheinander ergibt zwei Betriebsmittel.
- ✓ N11: Randregel für Querverweise nur bei waagerechten Verbindern.
- N12: Zeichenzeit mit Querverweisen steigt (Perf-Seite ohne LOD 13 → 21 ms); bei der LOD-Bündelung (M7) mitnehmen.
- Feld „Strompfade“ im Seitendialog (P2) fehlt; `columnCount` nur über Vorlagendatei.
- Reparierte Querverweis-Einstellungen werden erst beim nächsten Ändern zurückgeschrieben (Warnung bei jedem Öffnen).
- ✓ (M14) Wahlschalter mit gemischten Polen (`contactKind` je Potenzialdurchgang) fehlt.
- Trefferradius für Querverweise 2 px statt 6 px (enge Spiegelzeilen); ggf. abstimmen.
- Strg+Z bei Fokus in einem Eingabefeld des Eigenschaftenfensters wirkt dort statt im Dokument (vorhandenes Verhalten).
### Aus M3 (Review `docs/reviews/M3-review.md`)
- ✓ M6 (desktop, mit M5 erledigt): ganzer React-Baum rendert bei jedem Zoom-Frame neu; Zoom/Cursor nur in der Statusleiste abonnieren.
- ✓ (M12) M7 (render): LOD-Zeichnung bündeln (≈ 20 000 Canvas-Operationen je Bild) – größter Hebel für > 30 fps.
- M8 (desktop/core): Segment-Verschiebe-Vorschau dupliziert core-Geometrie und weicht beim Endsegment ab; Hilfsfunktion aus core nutzen.
- M9 (core/desktop): Leitungssegmente je Zustand/Seite cachen; Mitführen beim Verschieben von 50 Symbolen ≈ 0,5–0,7 s; Benchmark für `buildRouteRequest`.
- Warnungen der Ladetoleranz (ADR 0023) an die Oberfläche geben: mit M10 nur für Regeldateien umgesetzt, übrige Importe offen.
- Normfragen: geerdete Seite eines Steuertransformators mit Potenzialtyp N, FE mit PE, `DCMinus` pauschal 0 V; `autotransformer` und `meter.w`/`counter.energy` ohne Durchgang.
- Bedienung: Strg+Z beim Zeichnen bricht ab und macht zusätzlich den letzten Befehl rückgängig; Rücktaste zum letzten Zwischenpunkt fehlt; Tastenkürzel für „Projekt prüfen“ fehlt.
- ✓ (M10) Einstellungen der Regelprüfung (Aktivieren, Schwere) noch ohne UI.
- Nummerieren beim Zeichnen rechnet die Netzliste des ganzen Projekts neu (Standard aus).
- Contract: `OverlayState.snapMarker.kind` ist `string`; `WireNumberTemplateLimits` nicht in contracts.
- Doppelte Hilfslogik in core (`wirePoints`/`viewWirePoints`, Mitte des längsten Segments, Anschlussname `'' → '#id'`).
- E2E-Bildabstand-Wächter (50 ms) reißt, wenn parallel andere Last läuft; E2E allein laufen lassen.
- `foo.json` wird beim Netzlisten-Export ohne Endung `.ecadnet.json` gespeichert.
### Aus M2
- perf: harte Grenze besser auf die reine Zeichenzeit legen statt auf Bildabstände; der Abstand zur 33,3-ms-Grenze bei 2000 Symbolen ist nur eine 144-Hz-Stufe. Für M3 (Leitungen) beobachten.
- Fachprüfung zurückgestellt: A2 (`contact.power.nc` braucht eigene FunctionKind), A7 (Lastschaltzeichen), A8 (Gegenstücke voreilend/nacheilend), übrige Hinweise H.
- Symbol-Editor: keine Griffe zum Ändern von Größe/Radius; Linienbreite/-art und Texthöhe vorhandener Elemente nicht einstellbar; nur der erste Validierungsfehler ist sichtbar.
- Importierte Bibliotheken leben nur in der Sitzung (nicht persistiert).
- `symbol.name` im Eigenschaftenfenster immer deutsch (`language` im PropertySheetContext fehlt).
- ✓ Ladetolerante Regel für unbekannte Felder: mit M3 erledigt (ADR 0023).
- Import: Größe per `stat` vor `readFile` (theoretisches Zeitfenster).
- ✓ `connectionGrid`: in der M3-Planung bestätigt (Routing, Regel `connection.offGrid`).
- Leeres Kennzeichen zeigt im Eigenschaftenfenster `-?`.
- Komponenten-Tests (jsdom) für die Panels fehlen; abgedeckt über E2E.
### Aus M1
- fps-Messung mit GPU auf Zielhardware (Windows-PC des Anwenders) nachreichen; bisher nur Software-Rasterung gemessen.
- M2-Review (render): `stroke()`-Bündelung greift bei gemischten Seiten kaum (≈ 8700 Aufrufe bei 10 000 Objekten); Bündeln ohne sichtbare Änderung der Z-Reihenfolge nötig. Würde die volle Darstellung deutlich beschleunigen.
- core: `applyChangeSet` vergleicht Vorher-Werte vor der Formprüfung; bei direkten db-Aufrufen ohne IPC-Validator gibt ein `null`-Eintrag INTERNAL statt INVALID_DOCUMENT_CHANGE. Über IPC nicht erreichbar.
- Grundsatz: Verschärfte Validierungen gelten auch beim Laden. Künftig nur mit Migration oder ladetoleranter Prüfung verschärfen (ADR 0010, Nachtrag).
- Messhook `globalThis.__ECAD_NO_LOD__` im EditorController (nur für die Messung der vollen Darstellung); unbedenklich, optional nur in Dev/E2E-Builds aktivieren.
- Text auf Gerätepixelgröße mit quantisierten Schriftgrößen rendern (Rasterkosten beim Zoom).
- Leertaste ist im Auswahlmodus Pan, beim Platzieren Drehen.
- Strg+Z/Y per echtem Tastendruck ist in E2E nicht prüfbar (CDP löst keine Menü-Accelerators aus); von Hand prüfen.
- Ortsknoten ohne Seiten erscheinen nicht im Seitenbaum (`PageTreeOptions` erweitern).
- Rahmen: Zentriermarken nach ISO 5457 fehlen; Seitenkennung ohne Dokumentart nach IEC 61355.
- Standard-Schriftfeld optisch verbessern (Vorschläge aus T1b).
### Contracts (für den architect) – mit M2-Planung erledigt (2026-12-19)
- ✓ Text-DrawCommand dokumentiert (Anker auf der Grundlinie, `vAlign='baseline'`) in `render.ts`.
- ✓ `minSegment`: Kommentar in `document.ts` korrigiert (keine Mindestlänge im Dokument, Bildschirm ≥ 1 Gerätepixel).
- ✓ `setLayers`: Semantik dokumentiert (Wieder-Einblenden erfordert neue Display-Liste) in `render.ts`.
- ✓ `UndoStack.discardTop` im Contract; Reset-Semantik `PageQueries.update` (`delta = null`) dokumentiert. `TextLayoutResult` bleibt intern in core (kein Paket außer render braucht ihn, render nutzt core `layoutText`).
- ✓ ErrorCodes `STALE_COMPANION_FILE`, `UNEXPECTED_SCHEMA_OBJECT` (und `INVALID_SYMBOL_LIBRARY`) ergänzt inkl. de/en; Umstellung in db ist Teil von T1a.
### Aus M0
- H3-3 (db): Absturzfenster zwischen Beiseiteschaffen der Begleitdateien und Rename – als bekannte Grenze akzeptiert.
- Migrations-Backup sichert nur die Hauptdatei, nicht ein daneben liegendes `-wal`.
- Erkennung externer Änderungen über mtime/Größe ist auf FAT/SMB unscharf.
- Kopie von Hauptdatei und Begleitdateien beim Öffnen ist nicht atomar.
- ✓ (M12) Renderer läuft über `file://`; eigenes `app://`-Protokoll spätestens M12.
- ✓ (M12) `frame-ancestors` aus ADR 0004 ist als Meta-CSP wirkungslos; ADR korrigieren.
- `unhandledRejection` wird nur protokolliert (bewusst).
- Im Dev-Modus erscheint „app starting“ teils doppelt (electron-vite-Neustart).
- ✓ (M12) Wiederherstellung abgestürzter Sitzungen aus Arbeitskopien: spätestens M12.

## Bekannte Mängel
- Volle Darstellung großer Seiten ohne Grafikkarte dauert je Neuaufbau rund 90 ms; während der Geste zeigt das Programm das Zwischenbild.
