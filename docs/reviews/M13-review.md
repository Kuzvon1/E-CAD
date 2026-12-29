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

---

# Zweiter Gang

Stand: 2026-12-29, Diff `beb1b7d..e807196` auf `m13-r2`, dazu alle Befunde des ersten Gangs. Wegwerftests nicht Teil des Commits.

**Ausgeführt:**
- Alle Versuche des ersten Gangs wiederholt, neue Einzelfälle dazu.
- Teilrechnung gegen volle Rechnung: 7 988 zufällige Schritte über mehrere Seiten, mit dem Zugriff der Vorschau und der Netz-Engine wie in der App. Dabei Unterbrechungsstellen, Potenziale, Leisten, Brücken, Knoten, freie Enden, Rückgängig, Wiederholen, verworfene und offene Transaktionen. Bei 30 % wurde zusätzlich das Anlegen einer Fluidseite versucht; ob sie entstand, habe ich nicht festgehalten.
- Vitest für die betroffenen Bereiche: 517 Tests grün, 1 übersprungen.

**Nicht ausgeführt:** E2E (Laufsperre belegt), gesamte Testsuite, typecheck, lint, Zeitmessungen.

## Ergebnis
**Nicht freigegeben.** K1, K2, W1 bis W3 sind in den gemeldeten Fällen behoben. Es bleibt ein direkter Kurzschluss über gebrückte Klemmen (K3). Die neue Potenzialregel sperrt zu viel (W4), und die Teilrechnung weicht beim Einfügen ab (W5).

## Befunde des ersten Gangs

| Befund | Stand |
|---|---|
| K1, K2, W1, W2, W3 | behoben, eigene Versuche wiederholt |
| N1 gesperrter Layer, N2 Textversatz | behoben, wiederholt |
| N3 mitgezogene Leitungen | behoben (gelesen, neuer Test grün) |
| N4 Temp-Ordner | behoben (gelesen, Test grün) |
| N5 `m12-handbook` | Wartezeit ergänzt (gelesen, nicht erneut im Fenster gelaufen) |

## Kritisch

- **K3 Gebrückte Klemmen: 24V und 0V werden direkt verbunden** (`packages/core/src/wiring/placementLookup.ts:106`, `pinNode`, Schlüssel `s:<Eintrag>`). **Nachgewiesen.**
  - Auslöser: Automatisch verbinden ist ein. Zwei Klemmen einer Leiste sind im Klemmeneditor gebrückt und noch nicht verdrahtet. Über ihnen stehen 24V und 0V in Flucht. Ein Klick setzt eine Doppelstockklemme oder ein zweipoliges Schütz dazwischen.
  - Folge: Bei der Doppelstockklemme ein Netz mit 24V und 0V, `Projekt prüfen` meldet `net.shortCircuit`. Beim Schütz liegen beide Potenziale am Klemmennetz an, der Kurzschluss entsteht beim Schalten.
  - Ursache: Klemmen ohne Leitung haben kein Netz. Der Ersatzschlüssel kennt nur den Eintrag, nicht die Brücke. Die beiden Klemmen gelten als getrennte Leiter.
  - Setzt man die Potenziale einzeln nacheinander, lehnt das Programm richtig ab.
  - Vorschlag: Schlüssel aus `createStripJoinKey` bilden und die Anschlüsse aller Darstellungen der gebrückten Klemmen aufnehmen. Brücken auch in `placementMixed.test.ts` aufnehmen, dort fehlen sie.

## Wichtig

- **W4 Eine Wende- oder Stern-Dreieck-Schaltung stört das Verbinden im ganzen Projekt** (`placementPlan.ts:226`, `Groups.join`; `closeWires.ts:267, 295`). **Nachgewiesen.**

  | Schon im Projekt | Neuer, getrennter Motorabgang (Soll 9 Leitungen) |
  |---|---|
  | nichts | 9 |
  | Wendeschaltung | 7 |
  | Stern-Dreieck | 6 |

  - Ursache: L1 und L3 hängen über die Schütze zusammen und gelten überall im Projekt als ein Leiter mit zwei Potenzialen. Jede weitere Verbindung an L1 oder L3 wird abgelehnt, auch zu einem Anschluss ganz ohne Potenzial. Es entstehen Abgänge, bei denen einzelne Außenleiter fehlen. Die Vorschau zeigt das, eine Meldung gibt es nicht.
  - Handbuch 05 und 21 sagen nur, dass „dort“ bzw. „hinter einer Wendeschaltung“ nichts verbunden wird. Das trifft nicht zu.
  - Auch das Schließen ist betroffen: Eine dreipolige Sicherung vor einer Wendeschaltung lässt sich nicht mit `Löschen und Leitung schließen` entfernen. Gemeldet werden verschiedene Potenziale, obwohl jeder Pol auf beiden Seiten denselben Außenleiter hat.
  - Vorschlag: Nur ablehnen, wenn zwei verschiedene Leiter verbunden würden, die **beide** ein Potenzial haben, und zusammen mehr als eines vorkommt. Hat eine Seite keines, entsteht keine neue Verbindung zwischen Potenzialen. Die Gegenprobe beim Schließen ebenso gegen den Stand vorher vergleichen. Beide Schaltungen als Test.

