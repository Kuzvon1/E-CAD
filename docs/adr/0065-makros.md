# ADR 0065 – Makros: Ausschnitt mit Platzhaltern auf Basis der Zwischenablage

Status: angenommen (M11-Planung, 2026-12-23; Dateiformat vom Anwender zu bestätigen)

## Kontext
Wiederkehrende Schaltungsteile (Motorabgang, Ventilansteuerung) sollen mit neuen Kennzeichen und anderen Werten eingefügt werden. `planPaste` in `commands/clipboard.ts` löst bereits Projektsymbole, Betriebsmittel mit Auto-BMK, Potenziale, Leisten, Brücken, Typen und Artikel auf. Am Code geprüft, für Makros aber nicht ausreichend:
- Kabel gleichen Kennzeichens werden wiederverwendet; das zweite Einfügen hinge an `-W1` des ersten. Die Ader an der Leitung entfällt im Modus `renumber` immer.
- Unterbrechungsstellen behalten ihre Bezeichnung; zwei eingefügte Abgänge wären elektrisch verbunden.
- SPS-Symbole verlieren ihren Kanal.
- Eine Schaltung über zwei Seiten (Leistungs- und Steuerteil) lässt sich nicht in zwei Schritten einfügen, ohne dass die Spule ein eigenes Schütz wird.

## Entscheidung
- **Makro = Nutzlast der Zwischenablage** (`ClipboardPayload`) eines Ausschnitts einer Seite, dazu Name, Ordner, Platzhalter und Wertesätze. Eine Datei je Makro, `*.ecadmacro.json`, Format `ecad-studio.macro` v1. Symbole und Artikel stecken in der Datei.
- **Ein Einfügeweg:** `insertMacro` setzt Werte ein und ruft `planPaste` mit internen Zusätzen. Das gewöhnliche Einfügen verhält sich unverändert.
- **Bezüge:** Kabel bekommen immer ein neues Kennzeichen, die Adern folgen. Im Makro paarweise vorhandene Unterbrechungsstellen werden umbenannt, wenn es den Namen im Projekt gibt; einzelne verbinden sich, der Dialog sagt das. SPS-Symbole gehen auf Wunsch auf die nächsten freien Kanäle einer gewählten Baugruppe. Ein Betriebsmittel des Makros lässt sich an ein vorhandenes hängen (Steuerteil an `-Q3`). Leitungsnummern bleiben leer.
- **Platzhalter:** im Text als `{{leistung}}` in einer festen Liste von Feldern; Querschnitt, Farbe und Artikel über Bindungen, weil dort kein Text stehen kann. **Wertesätze** („2,2 kW“) setzen alle Werte auf einmal; ohne sie müsste man Schutzgerät, Querschnitt und Text jedes Mal einzeln passend wählen.
- **Bibliothek:** Ordner `<userData>/macros/`, je Makro eine Datei. Eine SQLite-Datei wie beim Artikelstamm brächte eine weitere Migrationskette; für einige hundert Makros genügen Dateien, und Weitergeben ist Kopieren.
- **Fremde Dateien** prüft der Worker: Form und Grenzen, danach wird der Inhalt als kleines Projekt mit einer Seite geladen. Damit gelten die Prüfungen der Projektdatei, ohne sie zu doppeln.
- Im Projekt bleibt **kein Verweis** auf das Makro. Eine spätere Änderung des Makros ändert keine Zeichnung.

## Folgen
- Ein Makro umfasst eine Seite. Mehrere Seiten wären additiv möglich, weil die Objekte ihre `pageId` behalten.
- Kennzeichen in freiem Text („siehe K1“) werden nicht nachgeführt.
- Änderungen an `ClipboardPayload` sind ab jetzt Änderungen eines Dateiformats: nur additiv.
- Ändert sich das Dokumentmodell nicht nur additiv, braucht das Makroformat denselben Umsetzschritt wie JSON-Ordner (ADR 0064).

Hinweis (M15): Makros lassen sich bearbeiten (ADR 0098) und können Bilder enthalten, dann Version 3 (ADR 0095).
