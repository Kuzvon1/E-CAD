# ECAD Studio – Startpaket für Claude Code

Ein Projekt, ein Ziel: ein eigenes Elektro-CAD-Programm im Funktionsumfang von EPLAN Electric P8 / WSCAD, gebaut von Claude Code mit Subagents.

## Start
```bash
cd ecad-studio
git init && git add -A && git commit -m "chore: Projektgerüst"
claude
```
Dann den Block aus `PROMPT.md` einfügen. Danach pro Meilenstein `/milestone M1`, `/milestone M2` usw.

## Inhalt
- `CLAUDE.md` – Projektgedächtnis: Stack, Regeln, Definition of Done
- `PROMPT.md` – Master-Prompt und Kurzprompts
- `.claude/agents/` – 11 Subagents (architect, core-engine, symbol-librarian, schematic-editor, standards-expert, reports-bom, cabinet-layout, plc-io, import-export, qa-tester, reviewer)
- `.claude/commands/milestone.md` – Slash-Command `/milestone`
- `.claude/settings.json` – Rechte (kein `git push`)
- `docs/ROADMAP.md` – Meilensteine M0–M12 mit Abnahmekriterien
- `docs/FEATURES.md` – Feature-Matrix mit Status
- `docs/ARCHITECTURE.md`, `docs/STATUS.md` – Architektur und Übergabe zwischen Sessions

## Realistische Erwartung
"Alle Features" von EPLAN sind das Ergebnis von Jahrzehnten Entwicklung. Die Roadmap ist deshalb gestaffelt: Nach M3 hast du einen nutzbaren Schaltplaneditor mit Netzliste, nach M6 Berichte und Stückliste, nach M9 Austausch mit anderen Tools. Plane für jeden Meilenstein mehrere Sessions ein und prüfe die Ergebnisse selbst mit echten Schaltplänen aus deinem Alltag.
