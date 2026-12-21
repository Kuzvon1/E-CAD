# ADR 0020 – Netzliste: Format und Golden-Tests

Status: angenommen (M3, 2026-12-20)

## Kontext
Abnahme M3: „Netzliste eines Beispielprojekts (Motorstarter mit Schütz, Überlast, Steuerstromkreis) stimmt gegen erwartetes JSON.“ Die Testschaltungen aus M2 (`packages/core/test/fixtures/circuits/*.devices.json`: Direktstart, Wendeschütz, Stern-Dreieck) enthalten Betriebsmittel, Symbolschlüssel und erwartete Netze als Knotengruppen mit fixture-internen Netznamen, aber keine Seitenlage und keine Leitungen. Fremde Netzlistenformate (EDA-, ECAD-Herstellerformate) werden nicht nachgebaut (CLAUDE.md).

## Entscheidung
**Eigenes Format `ecad-studio.netlist` v1** (`*.ecadnet.json`, Contract `connectivity.ts`):
- Inhalt: `nets[]` mit `name`, `nameSource`, `potentials`, `propagatedPotentials`, `nodes`, `links` (namensgebende Verbinder), `wires` (Attribute je Leitung, ohne Koordinaten), dazu `unconnected` (offene Anschlüsse).
- **Keine IDs, keine Zeitstempel, keine App-Version, keine Koordinaten** (außer der Lage von Anschlüssen ohne Betriebsmittel). Knoten = vollständiges Kennzeichen + aufgelöste Anschlussbezeichnung + Symbolschlüssel + Seitenkennzeichnung; Mehrdeutigkeit über `occurrence`.
- **Kanonische Serialisierung** in core (`serializeNetlist`): Schlüssel alphabetisch, 2 Leerzeichen, `\n`, Schlusszeilenumbruch, feste Sortierung aller Listen (natürliche Sortierung). Gleicher Zustand → bytegleich. Main serialisiert beim Export selbst neu (der Text des Renderers wird nicht geschrieben).
- Die Netzliste ist ein Austausch- und Prüfformat, keine Projektdatei; Erweiterungen nur additiv bzw. mit neuer `formatVersion`.

**Golden-Tests (Abnahme)**
1. Der standards-expert ergänzt je Testschaltung eine Schaltplanbeschreibung `<name>.schematic.json` (Seiten, Lage/Drehung je Symbol-`ref`, Leitungen als `from`/`to` mit Knickpunkten, Knoten, Potenzialverbinder, Unterbrechungsstellen, Leitungsattribute) und schreibt die erwartete Netzliste `<name>.netlist.json` **von Hand** aus der Fachlogik der Schaltung (Netze aus `*.devices.json`, Namen nach den Regeln aus ADR 0019) – nicht durch Ausführen der Implementierung. Damit prüft der Golden-Test die Implementierung gegen eine unabhängige Erwartung.
2. Die Motorstarter-Schaltung wird auf **zwei Seiten** verteilt (Hauptstromkreis, Steuerstromkreis), verbunden über Unterbrechungsstelle und Potenzialverbinder; die Einspeisung L1/L2/L3/N/PE erfolgt über Potenzialverbinder. Damit deckt die Abnahme Potenzialverfolgung über Seiten, Knoten (T-Abzweig) und Potenzialweitergabe ab.
3. core-Test (T3): `buildCircuitDocument(devices, schematic)` (core test-support, legt Leitungen direkt per ChangeSet an) → `computeConnectivity` → `buildNetlist` → `serializeNetlist` **bytegleich** zu `<name>.netlist.json`. Zusätzlich namensunabhängig: Knotengruppen (Anschlüsse) = `nets` aus `*.devices.json` (Abbildung `ref:Anschluss` → `Kennzeichen:Anschluss`).
4. Persistenzkette (T1a/T3): Dokument → `applyChanges` → `saveAs` → `open` → `loadDocument` → Netzliste bytegleich.
5. E2E (T8): Motorstarter-Projekt (`.ecad`, im E2E-Setup aus derselben Beschreibung erzeugt) öffnen → „Netzliste exportieren“ → Datei bytegleich zur Golden-Datei. Zweites Szenario: Teil der Schaltung per UI zeichnen und Netze prüfen.
- Golden-Dateien werden nie automatisch neu erzeugt. Weicht die Implementierung ab, wird entweder die Implementierung korrigiert oder die Erwartung mit fachlicher Begründung im Review geändert.

