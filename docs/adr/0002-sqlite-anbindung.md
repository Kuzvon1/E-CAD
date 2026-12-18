# ADR 0002 – SQLite-Anbindung über `node:sqlite`

Status: angenommen (M0, 2026-12-18)

## Kontext
Die Projektdatei `.ecad` ist eine SQLite-Datei (CLAUDE.md). Kriterien: zuverlässig unter Windows ohne C++-Build-Toolchain, synchrone und schnelle Transaktionen für Migrationen, konsistente Schnappschüsse für atomares Speichern, gleiche Engine in Tests (Node) und App (Electron-Main).

Optionen:
1. **`node:sqlite`** (in Node eingebaut, kein npm-Paket).
2. **better-sqlite3** 13.2 (nativ, muss für Electron-ABI neu gebaut werden oder passende Prebuilds finden; Tests unter System-Node brauchen einen anderen Build als die App).
3. **sql.js** 1.17 (WASM, Datenbank komplett im Speicher; Speichern = gesamte Datei exportieren; kein WAL, keine echte Dateisperre, große Projekte belasten den Speicher).

Praktisch geprüft am 2026-12-18 (Scratch-Verzeichnis, nicht im Repo):
- Electron 45.8.2 (aktuelle stabile Version, `npm view electron dist-tags.latest`) enthält Node 24.24.0 und SQLite 3.54.1. `require('node:sqlite')` funktioniert sowohl mit `ELECTRON_RUN_AS_NODE` als auch im echten Main-Prozess, ohne Flag und ohne Warnung.
- Getestet: `DatabaseSync` anlegen, `PRAGMA journal_mode=WAL`, `application_id`, `user_version`, Transaktion, `VACUUM INTO '<tmp>'` + `rename` auf Zieldatei, Wiederöffnen read-only, `integrity_check = ok`, `backup()`-API. Die per `VACUUM INTO` erzeugte Datei hat `journal_mode=delete` (eine einzige Datei, keine -wal/-shm-Begleiter).
- System-Node 26 (für Vitest) hat dieselbe API und SQLite 3.54.1; ein Vitest-Smoke-Test mit `node:sqlite` lief grün.

## Entscheidung
`@ecad/db` nutzt **`node:sqlite` (`DatabaseSync`)**. Keine native Abhängigkeit, kein WASM.

## Folgen
- Kein `electron-rebuild`, keine Visual-Studio-Build-Tools nötig; Installer bleibt schlank.
- `node:sqlite` ist in Node 24 noch nicht als „stabil“ (Stabilitätsindex 2) markiert, sondern in aktiver Entwicklung bzw. Release Candidate. Risiko API-Änderungen bei Electron-Major-Updates. Gegenmaßnahme: Zugriff ausschließlich in `packages/db` hinter dem Persistenz-Contract kapseln; Electron-Version in `apps/desktop` pinnen; Update nur mit grünen db-Tests unter beiden Laufzeiten.
- Die API ist synchron. Für M0 unkritisch (kleine Datenmengen). Der Contract ist trotzdem async, damit db später in einen Worker/Utility-Prozess wandern kann, ohne Aufrufer zu ändern.
- `node:sqlite` darf nur im Main-Prozess (bzw. später Utility-Prozess) laufen, nie im Renderer. Der Bundler muss `node:sqlite` als extern behandeln.
- Rückfallebene: better-sqlite3 hinter demselben Contract, falls `node:sqlite` in einer künftigen Electron-Version Probleme macht (neues ADR).
