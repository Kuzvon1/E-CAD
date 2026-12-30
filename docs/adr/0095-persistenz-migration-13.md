# ADR 0095 – Persistenz M15: Migration 13

Status: angenommen (M15-Planung, 2026-12-30; Dateistand 13 vom Anwender mit den Empfehlungen freigegeben)

## Kontext
Bilder brauchen eine Tabelle für Daten und einen neuen Wert in `page_object.kind` und in Vorlagen. 0.14.0 nennte solche Dateien ungültig statt neuer.

## Entscheidung
**Projekt, Migration 13 `images`**, additiv:
```sql
CREATE TABLE image_blob (
  hash TEXT PRIMARY KEY, format TEXT NOT NULL CHECK (format IN ('png','jpeg')),
  pixel_width INTEGER NOT NULL, pixel_height INTEGER NOT NULL, data BLOB NOT NULL
) STRICT;
CREATE TABLE revision_state_image (
  state_checksum TEXT NOT NULL REFERENCES revision_state(checksum) ON DELETE CASCADE,
  image_hash TEXT NOT NULL, PRIMARY KEY (state_checksum, image_hash)
) STRICT;
```
- Keine vorhandene Zeile ändert sich, keine neue Einstellung. Sicherungskopie wie immer.
- `revision_state_image` hat keinen Fremdschlüssel auf Bilder: Ein fehlendes Bild darf das Ablegen nicht verhindern.
- `ProjectJsonDocumentVersion` 13, eingefrorener Umsetzschritt 12 → 13 ohne Inhalt. Abgelegte Stände behalten Bytes und Prüfsumme.
- **JSON-Ordner:** neuer Unterordner `images/`. Name = Prüfsumme des Inhalts, der Leser rechnet nach. Aufgeräumt werden nur Dateien, deren Name dieser Form folgt und zum Inhalt passt. In Ordnern vor Stand 13 ist `images/` eine unbekannte Datei.

**Makros und Vorlagendateien** nennen den **kleinsten Stand, der den Inhalt trägt**: Makro 3 nur mit Bildern, sonst 2; Vorlage 2 nur mit Bildern, sonst 1. So bleibt alles ohne Bild mit 0.14.0 austauschbar. Gelesen werden Makro 1 bis 3 und Vorlage 1 bis 2. `TitleBlockDefinition.formatVersion` im Projekt bleibt 1, dort sperrt der Dateistand.

**Artikelstamm** bleibt Stand 2. Symbolbibliotheken bleiben Format 1.

## Folgen
- 0.14.0 öffnet Projekte und JSON-Ordner aus M15 nicht mehr, auch ohne Bilder.
- Vor der ersten Änderung werden JSON-Ordner, abgelegter Stand und Makro des Stands 12 eingefroren; `schema-v12.ecad` liegt vor.
- Weitere Felder nimmt Migration 13 nicht auf. Reiter, Bibliotheken und Makros brauchen keine.
