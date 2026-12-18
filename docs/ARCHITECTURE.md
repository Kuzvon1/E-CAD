# Architektur

Stand: M1-Planung (Projekt, Seiten, Zeichenkern), fortgeschrieben vom architect-Agent am 2026-12-18. Plan: `docs/plans/M1.md`. Entscheidungen im Detail: `docs/adr/`.

## Schichten
```
apps/desktop (Electron main + React renderer)
   │  nutzt
   ▼
packages/render ◄── packages/io (ab M9 nur DOM-freie Display-Liste)
   │   packages/reports    │
   └──────────── packages/core ◄───────────┘
                        │
                  packages/db (SQLite)       packages/symbols (JSON/SVG)
```
Regel: Abhängigkeiten zeigen nur nach unten/zum Kern. `core` kennt weder UI noch Datenbank noch Dateisystem.

## Domänenmodell (Kern)
- `Project` → `Structure` (Anlage =, Ort +, Funktion) → `Page` → `PageObject` (Symbolinstanz, Leitung, Grafik, Text)
- Stand M1 (Contracts `document.ts`, `titleBlock.ts`): `StructureNode` (Aspekt `function` = / `location` +, Baum je Aspekt), `Page` (Art schematic/cover/overview, Funktion+Ort, Nummer je =/+-Kombination, Format A4–A0, Ausrichtung, Vorlage, Raster, Schriftfeldwerte), `Layer` (4 mitgelieferte mit festen IDs + eigene), `PageObject` (line, polyline, rectangle, circle, arc, text, dimension), `TitleBlockTemplate` (eigenes JSON-Format), `ProjectSettings`, `ProjectProperty`. Seitenbaum und Kennzeichnung (`=A1+S1/3`) werden abgeleitet.
- Koordinaten ganzzahlig in 1/100 mm, y nach unten, Winkel in 1/1000 Grad (ADR 0008).
- `Device` (Betriebsmittel, BMK, Artikelreferenz) 1:n `SymbolInstance` (Darstellung auf Seiten)
- `Terminal`/`Connector`/`Cable`/`Core` (Adern), `Net` (Potenzial, aus Leitungen + Verbindern berechnet)
- `Article` (Artikelstamm), `Plc`/`Module`/`Channel`
- `CrossReference` ist abgeleitet (nicht gespeichert), wird bei Änderungen inkrementell neu berechnet
- Alle Änderungen laufen über `Command`s, die Vorher/Nachher-`ChangeSet`s erzeugen; Undo = Inverse, Persistenz = dieselben ChangeSets (ADR 0009)

## Persistenz
- `.ecad` = SQLite-Datei (`node:sqlite`, ADR 0002), Tabellen pro Entität, `PRAGMA application_id = 0x45434144`, Schemaversion in `PRAGMA user_version`, Protokoll in `schema_migrations`, Migrationen als TS-Module (ADR 0006)
- App arbeitet auf einer Arbeitskopie, Speichern schreibt atomar zurück (Temp im Zielordner + Rename), Backup vor dem ersten Überschreiben einer migrierten Datei (ADR 0003)
- Export als deterministische JSON-Ordnerstruktur (eine Datei pro Seite) für Git-Diffs

## Rendering (ADR 0007)
- `DocumentState` → `buildPageDisplayList` (render/scene, rein, DOM-frei) → `PageDisplayList` (Zeichenbefehle je Objekt, ganzzahlig gerundet) → Backends: Canvas 2D (Bildschirm), SVG (Golden/Diagnose), PDF (M9, io).
- Bildschirm: Culling über R-Baum (ADR 0011), Batching gleicher Stile, getrennte Canvas-Ebenen Szene/Overlay, LOD nur im Bildschirm-Backend, Frames nur bei Änderung.
- Golden-Tests vergleichen die Display-Liste als JSON (bytegleich) auch über Speichern/Laden; E2E vergleicht Canvas-Pixel vor/nach Neuladen.
- WebGL ist ein mögliches späteres Backend hinter derselben Display-Liste (neues ADR).

## Berechnungen
- Netzliste, Querverweise, Regelprüfung: reine Funktionen auf einem Modellschnappschuss, in Worker ausführbar
- Inkrementell: Änderungsmenge → betroffene Netze/Querverweise neu berechnen

