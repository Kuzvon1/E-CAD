# M14 – Fachprüfung Funktionen am Artikel

Geprüft: 28 Vorlagen, Wörter der Kurzschreibweise, Kontaktklassen aus ADR 0086, Schaltzeichen `contact.thermal.no`, Wahl des Schaltzeichens je Funktion. Grundlage ist allgemeines Fachwissen zur Anschlussbezeichnung von Schaltgeräten (Umfeld IEC 60947 / EN 50005, EN 50011, EN 50012). Es lag kein Normtext vor, Datenblätter wurden nicht benutzt. Das ist eine Einschätzung und kein Konformitätsnachweis.

## Bitte als Elektrotechniker prüfen
Nach Wichtigkeit. Jede Vorlage ist nur ein Startwert; es gilt der Aufdruck am Gerät.

| Nr. | Punkt | Warum unsicher |
|---|---|---|
| 1 | **Fehlerstromschutzschalter** `rcd2p` 1/2 3/4, `rcd4p` 1/2 3/4 5/6 7/8 | Am Gerät steht am Neutralleiterpol meist `N`, oben wie unten. Zwei gleiche Namen in einer Funktion erlaubt das Datenmodell nicht. Die Vorlage folgt deshalb dem Schaltzeichen der Bibliothek. Welcher Pol N ist, sagt sie nicht |
| 2 | **Leitungsschutzschalter mit N** (`breaker2p`, `breaker4p`) | gleiche Lage; gemeint sind Geräte ohne eigenen N-Pol |
| 3 | **Not-Halt mit zwei Öffnern** 11/12 und 21/22 | Beide sind eigene Funktionen mit dem Schaltzeichen `push.estop`. Gezeichnet erscheinen also zwei Pilzköpfe an einem Gerät. Ob für den zweiten Kanal ein schlichter Öffner besser ist, ist Darstellungssache |
| 4 | **Netzteil** L/N/+/- | ohne Schutzleiter und ohne doppelte Ausgangsklemmen, weil das Schaltzeichen sie nicht hat. Trägt ein Artikel `PE`, findet das Programm kein Schaltzeichen und sagt das |
| 5 | **Zeitwechsler** 15/16/18 | Die Namen verraten nicht, ob anzug- oder abfallverzögert. Vorgabe ist anzugverzögert, auch bei 25/26/28. Für abfallverzögerte Relais das Schaltzeichen am Artikel wählen |
| 6 | **Hilfskontaktblöcke** 53/54 63/64, 53/54 61/62, 51/52 61/62 | verbreitet für Blöcke, die hinter vier Kontakten weiterzählen. Es gibt Blöcke, die bei 2 oder 3 beginnen |
| 7 | **Hilfsschütz 2 S + 2 Ö** 13/14 21/22 31/32 43/44 und **3 S + 1 Ö** 13/14 21/22 33/34 43/44 | verbreitete Anordnung, Lage der Öffner kann je Gerät abweichen |
| 8 | **Schütz mit eingebautem Öffner** 21/22 | üblich, es kommt auch 11/12 vor |
| 9 | **Taster** 13/14 und 21/22, **Not-Halt** 11/12 | Einzelne Kontaktelemente tragen oft nur `.3/.4` und `.1/.2`; die Ordnungsziffer ergibt sich erst aus dem Platz am Gerät |
| 10 | **Hilfsschütz trägt „Relaisspule“**, nicht „Schützspule“ | Festlegung: Der zweibuchstabige Vorschlag lautet dann KF statt QA. Die Zeichnung ist dieselbe |

