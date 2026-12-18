# ECAD Studio – Projektgedächtnis

Ziel: Ein eigenständiges Elektro-CAD-Programm für den Schaltplan- und Schaltschrankbau (Funktionsumfang orientiert an EPLAN Electric P8 und WSCAD). Entwicklung durch Claude Code mit Subagents. Der Anwender ist Elektrotechniker, die Fachsprache ist Deutsch (UI, Doku, Commit-Messages auf Deutsch, Code und Bezeichner auf Englisch).

## Pflichtlektüre zu Sessionbeginn
1. `docs/STATUS.md` (aktueller Stand, nächste Schritte, offene Fragen)
2. `docs/ROADMAP.md` (Meilensteine und Abnahmekriterien)
3. `docs/FEATURES.md` (Feature-Matrix mit Status)
4. `docs/ARCHITECTURE.md`

## Tech-Stack (verbindlich, Änderung nur per ADR in `docs/adr/`)
- Monorepo mit pnpm Workspaces, TypeScript strict
- `packages/core`: Domänenmodell, Geometrie, Potenzialverfolgung, Querverweise, Regelprüfung. Keine UI-Abhängigkeiten, rein testbar
- `packages/symbols`: Symbolbibliothek (IEC 60617, selbst gezeichnet, JSON + SVG)
- `packages/render`: Canvas/WebGL-Renderer für Seiten, Symbole, Leitungen
- `packages/db`: Projektdatei als SQLite (`.ecad`), Migrationen, Artikeldatenbank
- `packages/reports`: Berichte (Stückliste, Klemmenplan, Kabelplan, Verbindungsliste, Inhaltsverzeichnis, SPS-Belegung)
- `packages/io`: Import/Export (PDF, DXF, CSV/XLSX, AutomationML, JSON-Diff-Format)
- `apps/desktop`: Electron + React + Vite, i18n (de, en)
- Tests: Vitest (Unit), Playwright (E2E), Golden-File-Tests für Reports und Renderer

## Befehle (nach M0 verfügbar)
- `pnpm install`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm dev`, `pnpm e2e`
- Gesamtprüfung: `pnpm run ci` (nicht `pnpm ci` – das ist ein pnpm-Builtin)
- Einmalig nach Neuinstallation: `pnpm --filter @ecad/desktop exec install-electron`

## Arbeitsweise mit Subagents
- Du bist Orchestrator. Du schreibst wenig Code selbst, du zerlegst, delegierst und integrierst.
- Jeder Subagent besitzt ein Paket (siehe `.claude/agents/`). Zwei Agents ändern nie dieselben Dateien im selben Lauf. Schnittstellen zwischen Paketen werden zuerst vom `architect` als TypeScript-Interfaces in `packages/core/src/contracts/` festgelegt.
- Unabhängige Aufgaben immer parallel starten (mehrere Agent-Aufrufe in einer Nachricht), abhängige nacheinander.
- Jeder Meilenstein läuft so: architect (Plan + Contracts) → Fachagents parallel → qa-tester → reviewer → Commit.
- Jeder Subagent liefert am Ende eine kurze Übergabe: geänderte Dateien, offene Punkte, wie getestet. Der Orchestrator pflegt `docs/STATUS.md`.

## Definition of Done (pro Aufgabe)
- `pnpm typecheck && pnpm lint && pnpm test` grün
- Neue Logik hat Tests, Bugfixes haben einen Regressionstest
- `docs/FEATURES.md` Status aktualisiert, Architekturänderungen in `docs/ARCHITECTURE.md`
- Kleiner, thematisch sauberer Commit (Conventional Commits, deutsch)

## Fachliche Leitplanken
- Normen: IEC 60617 / DIN EN 60617 (Schaltzeichen), IEC 81346 bzw. DIN EN 61346 (Kennzeichnung, BMK), IEC 61082 (Dokumentation), IEC 60204-1 (Maschinen), DIN EN 61439 (Schaltgerätekombinationen). Details nur aus dem Wissen und öffentlichen Quellen ableiten, keine Normtexte kopieren.
- Alle Maße intern in Millimetern (Integer in 1/100 mm oder Float mit fester Rasterlogik), Seitenkoordinaten y nach unten.
- Datenmodell ist objektbasiert: Ein Betriebsmittel (Device) hat mehrere Darstellungen (Symbole) auf verschiedenen Seiten. Querverweise, Stücklisten und Klemmenpläne werden aus dem Modell berechnet, nie von Hand gepflegt.
- Projektdatei muss versionierte Migrationen haben. Nie Daten verlieren beim Öffnen älterer Projekte.

## Rechtliches (strikt)
- Keine Dateien, Symbole, Artikeldaten oder Formate von EPLAN, WSCAD oder anderen Herstellern kopieren, dekompilieren oder reverse-engineeren. Nur offene Formate (DXF, AutomationML/CAEX, CSV, ECLASS-Struktur öffentlich dokumentiert) und eigene Zeichnungen.
- Keine Markennamen im Produkt. Arbeitstitel: ECAD Studio.
- Hersteller-Artikeldaten nur über offene/lizenzierte Quellen oder vom Anwender importiert.

## Verboten
- Keine Secrets committen, keine Netzwerkzugriffe zur Laufzeit ohne ausdrückliche Anforderung (Offline-first).
- Keine großen Refactorings außerhalb des Meilensteins ohne ADR.
