# Status

Stand: 2026-12-18 – M0 abgeschlossen (Reviewer-Freigabe nach Runde 3, `pnpm run ci` grün).

## Aktueller Meilenstein
M1 – Projekt, Seiten, Zeichenkern (nicht begonnen)

## Nächster Schritt
1. Vor M1: Review-Hinweise H3-1 und H3-2 beheben (siehe „Offene Punkte aus dem Review“) – klein, core-engine.
2. architect-Agent plant M1 (Strukturkennzeichen, Seitenbaum, Seitenformate, Canvas-Renderer, Commands/Undo, Grafikprimitive), legt Contracts in `packages/core/src/contracts/` an und entscheidet das offene ADR „Canvas 2D vs. WebGL/PixiJS“.

## Was M0 liefert
- Monorepo (pnpm 12, TypeScript 6.0 strict, ESLint, Prettier, Vitest, Playwright), Pakete `@ecad/{core,db,render,symbols,reports,io,desktop}`.
- `packages/db`: `.ecad` (SQLite über `node:sqlite`) anlegen/öffnen/speichern/speichern unter, Arbeitskopie-Semantik, atomares Speichern (VACUUM INTO + fsync + rename mit Windows-Retry), Backup vor Migration, Migrationsframework mit eingefrorener v1-Fixture, sichere Behandlung von `-wal`/`-shm`/`-journal`, Ablehnung fremder Trigger/Views/virtueller Tabellen, Erkennung externer Änderungen.
- `apps/desktop`: Electron 45.8.2 mit contextIsolation, sandbox, CSP, validierter IPC und Absenderprüfung; Menü Datei (Neu, Öffnen, Speichern, Speichern unter, Schließen, Beenden) mit Tastenkürzeln, Rückfrage bei ungespeicherten Änderungen, i18n de/en mit Umschaltung zur Laufzeit, JSON-Lines-Logger, Absturzdialog, verwaiste Arbeitskopien bleiben 14 Tage erhalten.
- Tests: 154 Vitest-Tests (18 Dateien), 19 Playwright-E2E-Tests gegen die gebaute Electron-App. Messwerte: Neu+Speichern+Öffnen einer .ecad ≈ 34 ms (Median), App-Start bis Fenster ≈ 0,7 s.

## Befehle
- `pnpm install`, danach einmalig `pnpm --filter @ecad/desktop exec install-electron` (lädt das Electron-Binary, braucht Netz).
- `pnpm dev`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm e2e`.
- Gesamtprüfung: `pnpm run ci` (Alias `pnpm verify`). `pnpm ci` ist in pnpm 12 ein eingebauter Befehl (Clean Install) und führt unser Skript nicht aus.

## Entscheidungen
- SQLite über `node:sqlite` statt better-sqlite3: keine native Build-Toolchain unter Windows nötig, in Electron 45 (Node 24) praktisch geprüft (ADR 0002).
- App arbeitet auf einer Arbeitskopie, Speichern ersetzt die Datei atomar: Abstürze beschädigen nie das Original, „Nicht speichern“ verwirft zuverlässig (ADR 0003).
- TypeScript auf 6.0 gepinnt, weil typescript-eslint 8.76 TypeScript < 6.1 verlangt (ADR 0001).
- Eigener schlanker Logger statt electron-log, damit alle Renderer-Logs durch die validierte IPC laufen (ADR 0005).
- Verwaiste Arbeitskopien werden nicht beim Start gelöscht, sondern erst nach 14 Tagen, damit eine spätere Wiederherstellung möglich bleibt (ADR 0003, Nachtrag).
- Begleitdateien (`-wal` usw.) werden beim Öffnen in einer Wegwerfkopie eingespielt statt abgelehnt, weil das echte Absturzreste rettet statt den Anwender auszusperren.
- Electron 45.8.2 ist von der pnpm-Mindestalter-Regel ausgenommen (`pnpm-workspace.yaml`), weil die Version exakt gepinnt ist; Eintrag entfernen, sobald sie alt genug ist.
- Zielplattform ist Windows (Anwender, 2026-12-18). Code bleibt plattformneutral, wo es nichts kostet; Linux/macOS werden nicht aktiv unterstützt.

- Lizenz des Projekts: **Apache-2.0** (Anwender, 2026-12-18). `LICENSE` (offizieller Text von apache.org) und `NOTICE` liegen im Root. Neue Abhängigkeiten müssen Apache-2.0-kompatibel sein (MIT/Apache/BSD/ISC; kein GPL/AGPL im ausgelieferten Code). Offen: `"license": "Apache-2.0"` in allen package.json eintragen (nach M1-Planung, Root-Dateien gehören gerade dem architect).

## Offene Fragen an den Anwender
(keine)

## Offene Punkte aus dem Review (nicht blockierend)
- H3-1 (db): Erkennung virtueller Tabellen per SQL-Text ist umgehbar; zusätzlich `type='table' AND rootpage=0` prüfen.
- H3-2 (db): Beiseitegeschaffte Begleitdateien behalten die mtime des WAL; „älter als 1 h“ bezieht sich daher nicht auf den Zeitpunkt des Beiseiteschaffens. mtime setzen oder Zeitstempel in den Namen.
- H3-3 (db): Absturzfenster zwischen Beiseiteschaffen und Rename – der WAL-Stand liegt dann nur in `.~ecad-*.stale-wal`. Als bekannte Grenze akzeptiert.
- Migrations-Backup sichert nur die Hauptdatei, nicht ein daneben liegendes `-wal` (der WAL-Stand steckt aber in der gespeicherten Datei).
- `STALE_COMPANION_FILE` und `UNEXPECTED_SCHEMA_OBJECT` laufen als `params.reason`; eigene ErrorCodes mit Übersetzung wären für die UI klarer (Contract-Änderung, architect).
- Erkennung externer Änderungen über mtime/Größe ist auf FAT/SMB unscharf.
- Kopie von Hauptdatei und Begleitdateien beim Öffnen ist nicht atomar (quick_check fängt das meist ab).
- Renderer läuft über `file://` und darf alle `file:`-URLs laden; eigenes `app://`-Protokoll spätestens M12.
- `frame-ancestors` aus ADR 0004 ist als Meta-CSP wirkungslos; ADR korrigieren.
- `unhandledRejection` wird nur protokolliert (bewusst, im Code begründet).
- Im Dev-Modus erscheint „app starting“ teils doppelt (Neustart durch electron-vite); im Produktions-Build genau einmal.
- Wiederherstellung abgestürzter Sitzungen aus Arbeitskopien: spätestens M12.

## Bekannte Mängel
(keine)
