# ADR 0085 – Funktionen am Artikel: Datenform

Status: angenommen (M14-Planung, 2026-12-30)

## Kontext
`ArticleData` ist ein Bestelldatensatz. M14 braucht je Artikel Kontakte, Anschlüsse und Schaltzeichen (Vorgabe 14.1). Die Daten liegen als JSON im Projekt (`article.data`), im Stamm (`article_data.data`), in Makros und in abgelegten Ständen. `resolveContactPoles` führt Wechsler als [gemeinsam, Schließer, Öffner] (ADR 0026), geschrieben wird üblicherweise 11/12/14, also [gemeinsam, Öffner, Schließer].

## Entscheidung
Contract `articleFunctions.ts`.
- **Eine Funktion = ein Schaltzeichen**: Spule, ein Schließer, die drei Hauptkontakte eines Schützes. Zwei Schließer sind zwei Funktionen. Felder: Funktionsart, Kontaktart, Stromkreis, Namen je Pol, dazu wahlweise Schaltzeichen und kurzer Text.
- **Namen je Pol** statt einer flachen Liste. Nur so lässt sich ein einpoliges Schaltzeichen an einen dreipoligen Hauptkontakt setzen, ohne Namen zu raten.
- **Kontaktart und Stromkreis stehen in der Datei**, obwohl sie meist aus der Funktionsart folgen. Eine spätere Änderung der Tabellen deutet alte Artikel dann nicht um.
- **Wechsler stehen in der üblichen Schreibweise** (11/12/14) in Datei, Import und Oberfläche. Umgesetzt wird nur dort, wo Artikel und Schaltzeichen zusammenkommen, in `SwapChangeoverOrder` (`rules/changeoverOrder.ts`). Die Funktion tauscht den zweiten und dritten Namen und gilt für beide Richtungen. Die andere Wahl, intern zu speichern, bräuchte die Umsetzung beim Lesen, Schreiben, Anzeigen und Importieren.
- **Fehlendes Feld und leere Liste bedeuten Verschiedenes:** fehlt = nicht erfasst, leer = ausdrücklich ohne elektrische Funktion (Schild, Halter). Daran hängt, ob ein Vorrat als vollständig gilt (ADR 0086) und ob `article.withoutFunctions` meldet. Beim Laden wird nichts ergänzt, `undefined` wird nie als Schlüssel geschrieben. Artikel ohne Angabe bleiben dadurch bytegleich.
- **Grenzen** (`ArticleFunctionLimits`): 64 Funktionen, 16 Pole je Funktion, 256 Namen je Artikel, Name 1 bis 16 Zeichen ohne Leerzeichen, `/`, `;` und `"`. Doppelte Namen in einer Funktion sind ein Fehler. Zwischen Funktionen sind sie erlaubt, weil es Geräte mit mehreren gleich bezeichneten Klemmen gibt; die Regel `article.duplicateConnectionName` nennt sie.
- **Überlast-Schließer:** neue Funktionsart `thermalContactNO` und Schaltzeichen `contact.thermal.no` (97/98). Bisher gab es nur 95/96.
- Der kurze Text wird nicht übersetzt; er steht nur in Listen, nie auf dem Blatt.

## Folgen
- Neue Funktionsart = Einträge in allen vollständigen Tabellen (Kennbuchstaben, Stromkreis, Durchgang, SPS-Feldrollen, Texte), gesammelt in T1.
- Reihenfolge der Liste ist bedeutsam: Sie bestimmt, welcher Kontakt zuerst vergeben wird.
- Das bevorzugte Schaltzeichen ist ein Verweis, keine Kopie. Fehlt es, gilt die Vorgabe der Funktionsart.
