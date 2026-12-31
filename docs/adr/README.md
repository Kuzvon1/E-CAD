# Architecture Decision Records

Format je ADR: Kontext, Entscheidung, Folgen. Nummern fortlaufend, nie wiederverwenden.
Eine überholte Entscheidung wird nicht gelöscht, sondern durch ein neues ADR mit Status „ersetzt durch NNNN“ abgelöst.

| Nr. | Titel | Status |
|---|---|---|
| [0001](0001-monorepo-und-tooling.md) | Monorepo und Tooling | angenommen |
| [0002](0002-sqlite-anbindung.md) | SQLite-Anbindung über `node:sqlite` | angenommen |
| [0003](0003-speichersemantik-ecad.md) | Speichersemantik der `.ecad`-Datei (Arbeitskopie + atomares Speichern) | angenommen |
| [0004](0004-electron-build-und-sicherheit.md) | Electron-Build (electron-vite) und Sicherheitsmodell | angenommen |
| [0005](0005-logging-und-i18n.md) | Logging (eigener Logger) und i18n (i18next) | angenommen |
| [0006](0006-schema-und-migrationen.md) | Schema-Grundlage und Migrationen | angenommen |
| [0007](0007-renderer-canvas2d-zeichenbefehle.md) | Renderer: Canvas 2D mit Display-Liste, Golden-Tests über Zeichenbefehle | angenommen |
| [0008](0008-koordinaten-einheiten-raster.md) | Koordinaten, Einheiten, Raster und Fang | angenommen |
| [0009](0009-dokumentmodell-und-undo.md) | Dokumentmodell, ChangeSets, Commands und Undo/Redo | angenommen |
| [0010](0010-persistenz-dokumentmodell.md) | Persistenz des Dokumentmodells (Migration 2) | angenommen |
| [0011](0011-spatial-index.md) | Spatial Index (eigener R-Baum) | angenommen |
| [0012](0012-schriftfeld-vorlagen-und-projektvorlagen.md) | Rahmen-/Schriftfeld-Vorlagen (eigenes JSON-Format) und Projektvorlagen | angenommen |
| [0013](0013-datenfluss-dokument-main-renderer.md) | Datenfluss des Dokumentmodells zwischen Renderer und Main | angenommen |
| [0014](0014-symbolformat-und-speicherung.md) | Symbolformat (eigenes JSON, SVG erzeugt) und Speicherung (Kopie im Projekt) | angenommen (Grundsätze vom Anwender zu bestätigen) |
| [0015](0015-betriebsmittel-und-darstellungen.md) | Betriebsmittel, Darstellungen und Persistenz (Migration 3) | angenommen (Grundsatz vom Anwender zu bestätigen) |
| [0016](0016-bmk-und-auto-bmk.md) | Betriebsmittelkennzeichnung (IEC 81346) und Auto-BMK | angenommen |
| [0017](0017-bearbeitung-zwischenablage-symbol-editor.md) | Bearbeitung: Drehen/Spiegeln, Zwischenablage, Eigenschaftenfenster, Symbol-Editor | angenommen |
| [0018](0018-leitungsmodell.md) | Leitungsmodell: Leitung als Seitenobjekt mit Ankern, Knoten, Verbinder, Potenzialdefinitionen (Migration 4) | angenommen (Dateiformat vom Anwender zu bestätigen) |
| [0019](0019-netz-und-potenzialberechnung.md) | Netz- und Potenzialberechnung | angenommen |
| [0020](0020-netzliste-format-und-golden-tests.md) | Netzliste: Format und Golden-Tests | angenommen |
| [0021](0021-leitungsattribute-und-nummerierung.md) | Leitungsattribute und Leitungsnummerierung | angenommen (Speicherform vom Anwender zu bestätigen) |
| [0022](0022-regelpruefung-basis.md) | Regelprüfung (Basis): Meldungsformat und Ablauf | angenommen |
| [0023](0023-ladetoleranz-unbekannte-felder.md) | Ladetoleranz für unbekannte Felder in Austauschdateien | angenommen |
| [0024](0024-auto-routing-und-leitungsbearbeitung.md) | Auto-Routing und Leitungsbearbeitung | angenommen |
| [0025](0025-pfadmodell-und-pfadnummern.md) | Pfadmodell und Pfadnummern (Pfad = Spalte der Feldeinteilung, `/5.3`) | angenommen (Grundsatz vom Anwender zu bestätigen) |
| [0026](0026-querverweise-berechnung-und-darstellung.md) | Querverweise: Berechnung und Darstellung (Migration 5) | angenommen (Format und Migration 5 vom Anwender zu bestätigen) |
| [0027](0027-kontaktspiegel.md) | Kontaktspiegel | angenommen |
| [0028](0028-klemmenleisten-und-steckverbinder.md) | Klemmenleisten und Steckverbinder: Leiste = Betriebsmittel, Klemme/Pin = Leisteneintrag, Zuordnung je Anschluss | angenommen (Grundsatz vom Anwender zu bestätigen) |
| [0029](0029-kabelmodell.md) | Kabelmodell: Kabel = Betriebsmittel, Adern, Kabeltypen, Zuordnung an der Leitung, Kabeldefinitionslinie | angenommen (Grundsatz vom Anwender zu bestätigen) |
| [0030](0030-verbindungen-ableiten.md) | Punkt-zu-Punkt-Verbindungen ableiten, Seiten intern/extern, Kabelseiten | angenommen |
| [0031](0031-persistenz-migration-6.md) | Persistenz Klemmen, Stecker, Kabel (Migration 6) | angenommen (Dateiformat vom Anwender zu bestätigen) |
| [0032](0032-berichtsmodell-und-berichtsseiten.md) | Berichtsmodell (Modell → Tabelle → Seiten → Display-Liste), Berichtsseiten erst in M6 | angenommen (Berichtsseiten vom Anwender zu bestätigen) |
| [0033](0033-export-pdf-und-csv.md) | Export PDF (eigener Writer, eingebettete Schrift) und CSV (Excel deutsch) | angenommen |
| [0034](0034-artikelstamm-speicherort-und-format.md) | Artikelstamm: globale SQLite-Datei + Kopie der verwendeten Artikel im Projekt, Felder, Geld/Mengen ganzzahlig | angenommen (Speicherort vom Anwender zu bestätigen) |
| [0035](0035-artikelzuordnung.md) | Artikelzuordnung, Vererbung über Klemmen-/Kabeltyp, Zubehör, Varianten, Summenregeln | angenommen (Vererbung/Varianten vom Anwender zu bestätigen) |
| [0036](0036-berichtsseiten-und-berichtsvorlagen.md) | Berichtsseiten im Seitenbaum (Definition gespeichert, Seiten berechnet) und Berichtsvorlagen | angenommen (Vorlagenformat vom Anwender zu bestätigen) |
| [0037](0037-import-csv-und-xlsx.md) | Import CSV/XLSX mit eigenem Leser, Sicherheitsgrenzen | angenommen (keine Fremdabhängigkeit vom Anwender zu bestätigen) |
| [0038](0038-persistenz-migration-7.md) | Persistenz Artikel/Berichtsdefinitionen (Migration 7) und Schema des Artikelstamms | angenommen (Dateiformat vom Anwender zu bestätigen) |
| [0039](0039-sps-hardwaremodell.md) | SPS-Hardware: Station, Baugruppe = Betriebsmittel, Kanal; Zuordnung je Symbolanschluss | angenommen (Grundsatz vom Anwender zu bestätigen) |
| [0040](0040-ea-adressen.md) | E/A-Adressen neutral gespeichert (Byte/Bit), Schreibweise einstellbar | angenommen (Byteadresse vom Anwender zu bestätigen) |
| [0041](0041-kanalbelegung-ableiten.md) | Sensor/Aktor am Kanal aus den Netzen ableiten, Konsistenzprüfung | angenommen |
| [0042](0042-sps-austausch-csv-automationml.md) | Austausch der SPS-Belegung: CSV und AutomationML mit eigener Rollenbibliothek | angenommen (Umfang vom Anwender zu bestätigen) |
| [0043](0043-busteilnehmer.md) | Netzwerke und Busteilnehmer, Topologie als Liste | angenommen |
| [0044](0044-persistenz-migration-8.md) | Persistenz SPS und Bus (Migration 8) | angenommen (Dateiformat vom Anwender zu bestätigen) |
| [0045](0045-schrankmodell.md) | Schrankmodell: Schrank, Montageflächen, Schienen, Kanäle, Platzierung je Betriebsmittel | angenommen (Grundsatz vom Anwender zu bestätigen) |
| [0046](0046-bauteilmasse-im-schrank.md) | Bauteilmaße aus dem Projektartikel, Ersatzmaß mit Befund | angenommen |
| [0047](0047-aufbauplan-ansicht-und-massstab.md) | Aufbauplan: Ansicht als Seitenobjekt, Maßstab, automatische Bemaßung | angenommen (Seitenobjekt vom Anwender zu bestätigen) |
| [0048](0048-kollision-und-platzpruefung.md) | Kollisions- und Platzprüfung, Mindestabstände | angenommen |
| [0049](0049-verdrahtungsliste-laengen-fuellgrad.md) | Verdrahtungsliste, geschätzte Längen, Kanalfüllgrad | angenommen (Potenzialkette vom Anwender zu bestätigen) |
| [0050](0050-persistenz-migration-9.md) | Persistenz Schaltschrankaufbau (Migration 9) | angenommen (Dateiformat vom Anwender zu bestätigen) |
| [0051](0051-projektexport-pdf-und-bilder.md) | Projektexport: ein PDF mit Lesezeichenbaum, SVG und PNG, Auftrag in Schritten | angenommen |
| [0052](0052-dxf-austausch.md) | DXF-Austausch (AutoCAD-2000-Stand, eigener Schreiber und Leser, Import nur als Grafik) | angenommen |
| [0053](0053-excel-export-und-beschriftungen.md) | XLSX-Schreiber und Beschriftungs-Roundtrip | angenommen |
| [0054](0054-json-projektformat.md) | Projekt als JSON-Ordner für Git | angenommen (Ordnerform vom Anwender zu bestätigen) |
| [0055](0055-ein-und-ausgabe-im-worker.md) | Ein- und Ausgabe im Worker | angenommen |
| [0056](0056-automationml-abgleich.md) | AutomationML: Abgleich mit Schema und Vereinsempfehlung | angenommen (Nutzungsrecht vom Anwender zu klären) |
| [0057](0057-automationml-ar-apc.md) | AutomationML nach AR APC 1.4.0: Abbildung, zweites Profil, Verluste | angenommen |
| [0058](0058-regelpruefung-einstellungen-und-ausnahmen.md) | Regelprüfung: gespeicherte Einstellungen, Ausnahmen, Norm-Hinweise | angenommen |
| [0059](0059-eigene-regeln.md) | Eigene Regeln: deklarativ, ohne Programmcode und ohne reguläre Ausdrücke | angenommen |
| [0060](0060-revisionen-und-staende.md) | Revisionen: Vollstand je Freigabe, Vergleich wird berechnet | angenommen (vom Anwender bestätigt) |
| [0061](0061-zusammenfuehren-statt-seitensperren.md) | Zusammenarbeit: Kopien zusammenführen statt Seiten sperren | zurückgestellt |
| [0062](0062-rollen-als-schutz-vor-versehen.md) | Rollen als Schutz vor Versehen, keine Sicherheitsgrenze | zurückgestellt |
| [0063](0063-projektwoerterbuch.md) | Mehrsprachige Texte über ein Projektwörterbuch | angenommen (vom Anwender bestätigt) |
| [0064](0064-persistenz-migration-10.md) | Persistenz Qualität und Zusammenarbeit (Migration 10), Umsetzschritt für JSON | angenommen (vom Anwender bestätigt) |
| [0065](0065-makros.md) | Makros: Ausschnitt mit Platzhaltern auf Basis der Zwischenablage | angenommen (Dateiformat vom Anwender zu bestätigen) |
| [0066](0066-fachrichtung-der-seite.md) | Die Seitenart bestimmt die Fachrichtung: Übersichtsplan, Fluidplan, Fließbild | angenommen (Seitenarten vom Anwender zu bestätigen) |
| [0067](0067-symbolbibliotheken-m11.md) | Symbole für Übersichtsplan, Fluidtechnik, Verfahrenstechnik, Gebäudeautomation | angenommen |
| [0068](0068-plugin-sandbox.md) | Plugins laufen in einem eigenen, abgeschotteten Prozess | angenommen (durch Versuch belegt) |
| [0069](0069-plugin-api-und-skripte.md) | Plugin-API: flache Daten, feste Liste von Änderungen, Skripte über denselben Weg | angenommen (Schnittstelle vom Anwender zu bestätigen) |
| [0070](0070-persistenz-migration-11.md) | Persistenz M11: Migration 11 ohne neue Tabellen | angenommen (vom Anwender zu bestätigen) |
| [0071](0071-paketierung-und-installer.md) | Paketierung mit electron-builder, Installer je Benutzer, Fuses, Kennungen | angenommen (Kennung und Version vom Anwender zu bestätigen) |
| [0072](0072-app-protokoll.md) | Oberfläche über `app://` statt `file://` | angenommen |
| [0073](0073-wiederherstellung.md) | Wiederherstellung nach einem Absturz | angenommen |
| [0074](0074-absturzprotokoll-diagnose-selbsttest.md) | Absturzprotokoll, Diagnosepaket und Selbsttest, alles lokal | angenommen |
| [0075](0075-zeichenleistung-bild-zwischenspeicher.md) | Zoomen und Verschieben aus einem Bild-Zwischenspeicher | angenommen (durch Messung belegt) |
| [0076](0076-grosse-projekte.md) | Große Projekte: sichtbare Zeilen, Berichte in Stücken, Stand im Worker | angenommen |
| [0077](0077-umbruch-in-berichtszellen.md) | Umbruch in Berichtszellen | angenommen |
| [0078](0078-schienen-und-kanaele-in-der-stueckliste.md) | Hutschienen und Kabelkanäle in der Stückliste, ohne neues Format | angenommen |
| [0079](0079-auto-update-konzept.md) | Aktualisierung von Hand, Konzept für später | angenommen (nicht umgesetzt) |
| [0080](0080-bedienhilfen-tasten-handbuch.md) | Bedienhilfen, feste Tastenkürzel, Handbuch im Programm | angenommen |
| [0081](0081-kontakte-nummerieren.md) | Kontakte automatisch nummerieren | angenommen (Zähltabelle vom Anwender bestätigt) |
| [0082](0082-symbol-in-leitung.md) | Symbol in eine Leitung setzen, Löschen und Leitung schließen | angenommen |
| [0083](0083-automatisch-verbinden.md) | Fluchtende Anschlüsse automatisch verbinden | angenommen |
| [0084](0084-texte-verschieben.md) | Texte verschieben | angenommen |
| [0085](0085-funktionen-am-artikel.md) | Funktionen am Artikel: Datenform | angenommen |
| [0086](0086-vorrat-und-belegung.md) | Vorrat eines Geräts und seine Belegung | angenommen (dem Anwender vorgelegt) |
| [0087](0087-kontakte-aus-dem-vorrat.md) | Kontakte aus dem Vorrat benennen | angenommen |
| [0088](0088-kurzschreibweise-der-funktionen.md) | Kurzschreibweise der Funktionen für den Import | angenommen |
| [0089](0089-artikel-vorschlagen-und-tauschen.md) | Artikel vorschlagen und tauschen | angenommen |
| [0090](0090-persistenz-migration-12.md) | Persistenz M14: Migration 12, Artikelstamm Stand 2, Makros Version 2 | angenommen (dem Anwender vorgelegt) |
| [0091](0091-freie-kontakte-und-regeln.md) | Freie Kontakte im Kontaktspiegel, Prüfregeln zu Funktionen | angenommen |
| [0092](0092-drucken.md) | Drucken über ein eigenes Druckdokument | angenommen (Druckdatei durch Versuch belegt, Papier misst der Anwender) |
| [0093](0093-pdf-spruenge.md) | Sprünge im PDF | angenommen |
| [0094](0094-bilder.md) | Bilder: Ablage nach Inhalt, eigener Leser | angenommen |
| [0095](0095-persistenz-migration-13.md) | Persistenz M15: Migration 13 | angenommen (vom Anwender mit den Empfehlungen freigegeben) |
| [0096](0096-schriftfeld-editor.md) | Schriftfeld-Editor | angenommen |
| [0097](0097-bibliotheken-im-benutzerordner.md) | Symbolbibliotheken im Benutzerordner | angenommen |
| [0098](0098-makros-bearbeiten.md) | Makros bearbeiten in einer Werkstatt außerhalb des Projekts | angenommen |
| [0099](0099-reiter.md) | Reiter: eine Zeichenfläche, mehrere Merkstellen | angenommen |
| [0100](0100-fuehrung-und-tutorial.md) | Führung beim ersten Start und Tutorial im Handbuch | angenommen |
