# ADR 0001 – Monorepo und Tooling

Status: angenommen (M0, 2026-12-18)

## Kontext
CLAUDE.md legt pnpm-Workspaces, TypeScript strict, Vitest und Playwright fest. Offen waren die konkreten Versionen, die Art, wie Pakete einander konsumieren, und der Name des CI-Skripts. Stand der Registry am 2026-12-18 (`npm view`): TypeScript 7.1.2 (nativer Compiler), typescript-eslint 8.76.0 mit Peer `typescript >=4.8.4 <6.1.0`, ESLint 10.17, Vitest 5.1.2, Vite 8.4, Prettier 3.10, Playwright 1.66, pnpm 12.30.1.

## Entscheidung
- **pnpm 12.30.1** (`packageManager` im Root), Workspaces `packages/*`, `apps/*`, Paketnamen `@ecad/<name>`.
- **TypeScript ~6.0.3, nicht 7.x**: typescript-eslint unterstützt TS 7 noch nicht (Peer `<6.1.0`); typgestütztes Linting ist uns wichtiger als der schnellere Compiler. Wechsel auf 7.x per neuem ADR, sobald typescript-eslint ihn unterstützt.
- **Strenge Compiler-Optionen** in `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`. `types: []` als Standard – nur Pakete, die Node brauchen (db, desktop), setzen `types: ["node"]`. Dadurch kann `@ecad/core` Node-APIs nicht einmal sehen.
- **ESM überall** (`"type": "module"`), `moduleResolution: Bundler`.
- **Interne Pakete als TS-Quelltext**: `exports` zeigt auf `./src/index.ts`. Kein Build-Schritt für Bibliotheken; gebündelt wird nur die App (electron-vite), getestet wird mit Vitest direkt auf TS. `typecheck` = `tsc --noEmit` pro Paket plus Root-Konfiguration.
- **ESLint 10 Flat Config** mit `typescript-eslint` `strictTypeChecked` + `stylisticTypeChecked`, `eslint-config-prettier`. Paketgrenzen werden per `no-restricted-imports` erzwungen (core ohne Node/UI/andere Pakete, contracts nur relative Imports, Renderer ohne Node/Electron/db).
- **Prettier 3** für Code; Markdown und `.claude/` werden nicht formatiert (Prosa von Hand gepflegt).
- **Vitest 5** mit einer zentralen `vitest.config.ts` (Include-Muster für alle Pakete, `passWithNoTests`). DOM-Tests setzen `@vitest-environment jsdom` pro Datei.
- **Playwright** gehört zu `apps/desktop` (Electron-E2E via `_electron`), Root-Skript `pnpm e2e` ruft `test:e2e` aller Pakete auf.
- **CI-Skript heißt `pnpm run ci`** (Alias `pnpm verify`): `pnpm ci` ist in pnpm 12 ein eingebauter Befehl („clean install mit frozen Lockfile“) und führt das Skript NICHT aus – geprüft am 2026-12-18. Ablauf: format:check → typecheck → lint → test → build → e2e.
- **Node ≥ 24.11** (`engines`, `engine-strict`); Entwicklung mit Node 26 (`.nvmrc`). Electron 45 bringt intern Node 24.24 mit.

## Folgen
- Kein `tsc`-Build für Bibliotheken nötig; wer ein Paket außerhalb von Vite/Vitest laufen lassen will (z. B. CLI-Tool später), braucht einen Build-Schritt – dann per ADR.
- Typgestütztes Linting kostet Zeit pro Lauf; bei Bedarf später Cache (`--cache`).
- Electron lädt sein Binary ab v45 erst beim ersten Start herunter (kein postinstall); `pnpm install` braucht daher keine Build-Freigabe für Electron. Offline-Rechner brauchen einen Vorab-Start oder `pnpm exec install-electron`.
- pnpm 12 prüft Supply-Chain-Regeln (Mindestalter von Releases); sehr frische Versionen können eine Ausnahme in `pnpm-workspace.yaml` erfordern.
