# ADR 0026 – Querverweise: Berechnung und Darstellung (Migration 5)

Status: angenommen (M4-Planung, 2026-12-20) – Format `/5.3` und Migration 5 (Layer + Einstellungen) werden dem Anwender zur Bestätigung vorgelegt.

## Kontext
CLAUDE.md: Querverweise werden aus dem Modell berechnet, nie von Hand gepflegt. Seit M2 hat ein Betriebsmittel 0..n Darstellungen (`SymbolInstanceObject`, Rolle `main`/`secondary`, ADR 0015), Kontaktart je Symbol (`resolveContactKind`, Feld `contactKind`), Potenzialdurchgänge je Symbol (`resolvePotentialPaths`, ADR 0019). M3 hat Unterbrechungsstellen (projektweit über gleiche Bezeichnung) und Potenzialverbinder (über die Potenzialdefinition) und die Anzeige ihrer Querverweise ausdrücklich auf M4 verschoben. Die Abnahme verlangt Live-Aktualisierung über Seiten hinweg, auch beim Löschen und Verschieben. Pfade: ADR 0025.

## Entscheidung
**Berechnung (core `src/crossReference/`, rein)**
- `computeCrossReferences(state)` liefert ein `CrossReferenceModel` (Contract `crossReference.ts`): Pfadeinteilung je Seite, je Betriebsmittel Haupt- und Nebendarstellungen mit Ort (`ReferenceLocation`: Seite, Pfad, Seitenindex, Bezugspunkt) und Polen, Unterbrechungsstellen je Bezeichnung, Potenzialverbinder je Potenzialdefinition, und je Objekt die anzuzeigenden Ziele (`ObjectCrossReferences`) als fertige Texte relativ zur eigenen Seite.
- **Pole** (rules/ `resolveContactPoles`): NO/NC je Potenzialdurchgang ein Pol, Wechsler ein Pol mit drei Anschlüssen; `circuit` `main` (Hauptstromkontakte, z. B. `powerContactNO`, Hauptbahnen von Motorschutzschalter/Überlastrelais) oder `auxiliary`. So erscheinen mehrpolige Hauptkontakte und Hilfskontakte getrennt im Kontaktspiegel (mehrteilige Betriebsmittel).
- **Wer verweist auf wen**: Hauptdarstellung → alle Nebendarstellungen (als Kontaktspiegel oder Liste, ADR 0027); Nebendarstellung → Hauptdarstellung; Betriebsmittel ohne Hauptdarstellung → keine Querverweise, Regel `device.secondaryWithoutMain` (info). Unterbrechungsstelle → alle anderen gleicher Bezeichnung. Potenzialverbinder → vorheriger und nächster derselben Potenzialdefinition in Seitenbaum-Reihenfolge (alle wären bei PE/N auf jeder Seite unlesbar).
- **Sortierung** deterministisch: Seitenbaum-Reihenfolge, Pfadindex, y, x, Objekt-ID. Mehr als `maxTargetsPerText` Ziele → „…“ (Zahl im Modell als `overflow`).
- **Inkrementell**: `createCrossReferenceEngine` hält Indizes (Betriebsmittel → Darstellungen, Bezeichnung → Unterbrechungsstellen, Potenzial → Verbinder, Objekt → Ort) und berechnet nur betroffene Gruppen neu; Änderungen an Seiten, Strukturknoten, Vorlagen, Projektsymbolen oder Einstellungen → alles neu. `update` liefert die Objekte, deren Anzeige sich geändert hat – auch auf anderen Seiten. Property-Test: Engine = vollständige Berechnung nach jedem ChangeSet.
- Die Engine lebt im Renderer neben der `ConnectivityEngine` (DocumentAdapter); kein IPC, nichts gespeichert, kein Worker (Budget `CrossReferencePerformanceBudget`: vollständig ≤ 60 ms, inkrementell ≤ 2 ms).

