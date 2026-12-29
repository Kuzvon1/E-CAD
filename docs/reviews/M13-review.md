# Review M13 – Zeichnen ohne Handarbeit

Stand: 2026-12-29, Diff `0887f7c..beb1b7d`. Grundlage: `docs/plans/M13-M15-VORGABE.md` (M13), `docs/plans/M13.md`, Entscheidungen in `docs/STATUS.md`, ADR 0081–0084, Nachtrag in ADR 0075. Versuche mit Wegwerftests, nicht Teil des Commits.

**Ausgeführt:**
- Vitest für die betroffenen Bereiche (core: `wiring`, `rules`, `acceptance`, Texte; `render` ganz; Textlage in `io` und `db`; Desktop: Editor, Main, `test`): 152 Dateien, 2 002 Tests grün, 1 übersprungen.
- Eigene Zufallsprüfung mit 2 500 Seiten aus handgezeichneten Leitungen, Knoten, Nummern und Adern: 1 377-mal eingesetzt, 989-mal geschlossen. Die Netze wurden jeweils unabhängig nachgerechnet.
- Zweite Zufallsprüfung zu Potenzialen (3 000 Seiten, 836 mit neuen Leitungen) und gezielte Einzelfälle.
- E2E unsichtbar mit Laufsperre: `m13-drag-redraw`, `m13-wiring`, `m13-texts`, `m13-pages`, `m12-handbook`, zusammen 17 Tests. 16 grün, `m12-handbook` wackelt (siehe N5).

**Nicht ausgeführt:** gesamte Testsuite, typecheck, lint, A6-Zeitmessungen, die übrigen E2E. Die Punkte, an denen T8 arbeitet, sind nicht aufgeführt.

## Ergebnis
**Nicht freigegeben.** Zwei kritische Befunde: In zwei Fällen verbindet das Programm 24V und 0V direkt. `Projekt prüfen` meldet das in K1 als Fehler `net.shortCircuit`; für K2 habe ich die Prüfung nicht laufen lassen.

## Kritisch

- **K1 Automatisch verbinden kann 24V und 0V direkt kurzschließen** (`packages/core/src/wiring/placementPlan.ts:575`, `existingNode`, Schlüssel `e:<Objekt>:<Anschluss>`). **Nachgewiesen.**
  - Auslöser: Schalter ein. Zwei Klemmen sind oben miteinander verbunden, ihre freien Unterseiten gehören also zum selben Netz ohne Potenzial. Darunter stehen in denselben Fluchten 24V und 0V. Ein Klick setzt eine Doppelstockklemme (`terminal.double`) dazwischen.
  - Folge: vier neue Leitungen, danach **ein Netz mit 24V und 0V**.
  - Ursache: Der Plan führt vorhandene Anschlüsse je Symbol, nicht je Netz. Er merkt nicht, dass die zweite Verbindung wieder im selben Netz landet.
  - Gleiche Ursache bei einem zweipoligen Schütz über zwei verbundenen Klemmen: Das gemeinsame Netz bekommt 24V und 0V weitergegeben (kein direkter Kurzschluss, aber gegen ADR 0083).
  - Selten: In der Zufallsprüfung kam der Fall nicht vor.
  - Vorschlag: Gruppen nach dem Netz des Anschlusses bilden (Netzkennung im Lookup), auch für die Leitung beim Einsetzen. Beide Fälle als Test.

- **K2 Einsetzen einer Klemme mit Leistenzuordnung schließt zwei Potenziale kurz** (`packages/core/src/commands/placementWiring.ts:105`, `withoutStripConflicts`, `wireEnds`). **Nachgewiesen, auch mit ausgeschaltetem Schalter.**
  - Auslöser: Eine Klemme liegt an einer Stelle an 0V. Ihre zweite Darstellung wird auf eine 24V-Leitung gesetzt, deren beide Enden an Knoten liegen.
  - Folge: Die Leitung wird aufgetrennt und angeschlossen, das Netz hat 24V und 0V. Ohne die Knoten lehnt das Programm richtig ab.
  - Ursache: `wireEnds` wertet nur Anschlüsse und Verbinder aus, Knotenenden nicht. Die Leitung gilt dann als potenzialfrei. Die Vorschau nutzt denselben Weg und warnt nicht.
  - Vorschlag: das Netz der Leitung abfragen oder über Knoten weitersuchen wie `wireSource` im Plan. Test mit Knoten an einem und an beiden Enden.

