# ADR 0015 – Betriebsmittel, Darstellungen und Persistenz (Migration 3)

Status: angenommen (M2, 2026-12-19) – der Grundsatz „Symbolinstanz ist ein Seitenobjekt, Betriebsmittel eine eigene Tabelle“ wird dem Anwender zur Bestätigung vorgelegt (Dateiformat).

## Kontext
CLAUDE.md: „Ein Betriebsmittel (Device) hat mehrere Darstellungen (Symbole) auf verschiedenen Seiten. Querverweise, Stücklisten und Klemmenpläne werden aus dem Modell berechnet.“ M2 verlangt Device mit BMK, mehrere Symbole je Device, Zuordnung Hauptsymbol/Kontakte, Eigenschaften und Funktionsdefinitionen. M3 (Netzliste), M4 (Querverweise), M5 (Klemmen) und M6 (Artikel) bauen darauf auf. ADR 0010 legt fest: Fachobjekte mit Abfragebedarf bekommen eigene Tabellen mit Spalten; Seitenobjekte liegen als JSON in `page_object`. ADR 0009: neue Entitäten = `EntityTypeMap` + Validatoren + db-Mapping, Undo/Persistenz kommen dann ohne Zusatzcode.

Optionen für die Darstellung:
1. Symbolinstanz als eigene Entität/Tabelle neben `page_object`.
2. **Symbolinstanz als Seitenobjekt (`kind: 'symbol'`)**, Betriebsmittel als eigene Entität.
3. Betriebsmittel nur implizit über gleiches Kennzeichen auf Instanzen.

## Entscheidung
Option 2 (Contracts `device.ts`, `deviceModel.ts`, `symbol.ts`).
- **Device** (Entität `device`): Funktion (=) und Ort (+) als Strukturknoten-IDs, Produktcode (`K1`, '' = noch nicht gekennzeichnet), Funktionstext, freie Eigenschaften. Eindeutig ist (Funktion, Ort, Produktcode) außer bei leerem Produktcode; core prüft das in `validateChangeSet` (SQLite-UNIQUE greift wegen NULL nicht, wie bei Seiten).
- **SymbolInstanceObject** (Seitenobjekt `symbol`): `symbolId` → `ProjectSymbol`, `deviceId` → Device oder `null` (nur bei Funktionen ohne Betriebsmittel, z. B. Erde), `role` `main`/`secondary`, Lage (`position`, `rotation`, `mirrored`), abweichende Anschlussbezeichnungen, Lage/Sichtbarkeit der Gerätetexte. Damit gelten Auswahl, Layer, Zeichenreihenfolge, Verschieben, Löschen, Undo, Spatial Index und Display-Liste unverändert aus M1.
- **Invarianten** (core, beim Schreiben UND Laden): Verweise gültig; höchstens ein `main` je Device; Instanz ohne Device nur, wenn die Funktion des Symbols `requiresDevice = false` hat; Projektsymbol nur löschbar, wenn unbenutzt; eindeutige (libraryId, key) der Projektsymbole.
- **Lebenszyklus**: Löschen von Instanzen löscht das Device nicht (es erscheint im Navigator als „nicht platziert“); „Betriebsmittel löschen“ entfernt Device und alle Darstellungen. Ein neues Device entsteht beim Platzieren (Auto-BMK, ADR 0016) oder im Navigator.
- **Funktionsdefinition**: Jedes Symbol trägt einen stabilen `functionKind`; Kategorie, Kennbuchstaben, Hauptfunktion und Kontaktart stehen in einer Tabelle in `rules/` (standards-expert, eigene Zuordnung, keine Normtexte). M4 berechnet Querverweise aus Device + Rollen + Kontaktart.
- **Mitgelieferte Layer** ab M2: `symbols`, `deviceTexts`, `connectionNames` mit festen IDs (`DeviceModelBuiltinLayerIds`). Gerätetexte und Anschlussbezeichnungen werden auf ihren Layern gezeichnet und sind so global ein-/ausblendbar; Auswahl/Sperre richtet sich nach dem Layer der Instanz.
- **Contract-Integration**: Die neuen Typen werden in T1a in einem Schritt in `PageObject`, `EntityTypeMap`, `DocumentState`, `DocumentSnapshot`, `ProjectSettings`, `BuiltinLayerKeys`, `SnapKinds` eingebaut (Liste in `deviceModel.ts`), zusammen mit Logik und Migration 3, damit der Build nie mit halbem Modell rot ist.

