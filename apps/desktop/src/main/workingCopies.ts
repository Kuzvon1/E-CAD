import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '@ecad/core/contracts';

/** Verwaiste Arbeitskopien bleiben so lange erhalten (ADR 0003, Nachtrag M0-Review). */
export const ORPHAN_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export interface OrphanCleanupOptions {
  readonly workDir: string;
  readonly logger: Logger;
  /** Injizierbare Uhr (Millisekunden seit Epoche) für Tests. */
  readonly now?: () => number;
  readonly maxAgeMs?: number;
}

/** Sitzungs-ID eines Eintrags: Präfix bis zum ersten Punkt (`<id>.sqlite`, `<id>.sqlite-wal`, `<id>.sqlite.src*`). */
function sessionIdOf(entry: string): string {
  const dot = entry.indexOf('.');
  return dot > 0 ? entry.slice(0, dot) : entry;
}

/**
 * Protokolliert verwaiste Arbeitskopien früherer Sitzungen (Anzahl Sitzungen, Alter) und entfernt nur
 * ganze Sitzungsgruppen, deren jüngste Datei (mtime) älter als `maxAgeMs` ist. Das Alter wird je Sitzung
 * bewertet, damit nie die Hauptdatei ohne das jüngere WAL (oder umgekehrt) gelöscht wird.
 * Wegen des Single-Instance-Locks (index.ts) gehört beim Start alles in `workDir` keiner laufenden Sitzung.
 * @returns Anzahl entfernter Einträge (Dateien/Verzeichnisse).
 */
export function cleanupOrphanedWorkingCopies(options: OrphanCleanupOptions): number {
  const { workDir, logger } = options;
  const now = (options.now ?? Date.now)();
  const maxAgeMs = options.maxAgeMs ?? ORPHAN_MAX_AGE_MS;
  let removed = 0;
  try {
    mkdirSync(workDir, { recursive: true });
    const groups = new Map<string, { entries: string[]; newestMtimeMs: number }>();
    for (const entry of readdirSync(workDir)) {
      const mtimeMs = statSync(join(workDir, entry)).mtimeMs;
      const id = sessionIdOf(entry);
      const group = groups.get(id) ?? { entries: [], newestMtimeMs: 0 };
      group.entries.push(entry);
      group.newestMtimeMs = Math.max(group.newestMtimeMs, mtimeMs);
      groups.set(id, group);
    }
    const sessions = [...groups.entries()].map(([id, g]) => ({
      id,
      entries: g.entries,
      ageMs: Math.max(0, now - g.newestMtimeMs),
    }));
    if (sessions.length > 0) {
      const days = (ms: number) => Math.round((ms / 86_400_000) * 10) / 10;
      logger.info('orphaned working copies found', {
        count: sessions.length,
        files: sessions.reduce((n, s) => n + s.entries.length, 0),
        oldestAgeDays: days(Math.max(...sessions.map((s) => s.ageMs))),
        newestAgeDays: days(Math.min(...sessions.map((s) => s.ageMs))),
      });
    }
    for (const { id, entries, ageMs } of sessions) {
      if (ageMs <= maxAgeMs) continue;
      for (const entry of entries) {
        rmSync(join(workDir, entry), { recursive: true, force: true });
        removed += 1;
      }
      logger.info('removed expired orphaned working copy', {
        session: id,
        entries,
        ageDays: ageMs / 86_400_000,
      });
    }
  } catch (cause) {
    logger.warn('could not clean working directory', { cause });
  }
  return removed;
}