## Einschätzung im Übrigen
| Punkt | Einschätzung |
|---|---|
| Spule A1/A2, Hauptkontakte 1/2 3/4 5/6, Meldeleuchte X1/X2 | verbreitete Praxis |
| Überlastrelais 95/96 Öffner, 97/98 Schließer | verbreitete Praxis |
| Wechsler gemeinsam/Öffner/Schließer: 11/12/14 | verbreitete Praxis, in Schreibweise, Vorlagen und Import durchgehend so |
| Hauptbahnen von Schutzschaltern und Überlastrelais als Schließer im Hauptstromkreis | Festlegung aus ADR 0026, hier übernommen. Die Hauptbahn eines Überlastrelais ist kein Schaltglied |
| Leistungskontakte der Schutzschalter ohne Nennwerte | bewusst; Strom, Spannung und Schaltvermögen prüft das Programm nicht |
| Klassen: gewöhnlich, voreilend, nacheilend, anzug-, abfallverzögert, Überlast ersetzen einander nicht | fachlich richtig. Für einen verzögerten Kontakt darf ein halber Zeitwechsler stehen; ob die Verzögerungsart stimmt, bleibt offen (Nr. 5) |
| `SF` voreilender Schließer, `ÖS` nacheilender Öffner | eigene Abkürzungen („früh“, „spät“), nicht genormt |
| `S`, `Ö`, `W`, `NO`, `NC`, `CO` | verbreitet. Die übrigen Kürzel (`SV`, `ÜS`, `TS`, `OLNO` …) sind eigene Festlegungen |

## Fallen der Kurzschreibweise
- `S 1/2` ist ein Hilfskontakt, auch wenn die Namen nach Hauptkontakt aussehen. Hauptkontakte schreibt man `Haupt 1/2`, einen Hauptstrom-Öffner `@contactNC(NC,main) 1/2`.
- `@circuitBreaker 1/2` ohne Klammer hat keine Kontaktart, weil die Funktionstabelle keine nennt, und findet dann kein Schaltzeichen. Für Schutzschalter gibt es `LS`, `FI`, `FILS`, `Motorschutz`. Dasselbe gilt für `mainSwitch`, `loadBreakSwitch`, `fuseDisconnector`, `keySwitch`, `selectorSwitch`, `rotarySwitch` und `plcRelayOutput`: hier die Klammer angeben, etwa `@mainSwitch(NO,main) 1/2 3/4 5/6`.
- Tabellenprogramme können eine Zelle, die mit `@` oder `-` beginnt, als Formel lesen. Die Zelle vorher als Text formatieren. Ein Fehlerwert in der Spalte wird beim Import gemeldet, nicht als „keine Angabe“ gewertet.
- Eine Spalte „Kontakte“ mit freiem Text (`2S+2Ö`) wird vorgeschlagen, ihre Zeilen scheitern dann. Abhilfe: Zuordnung der Spalte im Assistenten entfernen.

## Schaltzeichen 97/98
Selbst gezeichnet, als gerendertes Bild neben 95/96 angesehen. Grundform ist der Schließer der Bibliothek, dazu das ϑ auf der Seite des Schaltmessers, beim Öffner rechts, beim Schließer links. Kein Text berührt eine Linie. Die Kennzeichnung durch ϑ statt durch ein eigenes Auslösezeichen ist von 95/96 übernommen und ebenso wenig gegen einen Normtext geprüft. In der App, gedreht oder gespiegelt wurde es nicht angesehen.

## Wahl des Schaltzeichens
- Kontaktart, Stromkreis und Polzahl müssen passen, sonst gilt das bevorzugte Schaltzeichen nicht. Die Klasse (verzögert, voreilend) wird beim bevorzugten nicht geprüft.
- Lieber kein Schaltzeichen als ein falsches: dreipoliger Fehlerstromschutzschalter, einpoliger Motorschutz und Netzteil mit PE bleiben ohne.
- Ohne Kontaktart zählt die Zahl der Anschlüsse. Bei gleicher Zahl gewinnt das Schaltzeichen mit den meisten gleichen Namen; `PE` muss auf beiden Seiten stehen.
- Mehr als vier Hauptpole werden als einpolige Leistungsschließer gezeichnet.

## Umsetzung
`packages/core/src/articles/{functionNotation,functionTemplates}.ts`, `packages/symbols/src/functionSymbols.ts`, `packages/io/src/import/articleMapping.ts`; Tests `packages/core/test/articles/`, `packages/symbols/test/functionSymbols.test.ts`, `packages/io/test/importFunctions.test.ts`.
