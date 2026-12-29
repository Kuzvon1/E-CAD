# ADR 0083 – Fluchtende Anschlüsse automatisch verbinden

Status: angenommen (M13-Planung, 2026-12-29; Startwert „aus“ vom Anwender entschieden, 2026-12-29)

## Kontext
Steht ein neues Symbol genau unter einem anderen, soll die Leitung von selbst entstehen. Entscheidung des Anwenders: Verschiedene Potenziale werden nie automatisch verbunden.

## Entscheidung
- Gehört zum Plan aus ADR 0082. Reihenfolge: erst einsetzen, dann verbinden, was noch frei ist.
- Partner ist der nächste freie, genau fluchtende, entgegengerichtete Anschluss oder Verbinder.
- **„Nichts dazwischen“ ist wörtlich gemeint:** keine Symbolgrafik, kein Anschluss, Verbinder oder Knoten und auch keine kreuzende Leitung. Unsichtbares zählt mit. Grafik, Texte, Maße und Kabellinien zählen nicht. Eine Obergrenze für den Abstand gibt es nicht.
- **Potenziale** vergleichen wir je **Leiter** (`Conductor`): alle Netze und offenen Anschlüsse, die über Leitungen, Brücken und Durchgänge der Schaltglieder in **beliebiger Richtung** erreichbar sind (Review M13, K1 und W3; `propagatedPotentialIds` allein reicht nicht, und je Symbol gerechnet entstehen Kurzschlüsse). Zwei Leiter werden nur verbunden, wenn zusammen höchstens ein direktes Potenzial vorkommt. Verbindungen desselben Klicks und Durchgänge des gesetzten Symbols zählen mit, von oben nach unten und von links nach rechts. Folge: Wo Schaltglieder selbst zwei Potenziale verbinden (Wendeschaltung), wird nichts mehr automatisch verbunden.
- Eine gesonderte Schlussprüfung über die Netze rechnet der Befehl nicht: Der Plan arbeitet auf den echten Netzen, ist damit für Vorschau und Befehl derselbe, und eine vollständige Netzberechnung je Klick sprengte das Budget.
- Nur beim Platzieren (Symbol, Potenzialverbinder, Unterbrechungsstelle, SPS- und Klemmensymbol). Nie beim Verschieben, Einfügen oder bei Makros.
- Schalter in Werkzeugleiste und `Ansicht`, gespeichert in `settings.json`. Startwert ist allein `AutoConnectDefault`: ab Werk **aus**, mit gut sichtbarem Schalter (Anwender, 2026-12-29). `Strg` beim Klicken unterdrückt Einsetzen und Verbinden einmalig. Auf der Zeichenfläche war `Strg` mit der Maus bisher ohne Bedeutung; unter macOS gilt `Cmd`, weil `Ctrl`+Klick dort das Kontextmenü öffnet.

## Nachweis am Einstiegsbeispiel (A4)
Reihenfolge des Handbuchs, alles auf X 100:

| Gesetzt | oben | unten |
|---|---|---|
| 24V (40) | – | – |
| 0V (200) | 24V in Flucht: verschiedene Potenziale, nichts | – |
| F1 (60–72) | mit 24V verbunden | 0V: hinter F1 liegt 24V, nichts |
| S1 (92–104) | mit F1 | nichts |
| S2 (120–132) | mit S1 | nichts |
| K1 (160–172) | mit S2 | mit 0V: Die Spule gibt kein Potenzial weiter |

Ergebnis: alle fünf senkrechten Leitungen. Andere Reihenfolgen führen über das Einsetzen zum selben Strang, etwa K1 zuerst (24V–K1–0V) und danach F1, S1 und S2 in die Leitung.

## Folgen
- Drehstromabgänge mit gekreuzten Leitern und Verbindungen über eine Querleitung hinweg zeichnet man von Hand.
- Die Ziellage der Leitung ist gerade, die Führung `defaultRouting`.
- Vorhandene E2E laufen im Werkszustand (aus) unverändert weiter.