- **W5 Teilrechnung übersieht mit eingefügte Leitungen** (`placementWiring.ts:395, 710`, `touchedNets`; `connectivity/region.ts`). **Nachgewiesen.**
  - Auslöser: Einfügen (nach Code ebenso ein Makro) bringt eine Verbindung zwischen zwei Unterbrechungsstellen Q und R mit und dazu einen freien Kontakt, der auf eine vorhandene Leitung zwischen Q und R trifft.
  - Folge: Es bleibt ein Netz, die volle Rechnung behält die Nummer auf beiden Teilen. Die Teilrechnung löscht sie auf einem Teil. Mit „Beim Zeichnen nummerieren“ trägt dasselbe Netz danach `5` und `1`. Die Netzliste selbst stimmt.
  - Ursache: Die Netze von vorher stammen aus dem Stand vor dem Einfügen. Mit eingefügte Leitungen gibt es dort nicht, und sie werden nicht nachgereicht.
  - Der vorhandene Zufallstest findet das nicht, weil er weder einfügt noch den Zugriff der Vorschau übergibt.
  - Vorschlag: alle in der Befehlsfolge neu angelegten Leitungen, Knoten und Verbinder samt ihren früheren Netzen aufnehmen, oder nach Einfügen und Makro voll rechnen.

## Geprüft und in Ordnung
- **Teilrechnung sonst:** in den 7 988 Schritten keine Abweichung (4 925 beim Platzieren, 3 063 beim Einfügen; beim Einfügen wurde nur 58-mal eine Leitung geändert). Auch nach Rückgängig, verworfener Transaktion und in offener Transaktion.
- **Alltagsfälle ohne Wende- oder Stern-Dreieck-Schaltung:** Motorabgang mit Sicherung, Schütz und Motor vollständig verbunden, zwei Strompfade nebeneinander zwischen 24V und 0V ebenso. Einstiegsbeispiel in allen sechs Reihenfolgen grün (Test A4).
- **Netze beim Einsetzen und Schließen:** Zufallsprüfung des ersten Gangs wiederholt, keine Abweichung.
- **Schließen-Befehl:** wählbar, sobald nur Symbole gewählt sind und eines mindestens zwei Leitungen hat; der Grund kommt aus dem Befehl (gelesen, Tests grün). Handbuch 05 beschreibt es so.
- **Strg nach der SPS-Rückfrage:** Die Tasten reisen mit dem Ablagepunkt durch die Rückfrage (gelesen, Tests grün).
- **ADR 0082 und 0083, Handbuch 05 und 21:** passen zum Verhalten, außer bei K3, W4 und W5.

## Bedingungen für die Freigabe
1. K3, W4 und W5 behoben, je mit Test.
2. Zufallstests erweitert: Brücken im Potenzialtest, Einfügen mit Zugriff der Vorschau im Vergleich der Netzrechnungen.
3. Handbuch 05 und 21 sowie ADR 0083 an die geänderte Potenzialregel angepasst.
4. Danach A3, A4 und die M13-E2E erneut grün.

---

# Dritter Gang

Stand: 2026-12-30, Diff `53cfbbe..a9d0031` auf `m13-r3`. Wegwerftests nicht Teil des Commits.

**Ausgeführt:**
- **Eigene Suche nach neuen Wegen zwischen Potenzialen:** 35 333 zufällige Klicks auf 9 000 Projekten mit je zwei Seiten, davon 15 942 mit neuen Leitungen und 1 709 mit mindestens drei auf einmal; dazu 3 265-mal Löschen und Schließen, teils mit zwei Symbolen. Netze und Schaltglieder habe ich direkt aus den Objekten nachgerechnet, ohne die Netzrechnung des Programms. Verglichen wurde je Schaltstellung: bis acht Schaltglieder alle, darüber 160 Stichproben.
  - Dabei: Symbolbrücken, Klemmen mit bis zu drei Ebenen, Sicherungs- und Trennklemmen, Stift und Buchse, Leistenbrücken, gleichnamige Potenzialverbinder, Unterbrechungsstellen über Seiten, SPS-Symbole aus der Bibliothek, Wende- und Stern-Dreieck-Schaltungen, zwei Teile in einem Schritt.
  - Gegenprobe der Suche: Einen von Hand gezeichneten Kurzschluss über gebrückte Klemmen und einen Kontakt zwischen zwei Potenzialen meldet sie.
