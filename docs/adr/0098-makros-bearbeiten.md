# ADR 0098 – Makros bearbeiten in einer Werkstatt außerhalb des Projekts

Status: angenommen (M15-Planung, 2026-12-30; ergänzt ADR 0065)

## Kontext
„Zum Bearbeiten öffnen“ soll den Inhalt auf eine leere Seite setzen und unter demselben Namen zurückspeichern. Abbruch, Speichern und Absturz dürfen nichts verschmutzen oder verlieren.

| Option | Bewertung |
|---|---|
| Hilfsseite im laufenden Projekt | Kennzeichen, Artikel, Potenziale und Symbole landen im Projekt, dazu Undo-Schritte und ein geändertes Projekt. Nach einem Absturz steht die Seite in der Arbeitskopie. Bei freigegebener Revision gesperrt. Kennzeichen und IDs ändern sich beim Einfügen |
| Eigenes Projekt öffnen | das laufende Projekt müsste geschlossen werden |
| **Eigenes Dokument im Speicher des Renderers** | nichts davon erreicht das Projekt |

## Entscheidung
- **Werkstatt:** ein Fenster in der App mit eigener Zeichenfläche und eigenem Dokument aus einer leeren Seite. Der vorhandene `DocumentAdapter` bekommt statt der IPC-Schnittstelle eine im Speicher. Undo, Auswahl, Werkzeuge und Eigenschaften arbeiten darauf; Projekt, Arbeitskopie und Undo-Verlauf bleiben unberührt. Das entspricht der Vorgabe „auf eine leere Seite“, nur nicht im Projekt.
- **Marken bleiben Marken:** Texte zeigen `{{leistung}}`, IDs und Bindungen bleiben. Öffnen und Speichern ohne Änderung ergibt dasselbe Makro. Was die Seite nicht zeigt (Artikel nur aus Wertesätzen, Kabel ohne Linie), wird mitgeführt.
- **Speichern** ersetzt nach Rückfrage die Datei mit gleicher ID, die alte Fassung geht in den Papierkorb. Hat sich die Datei inzwischen geändert, fragt das Programm: ersetzen oder als neues Makro.
- **Absturz:** Nach jeder Änderung, höchstens alle 2 s, liegt ein Zwischenstand in `macros/.drafts/`. Beim nächsten Öffnen des Makros bietet das Programm ihn an, nie von selbst. Speichern und Verwerfen löschen ihn.
- **Angaben ändern** (Name, Ordner, Beschreibung, Stichwörter, Platzhalter, Wertesätze) geht ohne Werkstatt und schreibt dieselbe Datei neu; der Ordner ist ein Feld, keine Datei wandert.
- In der Werkstatt gibt es keine Seiten, Berichte, Schränke, Leistenfenster und Regeln. Mehrere Seiten bleiben außen vor.

## Folgen
- In Projekten eingefügte Makros ändern sich nicht (ADR 0065).
- Zeichenfläche und Eigenschaften müssen ohne geöffnetes Projekt arbeiten; Menübefehle gehen an die Werkstatt, solange sie offen ist. `Strg+S` speichert dort das Makro und nie das Projekt. Das ist der heikelste Punkt und bekommt eigene Tests.
