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

/**
 * Protokolliert verwaiste Arbeitskopien früherer Sitzungen (Anzahl, Alter) und entfernt nur
 * Einträge, die älter als `maxAgeMs` sind (mtime). Jüngere bleiben für eine Wiederherstellung liegen.
 * Wegen des Single-Instance-Locks (index.ts) gehört beim Start alles in `workDir` keiner laufenden Sitzung.
 * @returns Anzahl entfernter Einträge.
 */
export function cleanupOrphanedWorkingCopies(options: OrphanCleanupOptions): number {
  const { workDir, logger } = options;
  const now = (options.now ?? Date.now)();
  const maxAgeMs = options.maxAgeMs ?? ORPHAN_MAX_AGE_MS;
  let removed = 0;
  try {
    mkdirSync(workDir, { recursive: true });
    const entries = readdirSync(workDir).map((entry) => ({
      entry,
      ageMs: Math.max(0, now - statSync(join(workDir, entry)).mtimeMs),
    }));
    if (entries.length > 0) {
      const days = (ms: number) => Math.round((ms / 86_400_000) * 10) / 10;
      logger.info('orphaned working copies found', {
        count: entries.length,
        oldestAgeDays: days(Math.max(...entries.map((e) => e.ageMs))),
        newestAgeDays: days(Math.min(...entries.map((e) => e.ageMs))),
      });
    }
    for (const { entry, ageMs } of entries) {
      if (ageMs <= maxAgeMs) continue;
      rmSync(join(workDir, entry), { recursive: true, force: true });
      removed += 1;
      logger.info('removed expired orphaned working copy', { entry, ageDays: ageMs / 86_400_000 });
    }
  } catch (cause) {
    logger.warn('could not clean working directory', { cause });
  }
  return removed;
}
