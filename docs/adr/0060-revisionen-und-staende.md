# ADR 0060 – Revisionen: Vollstand je Freigabe, Vergleich wird berechnet

Status: angenommen (M10-Planung, 2026-12-23; Dateiformat und Freigabesperre vom Anwender bestätigt, 2026-12-23)

## Kontext
Verlangt sind Revisionsstände, Änderungsliste im Schriftfeld und ein stimmender Revisionsbericht. ADR 0009 schlug vor, ChangeSets zu protokollieren.

| Option | Bewertung |
|---|---|
| Protokoll aller ChangeSets | Zeigt jeden Zwischenschritt statt des Ergebnisses; wächst mit jeder Mausbewegung; Import und Zusammenführen umgehen es |
| Nur Prüfsummen je Objekt | Sagt, dass sich etwas geändert hat, nicht was |
| Differenz zur Vorgängerrevision | Klein, aber ein Fehler in einem Glied macht alle folgenden unlesbar |
| **Vollstand** | Größer, dafür unabhängig, vergleichbar mit jedem anderen Stand und Ausgangsstand zum Zusammenführen |

Gemessen am 2026-12-23 (Testprojekt 500 Seiten, 76 500 Objekte, zufällige IDs, eine Messung): 40,3 MB JSON, mit gzip **4,3 MB**. JSON erzeugen und packen 2,2 s, entpacken und lesen 0,3 s, Zustand aufbauen 0,7 s, `diffSnapshots` 0,2 s.

## Entscheidung
- **Entität `revision`** mit Index, Anlass, Personen, Daten, Status und eingefrorener Seitenliste. Der **Stand** liegt gepackt in der Tabelle `revision_state` der `.ecad`, Schlüssel ist die SHA-256-Prüfsumme. Gleiche Stände liegen nur einmal vor. 20 Freigaben des Testprojekts kosten rund 90 MB; kleinere Projekte entsprechend weniger.
- Stände sind **nicht** Teil des `DocumentSnapshot` und werden erst bei Bedarf geladen.
- **Ablauf:** Revision beginnen → bearbeiten → geprüft (wahlweise Pflicht) → freigegeben. Projekte ohne Revision verhalten sich wie bisher.
- **Nach Prüfung oder Freigabe ist das Dokument gesperrt**, bis eine neue Revision begonnen oder die Prüfung zurückgenommen wird. Die App bietet das beim ersten Änderungsversuch an. Sonst stünde „Revision B, freigegeben“ auf einer Zeichnung, die niemand freigegeben hat. Entschieden wird an einer Stelle (`checkEditAllowed`), auch für Undo und Import.
- **Vergleich** wird berechnet (`compareStates`), nie gespeichert: über IDs, daher ist Umbenennen eine Änderung und kein Löschen mit Neuanlage. Ergebnis je Betriebsmittel, Leitung, Klemmenleiste, Kabel, Seite usw. mit alt und neu und dem Aspekt elektrisch, Teile, Text, Lage, Daten.
- **Seitenliste:** hinzugefügt, geändert, entfernt und **abgeleitet** (Seite unbearbeitet, aber ihre Querverweise sind anders; im Papierordner muss sie trotzdem getauscht werden). Ermittelt auf Befehl und bei der Freigabe, danach eingefroren.
- **Schriftfeld:** neue Feldquellen `revision.*`, `page.revision.<Zeile>.<Spalte>` und `project.revision.<Zeile>.<Spalte>`, höchstens zehn Zeilen. Kein neues Vorlagenformat (anders als in ADR 0012 erwartet). Die mitgelieferte Vorlage bleibt unverändert, sonst sähen alte Projekte anders aus und JSON-Importe scheiterten; stattdessen legt ein Befehl eine eigene Vorlage „mit Änderungsliste“ an.
- **Berichte:** `revisionList` auch als Berichtsseite; `revisionComparison` nur im Fenster und als PDF, CSV, XLSX.
- **Datum** gibt die App vor, der Anwender kann es ändern. Core kennt keine Uhr.
- **„Neu aus Vorlage“** übernimmt weder Revisionen noch Stände.

## Folgen
- Der JSON-Ordner enthält Revisionen, aber keine Stände; die Rückfrage beim Export sagt das. Nach dem Import fehlen Vergleich und Ausgangsstand für alte Revisionen, bis man eine `.ecad` mit dem Stand wählt.
- Freigegebene Stände löscht das Programm nicht. Austauschstände entfallen mit dem Zusammenführen (ADR 0061, zurückgestellt).
- Künftige Migrationen brauchen denselben Umsetzschritt für JSON-Ordner und Stände (ADR 0064).
- Die Prüfsumme erkennt Beschädigung, sie ist keine Unterschrift.
