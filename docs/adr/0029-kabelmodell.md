# ADR 0029 – Kabelmodell: Kabel, Adern, Kabeltypen, Zuordnung, Kabeldefinitionslinie

Status: angenommen (M5-Planung, 2026-12-20; Grundsatz vom Anwender zu bestätigen)

## Kontext
M5 verlangt Kabelverwaltung (Adern, Farben, Schirm), Kabeldefinition und -zuordnung sowie den Kabelplan. Leitungen tragen seit M3 Farbe (IEC-60757-Kürzel) und Querschnitt (ADR 0021). Verbindungen werden nie aus zufälliger Geometrie abgeleitet (ADR 0018). ARCHITECTURE.md sah vor: „Adern hängen an Leitungen“.

## Entscheidung
**Kabel = Betriebsmittel mit Zusatzdaten.** Ein Kabel ist ein `Device` (`-W1`, Kennbuchstabe aus rules/ `CableLetterCodes`) mit `Cable` (1:1): Typverweis (Herkunft), Länge in mm. Ein Device ist nie zugleich Leiste und Kabel.

**Adern als Entitäten.** `CableCore`: Reihenfolge, Bezeichnung (Nummer `1`, Farbe `BN`, frei `SH`; eindeutig je Kabel), Farbe (gleiche Kürzel wie Leitungen, zweifarbig `GNYE`), Querschnitt (1/1000 mm²), Rolle `conductor`/`protectiveEarth`/`shield`. Der Schirm ist eine Ader mit Rolle `shield` (wird wie eine Ader zugeordnet, z. B. auf die PE-Schiene); „geschirmt“ ist damit abgeleitet. Adern sind nach dem Anlegen eigenständig; `applyCableType` übernimmt einen Typ ausdrücklich (Zuordnungen bleiben je Position).

**Kabeltypen als Projektdaten.** `CableType`: Name (eindeutig), Aufbau (Liste der Adern), Außendurchmesser, Bemessungsspannung als Text. Herstellerneutral, eigene Bezeichnungen (z. B. „Steuerleitung 7G1,5“); Vorlagen aus rules/ (`CableTypePresets`, standards-expert); Artikel in M6.

**Zuordnung an der Leitung.** `WireObject.cableCoreId` (optional, Spalte `cable_core_id` mit Fremdschlüssel). Mehrere Leitungen derselben Verbindung (über Knoten) dürfen dieselbe Ader tragen. Welche Verbindung über welche Ader läuft und wohin sie führt, berechnet ADR 0030; Doppelbelegung und Widersprüche meldet die Regelprüfung (`cable.coreUsedTwice`, `cable.coreConflict`, `cable.crossSectionMismatch`, `cable.colorMismatch`). Farbe/Querschnitt der Leitung bleiben eigenständig; ohne eigene Werte gelten in Berichten die Werte der Ader. Die Netzliste (ADR 0020) bleibt unverändert (Adern ändern keine Netze).

**Kabeldefinitionslinie als Darstellung.** Neues Seitenobjekt `cableDefinition` (gerade Linie start–end, Device, Beschriftung: Kennzeichen, Typ, Kurzaufbau `4G1,5`) auf dem neuen mitgelieferten Layer `cables`. Gestaltung fest in core (`layoutCableDefinition`), damit Bildschirm, SVG und PDF gleich sind. Beim Zeichnen ermittelt der Befehl einmalig die gekreuzten Leitungen und ordnet ihnen Adern zu (Strategie `byOrder`: freie Leiter in Reihenfolge, PE-Netze bevorzugt auf die Schutzleiterader; `byColor`: gleiche Farbe zuerst). Gespeichert wird nur die Zuordnung an den Leitungen; die Linie selbst verbindet nichts, späteres Verschieben ändert keine Zuordnung. Ein Kabel darf beliebig viele Definitionslinien haben (z. B. auf mehreren Seiten).

## Folgen
- Neue Entitäten `cableType`, `cable`, `cableCore`, Seitenobjektart `cableDefinition`, Layer `cables` (Migration 6).
- Löschen einer Ader/eines Kabels löst die Zuordnungen der Leitungen im selben ChangeSet; Löschen des Kabel-Devices löscht Kabel, Adern und Definitionslinien.
- Kabelplan und Kabelseiten (A/B) sind abgeleitet (ADR 0030, 0032).
- Grafische Schirmdarstellung (Ellipse über den Adern) und Adernquerverweise sind spätere, additive Darstellungsfragen.