## Folgen
- Die Netzliste ist unabhängig von Leitungsführung und Koordinaten; Golden-Tests brechen nur bei fachlichen Änderungen.
- Änderungen an Kennzeichen-/Seitenformatierung (rules/) ändern Golden-Dateien und müssen im Review begründet werden.
- M5 (Verbindungsliste) kann dieselben Knotenschlüssel verwenden.

## Nachtrag M5-Review (B1/B3): Leistenanschlüsse in Netz und Netzliste
1. *Gemeinsamer Knoten.* Alle Darstellungen einer Klemmenebene bzw. eines Pins bilden in der Netzliste einen gemeinsamen Knoten je (Eintrag, Ebene, Seite). `device` ist das Kennzeichen der Leiste, `connection` der Klemmen- bzw. Pinname. Stift und Buchse desselben Pins sind beide dem Pin zugeordnet, gelten damit als gesteckt und bilden **einen** Knoten; ob Stift oder Buchse gemeint ist, zeigt die Netzliste nicht. `symbol` und `page` stammen von der ersten Darstellung.
2. *Wahl der ersten Darstellung (ohne Koordinaten, ADR 0020).* Seitenbaum-Reihenfolge, dann Symbolschlüssel (Codepoint-Ordnung, damit bei Stift und Buchse immer `plug.*` vor `socket.*`), dann Anschlussbezeichnung; erst bei völligem Gleichstand Objekt-ID und Anschluss-ID. Verschieben auf einer Seite ändert die Netzliste nicht; Verschieben auf eine andere Seite kann `page` und `symbol` ändern.
3. *Unverdrahtete Leistennetze entfallen.* Ein Netz nur aus Leistenanschlüssen ohne Leitung oder Verbinder wird nicht ausgegeben; seine Anschlüsse bleiben offen (`unconnected`, ein Knoten je Klemme/Ebene). Ein Leistenanschluss ohne eigene Leitung, der über seine Klemme in einem verdrahteten Netz liegt (z. B. zweite Darstellung), gehört zu diesem Netz und gilt nicht als offen.
4. *Ebene-Schreibweise.* Ebene 1 ohne Suffix, Ebene > 1 mit `.<Ebene>`: `-X3:5` und `-X3:5.2` (Netzliste, Verbindungsliste, Klemmen- und Kabelplan). Offen (Review N3): bei Klemmen mit mehr als einer Ebene immer `.1` ausgeben – Entscheidung vor M6; ändert nur Golden-Dateien, nicht das Dateiformat.
5. *Sicherungsklemme und andere Klemmen ohne galvanische Verbindung.* Die Slot-Regel (Ober- und Unterseite einer Spalte = eine Klemmstelle) gilt für Klemmenplan und Zuordnung. In der Netzberechnung werden Anschlüsse derselben (Klemme, Ebene) nur vereinigt, wenn das Symbol sie galvanisch verbindet; sonst trennt die Seite (`up` = Oberseite, `down` = Unterseite). Das Potenzial läuft wie bei der losen Sicherungsklemme gerichtet über den Durchgang (`terminalFuse: pass`). In der Netzliste erscheint der Knoten je Seite in seinem eigenen Netz. Brücken verbinden nur Klemmen derselben Seite; eine Brücke zwischen Sicherungsklemme und normaler Klemme verbindet im Netz nicht (bewusst, sonst wäre die Sicherung kurzgeschlossen).