**Darstellung**
- Format der Ziele: `FormatPathReference` (ADR 0025), z. B. `/5.3`, `=A2/5.3`, `/5`. Mehrere Ziele untereinander.
- **Ort am Symbol**: Hat das Symbol einen Textplatzhalter mit Quelle `crossReference`, bestimmt er Lage, Höhe und Ausrichtung; sonst Standardlage rechts neben der Symbolgrafik in Höhe des Einfügepunkts (waagerecht gedrehte Symbole: darunter). Die Bibliothek bekommt diesen Platzhalter (Schlüssel `crossReference`) an Kontakten, Spulen und anderen Symbolen mit Nebendarstellungen. Ältere Projektkopien ohne Platzhalter nutzen die Standardlage – keine Migration der Projektsymbole.
- **Verschieben/Ausblenden je Instanz** ohne Formatänderung über reservierte Schlüssel in `textPlacements` (`crossReference`, `contactMirror`), die alle Commands erhalten.
- **Eine Stelle für Geometrie**: core `layoutCrossReferences` liefert Texte, Kontaktspiegel-Linien, Klickbereiche und Hüllkörper. render zeichnet daraus ein eigenes `DisplayItem` je Quellobjekt auf dem neuen Layer `crossReferences`; der Hüllkörper des Symbols in PageQueries bleibt davon unberührt, damit eine Änderung auf Seite 5 nicht den R-Baum von Seite 3 ändert.
- **Live**: Nach jedem Commit gibt die Engine die geänderten Objekte zurück; der Editor baut deren Querverweis-Items neu (aktuelle Seite) bzw. beim nächsten Seitenwechsel ohnehin alles.
- **Navigation**: Doppelklick auf einen Klickbereich (`hitTestCrossReference`) springt zum Ziel (`revealObject`: Seite öffnen, zentrieren, auswählen, kurz markieren); Menü/Kontextmenü „Querverweis folgen“ mit Zielliste; Verlauf „Zurück/Vor“ (Alt+←/→) für alle Sprünge.

**Persistenz (Migration 5 `cross_references`)**, additiv:
```sql
INSERT INTO layer (...) VALUES ('00000000-0000-4000-8000-000000000111', '', 'crossReferences', …);  -- eingefrorenes Literal
UPDATE project_settings SET data = json_set(data, '$.crossReferences', json('{…DefaultCrossReferenceSettings als eingefrorenes Literal…}')) WHERE id = 1;
```
- Querverweise selbst werden NICHT gespeichert. Gespeichert werden nur der Layer (Sichtbarkeit/Druck schaltbar) und `ProjectSettings.crossReferences`.
- v1–v4 öffnen verlustfrei in einem Lauf (Backup nach ADR 0003).
- Ladetolerant: Fehlende einzelne Felder in `crossReferences` (z. B. aus einer späteren Erweiterung entfernt oder von Hand bearbeitet) ergänzt das Laden mit `DefaultCrossReferenceSettings`; unbekannte Werte von Aufzählungen fallen auf den Standard zurück (Warnung im Log), statt die Datei abzulehnen. Andere Einstellungsgruppen bleiben streng (ADR 0010).

## Folgen
- Querverweise sind immer konsistent; es gibt keinen „Querverweise aktualisieren“-Befehl.
- Druck/PDF (M9) und Berichte (M6) nutzen dasselbe Modell.
- Die Zahl verfügbarer Kontakte eines Geräts (Kontaktbelegung „frei/belegt“) kennt das Modell erst mit Artikeldaten (M6); M4 zeigt nur gezeichnete Kontakte.
- Neue Objektarten mit Querverweisen (Klemmen, Kabel in M5, SPS-Kanäle in M7) erweitern `CrossReferenceSourceKinds` additiv.

Hinweis (M11): Darstellungen auf nicht elektrischen Seiten stehen getrennt in `others` und erscheinen weder am elektrischen Symbol noch im Kontaktspiegel (ADR 0066).
