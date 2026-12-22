# ADR 0018 – Leitungsmodell: Leitung als Seitenobjekt mit Ankern, Knoten, Verbinder, Potenzialdefinitionen (Migration 4)

Status: angenommen (M3, 2026-12-20) – Dateiformat-Grundsätze (Punkte 1, 3, 4, 5) werden dem Anwender zur Bestätigung vorgelegt (docs/plans/M3.md, Rückfragen).

## Kontext
M3 verlangt Leitungen mit Auto-Routing, Knoten, Abzweige, Anschlusspunktfang, Potenzialverfolgung über Seiten (Sprungmarken, Potenzialverbinder) und eine Netzliste, die gegen erwartetes JSON stimmt. M5 (Klemmen, Kabel, Verbindungsliste) und M8 (Verdrahtungsliste) bauen darauf auf. Was in der `.ecad` steht, lässt sich später kaum ändern (ADR 0010: Felder nie umbenennen). ADR 0009: neue Entitäten = `EntityTypeMap` + Validatoren + db-Mapping, Undo/Persistenz kommen dann ohne Zusatzcode. ADR 0014: Anschluss-IDs werden nie umgedeutet, damit Leitungen darauf verweisen können.

Optionen für die Verbindung:
1. **Geometrisch abgeleitet**: Leitungen sind Linienzüge; verbunden ist, was auf demselben Punkt liegt. Einfach, aber zerbrechlich: Verschieben um 1/100 mm trennt, übereinanderliegende Linien verbinden ungewollt, Kreuzung und Abzweig sind nur über Zusatzregeln unterscheidbar, die Netzliste hängt an Rundung.
2. **Leitung als Objekt mit ausdrücklichen Ankern** an Symbolanschluss, Knoten oder Verbinder; Endpunkte der Geometrie werden aus den Ankern berechnet.
3. **Nur logische Verbindungen** (Anschluss–Anschluss) ohne gezeichnete Leitung – passt nicht zu einem Schaltplan, in dem Leitungsführung Teil der Dokumentation ist.

## Entscheidung
Option 2 (Contracts `wiring.ts`, `wireModel.ts`).

1. **Leitung** = Seitenobjekt `wire` mit `from`/`to` (`WireEnd`: `connection` | `junction` | `connector` | `free`), inneren Knickpunkten `vertices`, `routing` (`auto`/`manual`), Attributen (Nummer, Querschnitt, Farbe, ADR 0021), Stil (ByLayer) und Beschriftungslage. Die Endpunkte werden **nicht gespeichert**, sondern aus dem Anker berechnet (`getWireEndPosition`, `layoutWire`). Damit kann eine Leitung geometrisch nie „abreißen“; Verschiebe-Befehle führen nur die Knickpunkte nach (ADR 0024). Leitungen sind gewöhnliche Seitenobjekte: Auswahl, Layer, Zeichenreihenfolge, Undo, Spatial Index und Display-Liste gelten unverändert.
2. **Leitungen enden immer an Ankern**, nie mitten auf einer Leitung. Kreuzende Leitungen sind nie verbunden. Ein Abzweig ist ein **Knoten** (`junction`, Position + Darstellung `auto`/`dot`/`plain`); der Zeichenbefehl teilt dazu die vorhandene Leitung. Knotenart (Ende, Knick, T-Abzweig, Kreuzungsabzweig) wird aus der Zahl der Leitungen abgeleitet. Höchstens vier Leitungen je Knoten (eine je Richtung).
3. **Seitenübergreifend nur über Namen**:
   - **Unterbrechungsstelle** (`continuation`, Bezeichnung + Richtung): alle mit gleicher Bezeichnung bilden projektweit ein Netz (Paar oder Stern). Gegenstück-Anzeige (Querverweis) folgt in M4.
   - **Potenzialverbinder** (`potentialConnector`) verweist auf eine **Potenzialdefinition** (neue Entität `potential`: Name eindeutig, Art L/N/PE/PEN/DC+/DC−/Signal/Sonstiges, Spannung, Vorgaben für Farbe/Querschnitt). Alle Verbinder derselben Definition gehören zum selben Netz (globale Netzbezeichnung). Zwei Definitionen in einem Netz = Kurzschluss (Regelprüfung).
   Ein ausdrücklicher Verweis „Unterbrechungsstelle A zeigt auf B“ wurde verworfen: Paare über Bezeichnung sind in der Praxis üblich, überstehen Kopieren/Einfügen und brauchen keine Pflege beim Löschen.