## Wichtig

- **W1 Nummer steht nach dem Einsetzen in zwei Netzen** (`placementWiring.ts:350`, `releaseNumbers`, Filter `numbered`). **Nachgewiesen.** Trägt gerade die aufgetrennte Leitung keine Nummer, die übrigen Leitungen des Netzes aber `5`, wird nichts bereinigt. Danach tragen beide getrennten Netze die `5`, ohne Hinweis in der Statuszeile. `wireNumber.duplicate` meldet es erst beim Prüfen. Das passiert, wenn nach dem Nummerieren ein Stück ohne Nummer nachgezeichnet wurde. ADR 0082 und Handbuch schließen die Doppelung aus. Vorschlag: alle Nummern im zerfallenen Netz betrachten, nicht nur die der getrennten Leitung.

- **W2 Beim Schließen geht eine Nummer ohne Hinweis verloren** (`placementWiring.ts:600`, `findWiringNotices`, Zweig mit gelöschtem Symbol; `closeWires.ts`, `mergedAttributes`). **Nachgewiesen.** Oben `5`, unten `6`, beide von Hand: Nach dem Schließen gibt es nur noch `5`, die Hinweisliste ist leer. Die Vorrangregel steht im Handbuch, der Verlust im Einzelfall bleibt aber still. Vorschlag: auch hier `numberCleared` zählen, Handbuch anpassen.

- **W3 Weitergegebene Potenziale werden nicht vollständig gezählt** (`placementLookup.ts:82`, `ofNet`; bekannte Frage). **Nachgewiesen: echter Fehler, aber kein direkter Kurzschluss.** Zwei Kontakte in Reihe sind unten mit dem Ausgang einer Sicherung an 24V verbunden. 0V wird oben in die Flucht gesetzt und verbunden. Danach liegen am Netz zwischen den Kontakten und der Sicherung 24V und 0V an; sind beide Kontakte geschlossen, ist das ein Kurzschluss über die Sicherung. ADR 0083 und das Handbuch („Dabei zählt auch, was hinter Sicherungen und Kontakten liegt“) schließen das aus. Mit nur einem Kontakt oder direktem 24V lehnt das Programm richtig ab. `deleteAndCloseWires` nutzt dieselbe Funktion und hat vermutlich dieselbe Lücke. Vorschlag: in `ofNet` auch `next.propagatedPotentialIds` aufnehmen. Danach A4 in allen sechs Reihenfolgen prüfen.

## Hinweise