**Migration 3 `devices_and_symbols`** (geplant, Umsetzung T1a, `packages/db/src/migrations/0003_devices_and_symbols.ts`), alle neuen Tabellen `STRICT`:
```sql
CREATE TABLE project_symbol (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL,
  symbol_key TEXT NOT NULL,
  library_version TEXT NOT NULL DEFAULT '',
  connection_grid INTEGER NOT NULL,
  definition TEXT NOT NULL CHECK (json_valid(definition))   -- SymbolDefinition
) STRICT;
CREATE UNIQUE INDEX project_symbol_by_source ON project_symbol(library_id, symbol_key);

CREATE TABLE device (
  id TEXT PRIMARY KEY,
  function_node_id TEXT REFERENCES structure_node(id) DEFERRABLE INITIALLY DEFERRED,
  location_node_id TEXT REFERENCES structure_node(id) DEFERRABLE INITIALLY DEFERRED,
  product_code TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  properties TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(properties))
) STRICT;
CREATE INDEX device_by_designation ON device(function_node_id, location_node_id, product_code);

ALTER TABLE page_object ADD COLUMN symbol_id TEXT
  REFERENCES project_symbol(id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE page_object ADD COLUMN device_id TEXT
  REFERENCES device(id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX page_object_by_device ON page_object(device_id) WHERE device_id IS NOT NULL;
CREATE INDEX page_object_by_symbol ON page_object(symbol_id) WHERE symbol_id IS NOT NULL;

-- mitgelieferte Layer (feste IDs, eingefrorene Werte in der Migration)
INSERT INTO layer (...) VALUES ('…0105', '', 'symbols', …), ('…0106', '', 'deviceTexts', …), ('…0107', '', 'connectionNames', …);
-- Kennzeichen-Einstellungen mit Standardwerten
UPDATE project_settings SET data = json_set(data, '$.designation', json('{…DefaultDesignationSettings als eingefrorenes Literal…}')) WHERE id = 1;
```
- `symbol_id`/`device_id` stehen als Spalten (Fremdschlüssel schützen die Datei, Abfragen „alle Darstellungen eines Device“ ohne JSON-Auswertung); in `data` stehen sie NICHT (wie `page_id`/`layer_id`). Für Nicht-Symbol-Objekte `NULL`.
- `sort_order` der neuen Layer: hinter den vorhandenen mitgelieferten Layern (Werte fest in der Migration). Farben/Breiten der neuen Layer als eingefrorenes Literal (Vorschlag: `symbols` schwarz 0,25 mm, `deviceTexts` schwarz, `connectionNames` dunkelgrau).
- Prüfung wie ADR 0010: `applyChanges` in einer Transaktion mit `defer_foreign_keys`, `before`-Vergleich kanonisch, `loadDocument` validiert alles über core (Verstoß → `FILE_CORRUPT`).
- v2-Dateien öffnen verlustfrei: alle vorhandenen Objekte bleiben (neue Spalten NULL), neue Layer und Einstellungen werden ergänzt, Backup `*.v2-backup.ecad` vor dem ersten Speichern (Mechanik aus ADR 0003).
- Fixture `schema-v3.ecad` (Struktur, Seiten, Grafik, Projektsymbole, Devices mit mehreren Darstellungen über zwei Seiten, eigenes Projektsymbol) deterministisch erzeugen und einfrieren.
- „Neu“ legt die neuen Layer und Einstellungen aus der aktuellen core-Version an.

## Folgen
- M3–M6 können Devices per Spalte abfragen (Netzliste, Querverweise, Stückliste) und erweitern die Tabelle additiv (z. B. `article_id` in M6 per Migration).
- Ein Device ohne Darstellung ist ein gültiger Zustand (wichtig für Stückliste/Planung ohne Schaltplan, M6).
- Die Integration der Contracts ist ein großer, aber mechanischer Schritt in T1a; render/desktop brauchen dabei nur Platzhalter-Fälle für `kind: 'symbol'`, bis T3/T6 sie ausfüllen.
- Seitenobjekte `symbol` bleiben JSON in `page_object.data`; Felder nie umbenennen (ADR 0010).
