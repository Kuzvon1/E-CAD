# ADR 0005 – Logging und i18n

Status: angenommen (M0, 2026-12-18)

## Kontext
M0 verlangt Logging und ein i18n-Gerüst (de Standard, en Zweitsprache). Pakete sollen Logging nutzen können, ohne eine Bibliothek zu kennen (core ist frei von Laufzeitabhängigkeiten). Übersetzt werden müssen Renderer (React) und Main (natives Menü, Dateidialoge, Rückfragen).

## Entscheidung
**Logging: eigener schlanker Logger** in `apps/desktop/src/main/logging/`, der das Contract-Interface `Logger` (`packages/core/src/contracts/logger.ts`) implementiert.
- Format JSON Lines (`LogRecord`), Datei `<userData>/logs/ecad-YYYY-MM-DD.log`, Aufbewahrung 14 Dateien, Level per `ECAD_LOG_LEVEL` (Standard `info`, im Dev-Modus `debug`), im Dev-Modus zusätzlich Konsole.
- Renderer loggt über `window.ecad.log.write` → validierter Kanal `log:write`, mit Größen- und Ratenbegrenzung (`IpcLimits`).
- `uncaughtException`, `unhandledRejection`, `render-process-gone` und `child-process-gone` werden protokolliert.
- Pakete (db usw.) bekommen den Logger injiziert (`ProjectStoreOptions.logger`); Tests nutzen einen Speicher-Logger.
- Begründung gegen electron-log (MIT, gepflegt): dessen Renderer-Brücke umgeht unsere validierte IPC-Schicht, und für strukturiertes JSON mit Rotation genügen ~100 eigene Zeilen ohne Abhängigkeit. pino ist auf Server/Streams ausgelegt und für Electron überdimensioniert.

**i18n: i18next + react-i18next** (beide MIT, aktiv gepflegt).
- Ressourcen als JSON in `apps/desktop/src/shared/i18n/locales/{de,en}.json`, ein Namespace `translation`, hierarchische Schlüssel: `app.*`, `menu.*`, `dialog.*`, `project.*`, `errors.<ErrorCode>`.
- Main und Renderer nutzen dieselben Dateien (jeweils eigene i18next-Instanz). `lng` aus den App-Einstellungen, `fallbackLng: 'de'`, `supportedLngs: ['de','en']`.
- Sprache wird in Main gespeichert (`<userData>/settings.json`), Wechsel über `settings:set-language`; Main baut das Menü neu und sendet `settings:changed`.
- Keine harten UI-Strings: Unit-Test prüft, dass de und en dieselben Schlüssel haben und jeder `ErrorCode` einen Schlüssel `errors.<CODE>` hat.

## Folgen
- Logformat ist maschinenlesbar und später für lokales Crash-Reporting (M12) nutzbar.
- Übersetzungsmanager für Projekttexte (M10) ist davon getrennt: Er betrifft Projektinhalte, nicht die UI.
