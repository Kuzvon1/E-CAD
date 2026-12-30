# ADR 0088 – Kurzschreibweise der Funktionen

Status: angenommen (M14-Planung, 2026-12-30)

## Kontext
CSV und XLSX bekommen eine Spalte „Funktionen“. Die Vorgabe nennt `Spule A1/A2; Haupt 1/2 3/4 5/6; S 13/14; Ö 21/22; W 11/12/14`. Fehler sind mit Zeile und Stelle zu nennen.

## Entscheidung
```
zelle    = leer | "-" | eintrag { trenner eintrag } [ trenner ]
trenner  = ";" | Zeilenumbruch
eintrag  = wort pol { pol } [ text ]           Teile durch Leerzeichen getrennt
wort     = Schlüsselwort | "@" Funktionsart [ "(" NO|NC|CO "," main|auxiliary ")" ]
pol      = name "/" name { "/" name } | name    einzelner Name nur bei Funktionen ohne Kontaktart
name     = 1 bis 16 Zeichen außer Leerraum / ; "
text     = '"' 1 bis 60 Zeichen außer " '"'
```
- Leere Zelle = keine Angabe, `-` = ausdrücklich keine Funktion (ADR 0085).
- Groß- und Kleinschreibung der Schlüsselwörter ist gleichgültig, deutsche und englische gelten immer beide. Anschlussnamen bleiben, wie sie sind. Vorher Unicode-Normalform NFC.

| Wort | auch | Bedeutung | mehrere Pole |
|---|---|---|---|
| `S` | `NO` | Schließer | je Pol eine Funktion |
| `Ö` | `OE`, `NC` | Öffner | je Pol eine |
| `W` | `CO` | Wechsler, gemeinsam/Öffner/Schließer | je Pol eine |
| `SV`, `ÖV` | `NOD`, `NCD` | anzugverzögert | je Pol eine |
| `SR`, `ÖR` | `NOR`, `NCR` | abfallverzögert | je Pol eine |
| `SF`, `ÖS` | `NOE`, `NCL` | voreilend, nacheilend | je Pol eine |
| `ÜS`, `ÜÖ` | `OLNO`, `OLNC` | Überlastkontakt | je Pol eine |
| `TS`, `TÖ` | `PBNO`, `PBNC` | Taster | je Pol eine |
| `NotHalt` | `EStop` | Not-Halt, Öffner | je Pol eine |
| `Haupt` | `Main` | Hauptkontakte | eine Funktion |
| `Motorschutz` | `MotorProtector` | Hauptbahnen | eine |
| `Überlast` | `Overload` | Hauptbahnen | eine |
| `LS`, `FI`, `FILS` | `Breaker`, `RCD`, `RCBO` | Schutzschalter | eine |
| `Sicherung` | `Fuse` | Sicherung | eine |
| `Spule` | `Coil` | Spule allgemein | eine |
| `Schützspule`, `Relaisspule` | `ContactorCoil`, `RelayCoil` | | eine |
| `Leuchte`, `Netzteil` | `Lamp`, `PSU` | | eine |

- Ob mehrere Pole eine oder mehrere Funktionen ergeben, entscheidet allein das Wort. Es wird nichts aus dem Zusammenhang geschlossen; `Spule` neben `Haupt` bleibt eine allgemeine Spule.
- `@…` erreicht jede Funktionsart und fasst alle Pole zu einer Funktion zusammen. Ohne Klammer gelten Kontaktart und Stromkreis der Tabelle. Der Schreiber benutzt es, wenn kein Wort genau passt; damit ist jede gültige Liste schreib- und lesbar, außer dem bevorzugten Schaltzeichen.
- **Fehler:** der erste von links, mit Grund, Stelle in der Zelle (ab 1) und dem Stück (`FunctionNotationError`). Die ganze Zeile wird dann nicht übernommen, wie bei anderen Spalten.
- Der Leser geht einmal über den Text, ohne reguläre Ausdrücke mit Rücksprung; Zellen über 4 000 Zeichen sind ein Fehler.

## Folgen
- In CSV mit Semikolon muss die Zelle in Anführungszeichen stehen; Tabellenprogramme tun das selbst. Text in der Zelle verdoppelt dann seine Anführungszeichen.
- Neue Wörter lassen sich ergänzen, vorhandene nie umdeuten.
- **Preisliste ohne Spalte „Funktionen“ einlesen löscht keine Funktionen.** `upsert` schreibt ganze Datensätze; ohne Gegenmaßnahme wären alle von Hand gepflegten Funktionen weg. Main übernimmt deshalb vor dem Schreiben die vorhandenen Funktionen, wenn die Datei keine Angabe macht (Spalte fehlt oder Zelle leer). Löschen geht im Editor oder mit `-`. Der Editor selbst schreibt weiter genau, was er zeigt.

## Nachtrag (M14 T3, 2026-12-30)
- **`@art(-)`** = ausdrücklich ohne Kontaktart: `wort = … | "@" Funktionsart [ "(" ( NO|NC|CO "," main|auxiliary | "-" ) ")" ]`. Nötig, weil `@art` ohne Klammer die Kontaktart der Tabelle meint. Ein Sensor mit drei Leitern, `@proximitySensor(-) 1/4/3`, ließe sich sonst nicht schreiben. Der Schreiber lässt die Klammer weg, wenn die Angaben der Tabelle entsprechen.
- **Zeilenumbrüche** (`\n`, `\r\n`, `\r`) dürfen sich häufen, am Ende und hinter einem `;` stehen; Leerzeilen zählen nicht als Eintrag. Ein `;` ohne Eintrag davor (`;;`, `;` am Anfang) bleibt ein Fehler (`unexpectedText`).
- **Fehlerwert einer Zelle** (`#NAME?`) in der Spalte „Funktionen“ ist ein Zeilenfehler `invalidFunctions` ohne Stelle, Grund und Stück, keine leere Zelle. Tabellenprogramme lesen `@…` und `-…` leicht als Formel; die Angabe fehlte sonst ohne Meldung.
- **Fehlerstück im Import:** `ArticleImportRowError.found` trägt das Stück aus `FunctionNotationError`, höchstens 40 Zeichen. `position`, `notation` und `found` sind immer zusammen vorhanden oder fehlen zusammen.

## Nachtrag (M14 T4, 2026-12-30): dieselbe Regel für die Projektkopie
- **Stamm ohne Angabe löscht keine Funktionen im Projekt.** „Projektartikel aus Stamm aktualisieren“ und „Projektkopie mit den Stammdaten überschreiben“ übernehmen in diesem Fall die Funktionen der Projektkopie; als Abweichung zählt die fehlende Angabe nicht. „Hat keine“ (leere Liste) ist eine Angabe und gilt.
- **Fehlt die Angabe nur im Projekt**, ergänzen „Artikel zuordnen“, „Gerät einfügen“ und der Tausch sie aus dem Stamm, auch beim Zubehör. Der Dialog sagt das. Alle übrigen Abweichungen entscheidet weiter der Anwender, Vorgabe ist die Projektkopie.
- Core `diffProjectArticles` vergleicht unverändert alle Felder; die Regel steht in `renderer/articles/projectCopy.ts` (`keepRecorded`, `decideCopy`).
