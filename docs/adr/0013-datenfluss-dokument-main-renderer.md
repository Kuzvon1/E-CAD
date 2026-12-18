# ADR 0013 – Datenfluss des Dokumentmodells zwischen Renderer und Main

Status: angenommen (M1, 2026-12-18)

## Kontext
In M0 lebt die Persistenz (`@ecad/db`, `node:sqlite`) im Main-Prozess; der Renderer ist sandboxed und spricht nur über die validierte IPC (`window.ecad`). Ab M1 wird interaktiv gezeichnet: Fang, Hover, Auswahl, Ziehen brauchen synchronen Modellzugriff mit 60 Hz; Undo/Redo soll sofort wirken.

Optionen:
1. **Modell in Main**, Renderer schickt Commands per IPC und bekommt Änderungen zurück – jede Interaktion kostet einen IPC-Rundlauf, Vorschau/Fang wären träge; Main-Thread blockiert bei großen Operationen auch Menüs/Dialoge.
2. **Modell im Renderer**, Main persistiert nur – interaktiv schnell, core läuft unverändert im Browser; Risiko: Renderer und Arbeitskopie laufen auseinander.
3. Modell in einem Worker/Utility-Prozess – zusätzliche Komplexität ohne Nutzen in M1.

## Entscheidung
Option 2 mit strengem Abgleich (Contracts `documentIpc.ts`, `documentPersistence.ts`):
- Der Renderer hält `DocumentState`, `DocumentEditor` (Undo/Redo) und `PageQueries` (Index). Main hält die `ProjectDocumentSession` (Arbeitskopie).
- **Laden**: Main sendet nach Neu/Öffnen/Schließen `document:reset {sessionId, revision} | null`. Der Renderer holt `document:get-snapshot` und baut den Zustand auf; Undo-Stapel leer.
- **Schreiben**: Jedes `onCommitted`-ChangeSet geht sofort per `document:apply-changes {sessionId, baseRevision, changeSet}` an Main – streng nacheinander (Warteschlange im Renderer, nächste Nachricht erst nach Antwort). Main validiert den Payload (core `validateChangeSet`, Limits), db prüft Revision und `before`-Zustände und schreibt in einer Transaktion. Antwort = neue Revision.
- **Fehler/Abweichung** (`REVISION_CONFLICT`, `INVALID_DOCUMENT_CHANGE`): Renderer zeigt den Fehler, lädt den Schnappschuss neu (Resync), Undo-Stapel leer. Die Arbeitskopie ist immer die Wahrheit.
- **Speichern/Schließen/Beenden**: Main sendet `document:flush-requested {requestId}`; der Renderer rollt offene Werkzeug-Transaktionen zurück, wartet seine Warteschlange ab und antwortet `document:flush-completed {requestId, revision}`. Main wartet höchstens 2 s, dann speichert er trotzdem (Warnung im Log). Danach M0-Ablauf (Dirty-Rückfrage, atomares Speichern) unverändert.
- **Menü**: Das native Menü (Main) löst Bearbeiten-/Ansicht-Befehle per Event `editor:menu-command` im Renderer aus (Undo lebt dort); der Renderer meldet per `editor:menu-state` (Send-Kanal, gedrosselt), welche Einträge aktiv sind und wie „Rückgängig: …“ beschriftet wird.
- **Sicherheit**: Der Renderer bleibt nicht vertrauenswürdig. Er kann nur über validierte ChangeSets ändern, nie SQL oder Pfade schicken. Vorlagen-Import/-Export und „Neu aus Vorlage“ wählen Dateien ausschließlich per Main-Dialog.
- **Größe**: Schnappschuss mit 10 000 Objekten ≈ 2–3 MB structured clone, < 100 ms. Für 500+ Seiten (M12) wird seitenweises Nachladen nötig (dann neues ADR; Contract trennt Schnappschuss bereits nach Entitätsarten).
- M0-Kanäle (`project:*`, `settings:*`) bleiben unverändert; die neue Kanalgruppe hat eine eigene, vollständig zu registrierende Validator-Map (`DocumentIpcRequestValidators`). `window.ecad` wird zu `EcadRendererApi` (= `EcadApi` + `document`).

## Folgen
- Zeichnen und Undo fühlen sich lokal an; Persistenz ist asynchron, aber geordnet und bestätigt.
- Ein Absturz des Renderers verliert höchstens die nicht bestätigte letzte Änderung; die Arbeitskopie enthält alles Bestätigte (Grundlage für Wiederherstellung, M12).
- Zwei Fenster auf dasselbe Projekt sind nicht vorgesehen (ein Fenster, eine Sitzung) – Mehrbenutzer erst M10.
