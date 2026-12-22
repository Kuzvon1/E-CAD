# ADR 0039 – SPS-Hardware: Station, Baugruppe, Kanal

Status: angenommen (M7-Planung, 2026-12-22; Grundsatz vom Anwender zu bestätigen)

## Kontext
ROADMAP M7 verlangt Racks, Karten und Kanäle. Bis M6 ist jedes SPS-Symbol ein eigenes Betriebsmittel ohne Bezug zu einer Karte. Geprüft:
1. **Klemmenleiste mitbenutzen** (ADR 0028, neue Leistenart mit Kanälen als Einträge). Verworfen: Leistenanschlüsse werden galvanisch zusammengefasst und stehen im Klemmenplan, ein Analogkanal hat aber mehrere getrennte Anschlüsse. Klemmenplan, Brücken, Zubehör, Netze und Fenster bräuchten überall Ausnahmen.
2. **Kanal als Betriebsmittel.** Verworfen: Kennzeichen sind eindeutig, 16 Kanäle wären 16 Geräte in Stückliste und Betriebsmittelliste.
3. **Dasselbe Muster, eigene Entitäten.** Gewählt.

## Entscheidung
- **Baugruppe = Betriebsmittel** (`-A2`) mit Zusatzdaten `plcModule` (1:1). Kennzeichen, Ort, Funktionstext und Artikel (M6) kommen vom Device. Zentralbaugruppe und Kopfstation sind Baugruppen ohne Kanäle. Ein Device ist höchstens eines von Leiste, Kabel, Baugruppe.
- **Station** (`plcStation`): Name, Beschreibung, optional `controllerId`. Eine dezentrale Station gehört damit zum Adressraum ihrer Steuerung (eine Stufe).
- **Rack und Steckplatz** sind zwei Zahlen an der Baugruppe, keine eigene Entität: Ein Rack trägt keine weiteren Daten. Ein Baugruppenträger mit Artikel ist ein normales Betriebsmittel.
- **Kanal** (`plcChannel`): Name, Signalart, Adresse (ADR 0040), Symbolname, Kommentar, Nennsignal, Anschlussbezeichnungen.
- **Darstellung:** `SymbolInstanceObject.channelAssignments` (Anschluss → Kanal, Anschlussindex), Slots aus `resolvePlcSlots`. Alle Slots sind zugeordnet oder das Feld fehlt. Rolle `secondary`. Das Versorgungssymbol (`plcPowerSupply`) gehört nur zum Device und stellt keinen Kanal dar.
- **Anschlussbezeichnungen** schreibt der Befehl in das vorhandene Feld `connectionNames` der Darstellung und führt sie bei Änderungen nach. Netzliste, Verbindungsliste und Zeichnung bleiben dadurch unverändert. Im Eigenschaftenfenster sind sie bei zugeordneten Symbolen nur lesbar.
- **Netze:** keine Änderung. Zwei Darstellungen desselben Kanals werden nicht verbunden; sind beide verdrahtet, meldet das die Regel `plc.channelUsedTwice`.
- **Querverweise:** Baugruppen sind wie Leisten und Kabel ausgenommen, sonst zeigte jeder Kanal auf alle anderen. Der Verweis Übersicht ↔ Stromlaufplan je Kanal ist später additiv möglich.
- **Zwischenablage:** Beim Einfügen ins selbe Projekt mit „Kennzeichen behalten“ bleibt die Zuordnung, sonst entfällt sie und das Symbol ist lose. Keine Erweiterung von `ClipboardPayload`.
- **Bestand:** Lose SPS-Symbole bleiben gültig; Regel `plc.symbolNotAssigned` (info), Zuordnen per Befehl. Keine automatische Umwandlung.
- Baugruppentypen werden nicht gespeichert. Herstellerneutrale Vorlagen liefert der Code nur zum Anlegen.

## Folgen
- Reservekanäle ohne Darstellung erscheinen in der Belegungsliste.
- Stückliste und Betriebsmittelliste zählen die Baugruppe einmal, ohne Änderung an M6.