- Versuche des ersten Gangs wiederholt.
- Vitest für die betroffenen Bereiche: 535 Tests grün, 1 übersprungen. `pnpm typecheck` grün, ESLint für die geänderten Ordner in core ohne Befund.
- E2E unsichtbar mit Laufsperre: `m13-wiring`, `m13-accept`, `m13-contacts`, `m13-texts`, `m13-drag-redraw`, `m13-pages`, `m12-handbook`, 23 von 23 grün.

**Nicht ausgeführt:** gesamte Testsuite, Lint und Formatprüfung über alles, übrige E2E, Zeitmessungen A6 im Fenster.

## Ergebnis
**Freigegeben.** Kein Befund, der die Freigabe verhindert. Ein offener Punkt für `docs/STATUS.md` (N6).

## Befunde des zweiten Gangs

| Befund | Stand |
|---|---|
| K3 gebrückte Klemmen | behoben; in der Suche mit 1 151 Leistenbrücken kein Fall |
| W4 Sperre durch Wende- und Stern-Dreieck-Schaltung | behoben; Abgänge daneben vollständig, Sicherung vor der Wendeschaltung lässt sich schließen |
| W5 Einfügen mit eigenen Leitungen | behoben; der Befehl rechnet dann voll. Der neue Test bildet meinen Fall nach und ist grün, meinen eigenen Versuch habe ich nicht wiederholt |

Die Abweichung von meinem Vorschlag zu W4 ist richtig: Er hätte Leitungen am Schaltglied vorbei zugelassen.

## Verhindert die Freigabe
Nichts. In keinem der geprüften Fälle entstand mit Bibliothekssymbolen ein Netz mit zwei Potenzialen oder ein neuer Weg zwischen zwei Potenzialen.

## Offener Punkt für STATUS
- **N6 Eigene Symbole mit Durchgang zwischen zwei Polen** (`packages/core/src/wiring/placementPlan.ts:498`, `PartNets.feed`; nachgewiesen). Ein selbst angelegtes Symbol hat zwei Pole und dazu einen Durchgang vom einen zum anderen Pol. Setzt man es in eine 24V- und eine 0V-Leitung, werden beide aufgetrennt, und zwischen 24V und 0V liegt ein Schaltglied. Das gilt auch bei ausgeschaltetem Schalter.
  - Warum es die Freigabe nicht verhindert: Kein Netz bekommt zwei Potenziale, die Netzliste stimmt. Den Durchgang hat der Anwender selbst so festgelegt und das Symbol auf beide Leitungen gesetzt. In der mitgelieferten Bibliothek gibt es kein solches Symbol (alle durchgesehen). Verbindet eine Brücke statt eines Durchgangs die Pole, bleibt ein Pol richtig offen.
  - Abweichung von ADR 0083 (b) und Handbuch 05 („Durch das Einsetzen kämen zwei Potenziale zusammen … Dann bleibt der Pol offen“).
  - Vorschlag: In `feed` auch dann prüfen, wenn ein anderer Pol desselben Teils über einen Durchgang schon an einem Leiter hängt.

## Geprüft und in Ordnung
- **Alltägliche Schaltungen vollständig verbunden**, jeweils in leerem Projekt, neben Wende- und neben Stern-Dreieck-Schaltung: SPS-Eingang, SPS-Ausgang mit Schütz, Relaisausgang, Motorabgang mit Motorschutz, Schütz, Sicherung, Dreistockklemme und Motor (15 von 15 Leitungen), Lampe L1–N, Strompfad an 24V1 hinter einer Sicherung an 24V. Einstiegsbeispiel und Motorabgang zusätzlich in den Tests.
- **Schließen:** Die gelockerte Regel für Schaltglieder, Sicherungen und Klemmen brachte in 3 265 Fällen keinen Weg, der bei geschlossenem Schaltglied nicht schon bestand.
- **Netze beim Einsetzen und Schließen:** Zufallsprüfung des ersten Gangs wiederholt, keine Abweichung.
- **Handbuch 05 und 21, ADR 0082 und 0083:** passen zur Regel, außer bei N6.

## Vor dem Abschluss
Gesamte Testsuite, Lint, Formatprüfung und die Zeitmessung A6 laufen wie geplant einmal allein beim Orchestrator. `usableLookup` geht jetzt je Klick alle Objekte durch; im Kern hält der vorhandene Zeittest sein Budget, im Fenster habe ich nicht gemessen.
