# ADR 0012 – Rahmen-/Schriftfeld-Vorlagen (eigenes JSON-Format) und Projektvorlagen

Status: angenommen (M1, 2026-12-18)

## Kontext
M1: „Zeichnungsrahmen/Schriftfeld (Vorlagen, Platzhalter-Felder)“, „Projektvorlagen, Projekteigenschaften“ (P1). Herstellerformate für Formulare/Rahmen sind ausgeschlossen (CLAUDE.md). Normen (z. B. ISO 7200 für Schriftfelddaten, ISO 5457 für Rahmen/Feldeinteilung) dienen nur als fachliche Orientierung; ihr Text wird nicht übernommen.

## Entscheidung
**Rahmen/Schriftfeld**
- Eigenes offenes JSON-Format `ecad-studio.title-block`, Version 1 (Contract `titleBlock.ts`): Rahmen über Ränder relativ zum Blatt + optionale Feldeinteilung (Zielweite je Feld, Beschriftungsstreifen), Schriftfeld mit fester Größe, rechts unten an der inneren Rahmenecke verankert, bestehend aus statischer Grafik (Linie, Rechteck, Text mit optionalem i18n-Schlüssel) und **Platzhalterfeldern** (`source` z. B. `page.designation`, `project.property.customer`, `page.field.drawnBy`).
- Eine Vorlage passt auf alle Formate A4–A0, beide Ausrichtungen.
- Vorlagen sind Projektdaten (Tabelle `title_block_template`, ADR 0010). Mitgelieferte Vorlage (`builtinKey = 'default'`, feste ID) ist schreibgeschützt; Anpassen = Kopieren. Seiten verweisen per `templateId`.
- Austausch als Datei `*.ecadframe.json` (`TitleBlockTemplateFile`), Import/Export über Main-Dialoge (`title-block:import/export`). Import prüft Format-ID, Version, Limits (Dateigröße ≤ 1 MB) und alle Werte mit den core-Validatoren; Fehler → `INVALID_TEMPLATE_FILE`.
- Feldauflösung in core (`resolveTitleBlockField(source, context)`), Darstellung im Szenenaufbau (render). Zu langer Text wird horizontal gestaucht (`scaleX`), nie abgeschnitten.
- Die Standardvorlage wird selbst entworfen (eigene Aufteilung, Felder: Projekt, Kunde, Seitentitel, Kennzeichnung, Blatt x/y, Datum/Bearbeiter, Projektnummer, Firma). Feldeinteilung: Spalten mit Ziffern, Zeilen mit Großbuchstaben (Regel in `packages/core/src/rules`, standards-expert).
- Ein grafischer Vorlagen-Editor ist **nicht** Teil von M1 (Vorlagen entstehen per JSON-Datei; Editor später mit dem Symbol-Editor M2 oder Berichtsvorlagen M6).

**Projektvorlagen**
- Eine Projektvorlage ist eine **normale `.ecad`-Datei** (kein eigenes Format). „Neu aus Vorlage“ (`ProjectDocumentStore.createFromTemplate`) übernimmt Struktur, Seiten, Layer, Vorlagen, Einstellungen und Eigenschaften, vergibt eine neue Projekt-ID und Zeitstempel; die Datei selbst bleibt unverändert.
- **Projekteigenschaften** sind Schlüssel/Wert-Paare (`project_property`), bekannte Schlüssel als Konstante (`KnownProjectPropertyKeys`, UI mit Übersetzung), weitere frei. Sie laufen durch ChangeSets (undo-fähig). Name/Beschreibung bleiben in `ProjectInfo` (M0).

## Folgen
- Format ist dokumentiert durch den TypeScript-Contract; eine JSON-Schema-Datei für Dritte kann daraus später erzeugt werden (M9, JSON-Format).
- Spätere Erweiterungen (Revisionstabelle im Schriftfeld, M10) = Formatversion 2 mit Migration in core.

Hinweis (M10): Die Änderungsliste kommt ohne Formatversion 2 aus, über neue Feldquellen (ADR 0060).
