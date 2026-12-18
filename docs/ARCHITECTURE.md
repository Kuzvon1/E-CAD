# Architektur

Stand: M0 (Fundament), geplant vom architect-Agent am 2026-12-18. Entscheidungen im Detail: `docs/adr/`.

## Schichten
```
apps/desktop (Electron main + React renderer)
   │  nutzt
   ▼
packages/render ─── packages/reports ─── packages/io
   │                    │                   │
   └──────────── packages/core ◄───────────┘
                        │
                  packages/db (SQLite)       packages/symbols (JSON/SVG)
```
Regel: Abhängigkeiten zeigen nur nach unten/zum Kern. `core` kennt weder UI noch Datenbank noch Dateisystem.

## Domänenmodell (Kern)
- `Project` → `Structure` (Anlage =, Ort +, Funktion) → `Page` → `PageObject` (Symbolinstanz, Leitung, Grafik, Text)
- `Device` (Betriebsmittel, BMK, Artikelreferenz) 1:n `SymbolInstance` (Darstellung auf Seiten)
- `Terminal`/`Connector`/`Cable`/`Core` (Adern), `Net` (Potenzial, aus Leitungen + Verbindern berechnet)
- `Article` (Artikelstamm), `Plc`/`Module`/`Channel`
- `CrossReference` ist abgeleitet (nicht gespeichert), wird bei Änderungen inkrementell neu berechnet
- Alle Änderungen laufen über `Command`s (Undo/Redo, Revisionsverfolgung, später Sync)

## Persistenz
- `.ecad` = SQLite-Datei (`node:sqlite`, ADR 0002), Tabellen pro Entität, `PRAGMA application_id = 0x45434144`, Schemaversion in `PRAGMA user_version`, Protokoll in `schema_migrations`, Migrationen als TS-Module (ADR 0006)
- App arbeitet auf einer Arbeitskopie, Speichern schreibt atomar zurück (Temp im Zielordner + Rename), Backup vor dem ersten Überschreiben einer migrierten Datei (ADR 0003)
- Export als deterministische JSON-Ordnerstruktur (eine Datei pro Seite) für Git-Diffs

## Rendering
- Szene aus `core` → Renderer erzeugt Zeichenbefehle → Canvas 2D (Start), WebGL bei Bedarf
- Gleiche Zeichenbefehle speisen PDF-Export (Vektor), damit Bildschirm und Druck identisch sind

## Berechnungen
- Netzliste, Querverweise, Regelprüfung: reine Funktionen auf einem Modellschnappschuss, in Worker ausführbar
- Inkrementell: Änderungsmenge → betroffene Netze/Querverweise neu berechnen

## Pakete und Grenzen (Stand M0)
| Paket | Name | Darf importieren | Darf NICHT | Inhalt M0 |
|---|---|---|---|---|
| `packages/core` | `@ecad/core` | nichts (nur eigene Dateien) | Node-APIs, Dateisystem, DB, Electron, React, andere `@ecad/*` | `src/contracts/` (Typen + Konstanten); Domänenlogik ab M1 |
| `packages/db` | `@ecad/db` | `@ecad/core`, `node:*` (inkl. `node:sqlite`) | Electron, React, `@ecad/desktop` | `createProjectStore` (implementiert `ProjectStore`), Migrationen, Fixtures |
| `packages/render`, `symbols`, `reports`, `io` | `@ecad/…` | `@ecad/core` | Electron, `@ecad/desktop` | leeres Gerüst |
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

## Offene Entscheidungen (ADR nötig)
- Renderer: Canvas 2D vs. WebGL/PixiJS
- Mehrbenutzer: Sperrmodell vs. Merge
- Plugin-Sandbox
- db in Worker/Utility-Prozess auslagern (wenn synchrone SQLite-Zugriffe die UI spürbar blockieren)
- Wiederherstellung verwaister Arbeitskopien nach Absturz, Autosave
- Installer/Packaging (electron-builder vs. Forge), Code-Signierung, Electron-Fuses (M12)
