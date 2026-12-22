# ADR 0041 – Sensor/Aktor am Kanal aus den Netzen ableiten, Konsistenzprüfung

Status: angenommen (M7-Planung, 2026-12-22)

## Kontext
Die Belegungsliste nennt je Kanal den Sensor oder Aktor. Eine zweite, von Hand gepflegte Zuordnung würde der Zeichnung irgendwann widersprechen (CLAUDE.md: berechnen, nie pflegen).

## Entscheidung
- `computePlcAssignments(state, connectivity)` (core `src/plc`, rein) liefert je Kanal Status, Feldgeräte, unpassende Geräte und anliegende Potenziale. Nichts davon wird gespeichert.
- **Suche:** vom Netz des Kanals aus. Klemmen, Stecker und Kabel liegen durch ADR 0028/0029 schon im selben Netz. Netze mit direktem Potenzial (24V, 0V) werden nie durchsucht, sonst hinge jedes Gerät am 0-V-Leiter an jedem Analogeingang.
- Findet sich im Netz kein passendes Gerät, geht die Suche über Potenzialdurchgänge weiter (höchstens 8), z. B. Ausgang → Hilfskontakt → Spule. Die kleinste Entfernung gewinnt; mehrere Geräte gleicher Entfernung werden alle genannt.
- Welche Funktion zu welcher Signalart passt, steht in EINER Tabelle über alle `FunctionKinds` (`PlcFieldRoleTable`).
- **Spannungsprüfung:** Nennsignal des Kanals gegen den Spannungstext anliegender L-/DC+-Potenziale, nur wenn beide als „Zahl V AC/DC“ lesbar sind. Sonst kein Befund.
- **Beim Platzieren** prüft `checkPlcPlacement` Signalart, Slot- und Anschlusszahl, belegte Kanäle und Adressen. Dialog und Befehl nutzen dieselbe Funktion. Nach dem Verdrahten werten Belegungsfenster, Bericht und Regelprüfung das Ergebnis aus.

## Folgen
- Nach jeder Änderung stimmt die Belegung ohne weiteres Zutun.
- Grenzen: Hinter Koppelrelais endet die Suche an der Relaisspule. Ein Gerät ohne eindeutige Funktion (Black Box) wird nicht erkannt; der Kanalkommentar bleibt frei.
