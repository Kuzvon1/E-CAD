# ADR 0097 – Symbolbibliotheken im Benutzerordner

Status: angenommen (M15-Planung, 2026-12-30; ergänzt ADR 0014)

## Kontext
`CatalogStore` hält importierte Bibliotheken bis zum Beenden. Projekte sind unabhängig davon, weil jedes benutzte Symbol als Kopie im Projekt liegt.

## Entscheidung
- **Ordner** `<userData>/symbol-libraries/`, je Bibliothek eine Datei `<libraryId>.ecadlib.json`. Das Muster der Kennung erlaubt nur Kleinbuchstaben, Ziffern, Punkt und Bindestrich; Gerätenamen von Windows (`con`, `nul` …) bekommen einen vorangestellten Unterstrich. Maßgebend ist die Kennung in der Datei.
- **Fremd bleibt fremd:** Jede Datei wird bei jedem Start im Worker geprüft, Verknüpfungen werden nicht verfolgt.
- **Start:** Die Liste wird erst nach dem ersten Bild angefordert. Bis dahin fehlen eigene Bibliotheken in der Suche, die Ansicht sagt „wird geladen“. Grenzen: 200 Dateien, zusammen 128 MB.
- **Beschädigte Dateien** werden übersprungen, bleiben liegen und stehen mit Grund in der Verwaltung, dazu einmal je Start ein Hinweis.
- **Kennungen:** mitgelieferte und `project` sind gesperrt, auch für Dateien, die jemand in den Ordner kopiert. Nennen zwei Dateien dieselbe Kennung, gilt die mit dem richtigen Dateinamen.
- **Ersetzen** zeigt vorher beide Versionen: neuer, älter, gleich oder gleiche Version mit anderem Inhalt. Die alte Datei geht in den Papierkorb, geschrieben wird atomar. Hat sich die Datei seit der Anzeige geändert, wird nichts geschrieben.
- **Entfernen** in den Papierkorb. Symbole im Projekt bleiben.
- **Eigene Bibliothek:** Der Symbol-Editor speichert wahlweise ins Projekt oder in eine Bibliothek aus dem Benutzerordner, auch in eine neue. Die letzte Stelle der Version steigt je Speichern. Projekte übernehmen das nur über „Symbole aus Bibliothek aktualisieren“.

## Folgen
- Kein neues Dateiformat, keine Migration. Weitergeben ist weiter der Export.
- Importieren wirkt dauerhaft; „nur für diese Sitzung“ gibt es nicht mehr.
- Zwei laufende Programme gibt es nicht (`requestSingleInstanceLock`), Schreiben von außen erkennt die Prüfsumme.