- **N1 Nummer auf gesperrtem Layer wird gelöscht** (`placementWiring.ts:335, 406`, `clearNumber`; nachgewiesen). Liegt eine Leitung der abgetrennten Seite auf einem gesperrten Layer, verliert sie ihre Nummer trotzdem. Neu nummeriert wird sie wegen der Sperre nicht. Mindestens im Handbuch nennen; besser behält die gesperrte Seite die Nummer.
- **N2 Beschriftung springt beim Drehen** (`packages/core/src/commands/transform.ts:104, 208`, `mapLabel(mapWire(…))`; nachgewiesen). Eine gewählte Leitung, deren Symbole nicht gewählt sind, bleibt beim Drehen liegen, ihr Textversatz dreht aber mit (500/200 wird −200/500). ADR 0084 nennt nur ganz gedrehte Leitungen. Versatz nur mitdrehen, wenn beide Enden mitgehen oder frei sind.
- **N3 Mitgezogene Leitungen werden nicht übergangen** (`EditorController.ts:3064, 3220`, `ignoreIds` beim Verschieben; nur gelesen, vermutet). Übergeben werden nur die gewählten Objekte, nicht die Leitungen, die an ihnen hängen. Ein mitgewähltes freies Symbol könnte in eine solche Leitung eingesetzt werden. Der Contract verlangt, sie zu übergehen.
- **N4 Temp-Ordner bei sehr langen Läufen** (`test/tempRoot.ts:27`, `isStaleRoot`; nur gelesen, vermutet). Ein `vitest`-Lauf im Beobachtungsmodus über 24 Stunden kann seinen Ordner an einen später gestarteten Lauf verlieren. Betroffen sind nur eigene Testdaten.
- **N5 `m12-handbook` wackelt** (ausgeführt: 2 Ausfälle in 9 Läufen, beide in Zeile 223). Mit 0,7 s Pause vor dem Speichern 20 von 20 grün. Das spricht für den bekannten `save()`-Helfer (T8), nicht für einen verlorenen Text. Bitte in dessen Korrektur einschließen.

## Geprüft und in Ordnung
- **Netze beim Einsetzen und Schließen:** In keinem der 2 366 Fälle wich die Netzliste der Anschlüsse von der eigenen Rechnung ab. Undo stellte jedes Mal alle Objekte der Seiten wieder her.
- **Nummern und Adern:** In der Zufallsprüfung nach dem Einsetzen keine zusätzliche Doppelung. Ganz verschwunden sind Nummer oder Ader nur in zwei Fällen, in denen das Symbol die ganze Leitung verdeckte. Für diesen Fall zählt `findWiringNotices` sie laut Code mit.
- **Vorschau gegen Befehl:** derselbe Plan; der vorhandene Test mit 500 Zufallsseiten ist grün.
- **Kontakte:** Die Tests decken Zähltabelle, Zusatzfälle, Einfügen, Seite duplizieren, Makro und unveränderte vorhandene Kontakte ab und sind grün. Der Code entspricht ADR 0081.
- **Texte:** Lage in Datei, Bild und PDF gleich (E2E A2), dazu Tests für SVG, DXF und Laden. Eine freigegebene Revision sperrt das Setzen und holt es mit Leitungen nach (E2E); das Textziehen läuft über denselben Weg (gelesen).
- **Zeichnen beim Ziehen:** kein Weg zu einem stehen gebliebenen Bild gefunden. Jedes Ende des Ziehens löst ein volles Bild aus, ebenso Kamera, Größe, Layer und Raster. Vier E2E mit Pixelvergleich grün.
- **Temp-Ordner:** Gelöscht wird nur der selbst angelegte Ordner oder ein Rest, bei dem Name, Inhalt der Markierung und Alter stimmen. Einer Junction folgt das Löschen nicht (Test).
- **Startwert:** ab Werk aus, eine einzige Konstante. Der Schalter in der Werkzeugleiste zeigt Zustand als Text, Form und Farbe. Die Einstellung steht nur in `settings.json`.
- **Bestand:** keine Änderung an den Quellen von `db` und `io` und keine an den Contracts für Dokument, Gerät und Leitung. Keine vorhandene Golden-Datei oder Fixture geändert, nur eine neue.
- **Handbuch:** Die geänderten deutschen Kapitel habe ich gegen den Code gelesen. Abweichungen nur dort, wo K1, K2, W1 und W3 das beschriebene Verhalten verletzen.

## Bedingungen für die Freigabe
1. K1 und K2 behoben, je mit Test.
2. W1, W2 und W3 behoben, je mit Test; das Handbuch passt danach.
3. Nach der Korrektur A3 und A4 (alle Reihenfolgen) sowie der Potenzial-Zufallstest erneut grün. Den Zufallstest um handgezeichnete Verbindungen zwischen freien Anschlüssen erweitern, sonst findet er K1 nicht.
4. N1 bis N4 beheben oder in STATUS als offen eintragen.
