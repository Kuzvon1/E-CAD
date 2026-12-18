---
description: Einen Meilenstein aus docs/ROADMAP.md komplett mit Subagents umsetzen (z. B. /milestone M3)
argument-hint: <Meilenstein, z. B. M3>
---

Setze den Meilenstein $ARGUMENTS aus docs/ROADMAP.md um.

1. Lies CLAUDE.md, docs/STATUS.md, docs/ARCHITECTURE.md, docs/FEATURES.md und den Abschnitt des Meilensteins.
2. Starte den Subagent `architect` für Plan, Aufgabenaufteilung und Contracts.
3. Starte die zuständigen Fachagents parallel in einer Nachricht, jeweils mit klarem Dateibesitz und Abnahmekriterien.
4. Starte `qa-tester`, danach `reviewer`. Leite Findings an die zuständigen Agents zurück, bis freigegeben.
5. Aktualisiere docs/FEATURES.md und docs/STATUS.md, committe (Conventional Commits, deutsch).
6. Fasse kurz zusammen: was funktioniert, was getestet wurde, was als Nächstes kommt.