## Pakete und Grenzen (Stand M0)
| Paket | Name | Darf importieren | Darf NICHT | Inhalt M0 |
|---|---|---|---|---|
| `packages/core` | `@ecad/core` | nichts (nur eigene Dateien) | Node-APIs, Dateisystem, DB, Electron, React, andere `@ecad/*` | `src/contracts/` (Typen + Konstanten); Domänenlogik ab M1 |
| `packages/db` | `@ecad/db` | `@ecad/core`, `node:*` (inkl. `node:sqlite`) | Electron, React, `@ecad/desktop` | `createProjectStore` (implementiert `ProjectStore`), Migrationen, Fixtures |
| `packages/render` | `@ecad/render` | `@ecad/core` | Electron, `@ecad/desktop`; in `src/scene/**` und `src/svg/**` zusätzlich keine DOM-Globals (ESLint) | ab M1: Szenenaufbau, Canvas-2D-/SVG-Backend, Kamera, PageRenderer |
| `packages/symbols`, `reports`, `io` | `@ecad/…` | `@ecad/core` (io ab M9 auch `@ecad/render` DOM-frei) | Electron, `@ecad/desktop` | leeres Gerüst |
| `apps/desktop` | `@ecad/desktop` | alle `@ecad/*`, Electron, React | – (Renderer: kein Node, kein Electron, kein `@ecad/db`) | Main, Preload, Renderer, i18n, Logging, E2E |

Die Grenzen sind in `eslint.config.js` per `no-restricted-imports` erzwungen; `@ecad/core` hat zusätzlich `types: []`, sieht also keine Node-Typen.

Interne Pakete werden als TypeScript-Quelltext konsumiert (`exports` → `src/index.ts`), gebündelt wird nur die App (ADR 0001).

## Contracts (`packages/core/src/contracts/`)
| Datei | Inhalt |
|---|---|
| `result.ts` | `Result<T,E>`, `Ok`, `Err`, `AsyncResult` – erwartbare Fehler werden zurückgegeben, nicht geworfen |
| `errors.ts` | `ErrorCodes`, `ErrorCode`, `EcadError` (code, messageKey `errors.<CODE>`, params, detail), `EcadResult` |
| `logger.ts` | `Logger`, `LogLevel`, `LogContext`, `LogRecord` |
| `project.ts` | `ProjectInfo`, `ProjectInfoPatch`, `NewProjectInput`, `ProjectInfoLimits`, `Language`, `SupportedLanguages` |
| `migration.ts` | `Migration`, `MigrationContext`, `SqlValue`, `MigrationReport`, `AppliedMigration` |
| `persistence.ts` | `ProjectStore`, `ProjectSession`, `ProjectStoreOptions`, `ProjectStoreFactory`, `SaveOptions`, `SaveReport`, `OpenedProject`, `EcadFile` |
| `ipc.ts` | Kanalnamen (`IpcInvokeChannels`, `IpcSendChannels`, `IpcEventChannels`), Payloads, `ProjectState`, `IpcInvokeMap`, `IpcRequestValidators`, Renderer-API `EcadApi` (`window.ecad`) |
| `geometry.ts` (M1) | `Coord` (1/100 mm, ganzzahlig), `AngleMdeg`, `Units`, `CoordLimits`, `Point`, `Box`, `Size`, `Vec2` |
| `document.ts` (M1) | Seitenformate, Struktur (IEC 81346 Aspekte, Präfixe, Schreibweisen), Layer/Linienarten/Strichmuster, `BuiltinIds`, `Page`, alle `PageObject`-Varianten, `ProjectSettings`, `ProjectProperty`, Limits, `DocumentSnapshot` |
| `titleBlock.ts` (M1) | Vorlagenformat `ecad-studio.title-block` v1: Rahmen, Feldeinteilung, Schriftfeld, Platzhalterquellen, Austauschdatei |
| `changes.ts` (M1) | `EntityTypeMap`, `EntityChange`, `ChangeSet`, Limits |
| `commands.ts` (M1) | `DocumentState`, `Command`, `UndoStack`, `Transaction`, `DocumentEditor`, Ereignisse |
| `query.ts` (M1) | `SpatialIndex`, `TextMetricsProvider`, `PageQueries` (Hüllkörper, Culling, Hit-Test, Rahmenauswahl, Fang) |
| `render.ts` (M1) | `DrawCommand`, `DisplayItem`, `PageDisplayList`, `SceneContext`, `DrawBackend`, `Camera`, `Viewport`, `OverlayState`, `PageRenderer`, `RenderStats` |
| `documentPersistence.ts` (M1) | `ProjectDocumentSession`/`ProjectDocumentStore` (erweitern M0-Contracts abwärtskompatibel), `applyChanges`, `loadDocument`, `createFromTemplate` |
| `documentIpc.ts` (M1) | Kanalgruppe `document:*`, `project:new-from-template`, `title-block:import/export`, Events `document:reset`/`document:flush-requested`/`editor:menu-command`, Send `editor:menu-state`, `DocumentIpcRequestValidators`/`DocumentIpcSendValidators`, `EcadRendererApi` |