4. **Attribute an der gezeichneten Leitung** (nicht am Netz): Querschnitt und Farbe können innerhalb eines Netzes wechseln (z. B. Steuerleitung 0,75 mm² hinter einer 1,5-mm²-Einspeisung); die Nummerierung je Netz schreibt dieselbe Nummer auf alle Leitungen des Netzes (ADR 0021).
5. **Mitgelieferte Layer** `wires` (Leitungen, Knoten), `wireLabels` (Beschriftung), `connectors` (Verbinder) mit festen IDs `…0108`–`…0110`.
6. **Invarianten** (core, beim Schreiben UND Laden): Anker-Ziel existiert, liegt auf derselben Seite, hat die passende Art, Anschluss-ID existiert in der Projektsymbol-Definition; `from ≠ to`; Knoten ≤ 4 Leitungen; Potenzialname eindeutig; Potenzialdefinition nur löschbar, wenn unbenutzt; Grenzwerte aus `WireLimits` usw. Orthogonalität ist **keine** Invariante (schräge Segmente sind gültig, Regelprüfung meldet sie als Hinweis).

**Migration 4 `wires_and_potentials`** (Umsetzung T1a, `packages/db/src/migrations/0004_wires_and_potentials.ts`, Literale eingefroren):
```sql
CREATE TABLE potential (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))   -- voltage, description, defaultColor, defaultCrossSection
) STRICT;
CREATE UNIQUE INDEX potential_by_name ON potential(name);

ALTER TABLE page_object ADD COLUMN from_object_id TEXT
  REFERENCES page_object(id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE page_object ADD COLUMN to_object_id TEXT
  REFERENCES page_object(id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE page_object ADD COLUMN potential_id TEXT
  REFERENCES potential(id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX page_object_by_from ON page_object(from_object_id) WHERE from_object_id IS NOT NULL;
CREATE INDEX page_object_by_to ON page_object(to_object_id) WHERE to_object_id IS NOT NULL;
CREATE INDEX page_object_by_potential ON page_object(potential_id) WHERE potential_id IS NOT NULL;

-- mitgelieferte Layer wires / wireLabels / connectors (feste IDs, Werte eingefroren)
-- project_settings: json_set(data, '$.wires', json('{…DefaultWireSettings als eingefrorenes Literal…}'))
```
- Leitungen, Knoten und Verbinder liegen in `page_object` (kind + JSON `data`). Die Ziel-IDs der Anker stehen **zusätzlich** als Spalten (`from_object_id`, `to_object_id`, bei `free` NULL), die Potenzialdefinition des Verbinders als `potential_id`; in `data` stehen sie nicht (wie `symbol_id`/`device_id`, ADR 0015). Die Fremdschlüssel schützen die Datei gegen Programmfehler (Anker auf gelöschtes Objekt). `connectionId` und `type` des Ankers stehen in `data`.
- Prüfung wie ADR 0010/0015 (eine Transaktion mit `defer_foreign_keys`, `before` kanonisch, `loadDocument` validiert über core).
- v1–v3-Dateien öffnen verlustfrei (neue Spalten NULL, neue Layer und Einstellungen ergänzt, Backup vor erstem Speichern). Fixture `schema-v4.ecad` (Leitungen mit allen Ankerarten, Knoten aller Arten, Verbinder, Potenziale, Leitungsattribute, zwei Seiten) deterministisch erzeugen und einfrieren.
- „Neu“ legt die neuen Layer und `DefaultWireSettings` an, aber **keine** Potenziale (die UI bietet `PotentialPresets` beim ersten Verbinder an).

## Folgen
- Netzliste und Regelprüfung arbeiten auf Topologie, nicht auf Geometrie; Rundung und Verschieben ändern die Netzliste nicht.
- Commands, die Objekte verschieben, löschen, kopieren oder Projektsymbole ändern, müssen Leitungen mitführen (Pflichtenliste in `wiringEditing.ts`, ADR 0024). Das ist der größte Aufwand von M3 in core.
- Eine Leitung, die optisch über einen Anschluss läuft, ist nicht verbunden; die Regelprüfung meldet solche Stellen (`wire.crossesAnchor`).
- DXF-Import (M9) muss Verbindungen beim Import einmalig geometrisch erkennen und als Anker anlegen. *(Geändert durch ADR 0052: Der DXF-Import liefert nur Grafik.)*
- M5 kann Kabeladern an Leitungen hängen und Verbindungsrichtungen an Knoten ergänzen (additiv).