Contracts ändert nur der architect (oder in Absprache mit ihm); jede Änderung wird hier nachgetragen.

## Prozesse und Datenfluss (M0)
```
┌──────────────── Renderer (sandbox, React) ────────────────┐
│ UI, i18next (de/en)                                        │
│ ruft nur window.ecad.* (EcadApi)                           │
└───────────────▲───────────────────────────┬───────────────┘
   events:      │ project:state-changed     │ invoke: project:new/open/save/save-as/close/
   settings:changed                         │         update-info/get-state, settings:*
                │                           │ send:   log:write
┌───────────────┴──── Preload (CJS, contextBridge) ─────────┐
│ exponiert eingefrorenes EcadApi, keine Logik               │
└───────────────▲───────────────────────────┬───────────────┘
                │                           ▼
┌────────────────────────── Main (ESM) ─────────────────────────────────┐
│ ipc/        Handler + Validatoren (IpcRequestValidators), Sender-Check │
│ project/    ProjectController: Dirty-Rückfragen, Dialoge, Menü-Aktionen│
│             arbeitet NUR gegen ProjectStore/ProjectSession (Contract)  │
│ composition.ts  einzige Stelle, die @ecad/db importiert:               │
│             createProjectStore({ workDir, appVersion, logger })        │
│ logging/, i18n/, menu/, settings/                                      │
└───────────────────────────────────┬───────────────────────────────────┘
                                    ▼
┌──────────────── @ecad/db (node:sqlite) ────────────────┐
│ ProjectStore → ProjectSession (Arbeitskopie in workDir) │
│ Migrationen, atomares Speichern, Backup                 │
└─────────────────────────────────────────────────────────┘
```
- Menü (nativ, Main) und Renderer-Buttons lösen dieselben Controller-Aktionen aus; nach jeder Zustandsänderung sendet Main `project:state-changed`.
- Rückfragen (ungespeicherte Änderungen, Überschreiben, externe Änderung) laufen als native Dialoge in Main; Abbruch → `CANCELLED`.
- Dateipfade kommen nur aus Main-Dialogen, nie aus dem Renderer.

## Datenfluss Dokument (ab M1, ADR 0013)
```
Renderer: UI-Werkzeug ─Command─► DocumentEditor (core) ─onStateChanged─► PageQueries (R-Baum) + PageRenderer (render)
                                     │ onCommitted (ChangeSet)
                                     ▼ Warteschlange, streng nacheinander
          window.ecad.document.applyChanges ──IPC──► Main: Validierung (core validateChangeSet)
                                                        └─► ProjectDocumentSession.applyChanges (db, 1 Transaktion, dirty)
Main ─document:reset─► Renderer holt document:get-snapshot ─► createDocumentState ─► editor.reset
Main ─document:flush-requested─► Renderer (Rollback offener Transaktion, Warteschlange leeren) ─flush-completed─► Main speichert
```
- Das Modell lebt im Renderer (interaktiv, synchron); die Arbeitskopie in Main ist die Wahrheit. Abweichung → Resync.

## Offene Entscheidungen (ADR nötig)
- Renderer: entschieden in ADR 0007 (Canvas 2D + Display-Liste)
- Exakte Textmetrik der gebündelten Schrift in core (statt Näherung) – bei Bedarf M2/M9
- Seitenweises Nachladen des Dokuments für sehr große Projekte (M12)
- Mehrbenutzer: Sperrmodell vs. Merge
- Plugin-Sandbox
- db in Worker/Utility-Prozess auslagern (wenn synchrone SQLite-Zugriffe die UI spürbar blockieren)
- Wiederherstellung verwaister Arbeitskopien nach Absturz, Autosave
- Installer/Packaging (electron-builder vs. Forge), Code-Signierung, Electron-Fuses (M12)
