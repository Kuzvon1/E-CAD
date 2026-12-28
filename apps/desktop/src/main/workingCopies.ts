import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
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
  /** Sitzungen, die beim Start schon da waren; andere (eben erst angelegte) werden nicht angefasst. */
  readonly candidates?: ReadonlySet<string>;
  /**
   * Wiederherstellbare Sitzungen (`listRecoverable`, also mit Änderungen oder ohne lesbare Begleitdatei). Sie
   * bleiben, bis seit dem ersten „Später“ `maxAgeMs` vergangen sind. `null` = unbekannt: keine Arbeitskopie
   * löschen.
   */
  readonly recoverable?: ReadonlySet<string> | null;
}

/** Vermerk „angeboten und mit Später beantwortet“ neben der Arbeitskopie. */
const OfferSuffix = '.offered.json';

/** Sitzungen, zu denen im Ordner etwas liegt. Fehlt er, leer. */
export function sessionIdsIn(workDir: string): ReadonlySet<string> {
  try {
    return new Set(readdirSync(workDir).map(sessionIdOf));
  } catch {
    return new Set();
  }
}

/** Zeitpunkt des ersten „Später“ oder `null` (nie angeboten oder Vermerk unlesbar). */
function readOfferedAt(workDir: string, sessionId: string): number | null {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(workDir, `${sessionId}${OfferSuffix}`), 'utf8'),
    );
    const value = (parsed as { offeredAt?: unknown } | null)?.offeredAt;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export interface RecoveryOffers {
  /** Bis wann „Später“ die Kopie aufhebt. */
  keepUntil(sessionId: string): number;
  /** Frist abgelaufen: nicht mehr anbieten, das Aufräumen entfernt die Kopie. */
  isExpired(sessionId: string): boolean;
  /** „Später“ gewählt; nur das erste Mal zählt. */
  noteLater(sessionId: string): void;
  /** Kopie übernommen oder verworfen. */
  forget(sessionId: string): void;
}

export function createRecoveryOffers(options: {
  readonly workDir: string;
  readonly logger: Logger;
  readonly now?: () => number;
  readonly maxAgeMs?: number;
}): RecoveryOffers {
  const { workDir, logger } = options;
  const now = options.now ?? Date.now;
  const maxAgeMs = options.maxAgeMs ?? ORPHAN_MAX_AGE_MS;
  const path = (sessionId: string) => join(workDir, `${sessionId}${OfferSuffix}`);
  return {
    keepUntil: (sessionId) => (readOfferedAt(workDir, sessionId) ?? now()) + maxAgeMs,
    isExpired(sessionId) {
      const offeredAt = readOfferedAt(workDir, sessionId);
      return offeredAt !== null && now() - offeredAt > maxAgeMs;
    },
    noteLater(sessionId) {
      if (readOfferedAt(workDir, sessionId) !== null) return;
      try {
        const temporary = `${path(sessionId)}.tmp`;
        writeFileSync(temporary, JSON.stringify({ offeredAt: now() }));
        renameSync(temporary, path(sessionId));
      } catch (cause) {
        // Ohne Vermerk bleibt die Kopie.
        logger.warn('could not note recovery offer', { session: sessionId, cause });
      }
    },
    forget(sessionId) {
      try {
        rmSync(path(sessionId), { force: true });
      } catch (cause) {
        logger.warn('could not remove recovery offer note', { session: sessionId, cause });
      }
    },
  };
}

/** Sitzungs-ID eines Eintrags: Präfix bis zum ersten Punkt (`<id>.sqlite`, `<id>.sqlite-wal`, `<id>.sqlite.src*`,
 * `<id>.session.json`). */
function sessionIdOf(entry: string): string {
  const dot = entry.indexOf('.');
  return dot > 0 ? entry.slice(0, dot) : entry;
}

/** Löschreihenfolge innerhalb einer Sitzung. */
function rank(entry: string): number {
  if (entry.endsWith('.sqlite')) return 0;
  if (entry.includes(OfferSuffix)) return 3;
  return entry.includes('.session.json') ? 2 : 1;
}

/**
 * Protokolliert verwaiste Arbeitskopien früherer Sitzungen (Anzahl Sitzungen, Alter) und entfernt nur
 * ganze Sitzungsgruppen, deren jüngste Datei (mtime) älter als `maxAgeMs` ist. Das Alter wird je Sitzung
 * bewertet, damit nie die Hauptdatei ohne das jüngere WAL (oder umgekehrt) gelöscht wird. Wiederherstellbare
 * Sitzungen (`recoverable`) verfallen erst `maxAgeMs` nach dem ersten „Später“; läuft deshalb nach dem Angebot.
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
      // Der Vermerk verlängert die Frist einer sauberen Kopie nicht.
      if (!entry.includes(OfferSuffix)) {
        group.newestMtimeMs = Math.max(group.newestMtimeMs, mtimeMs);
      }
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
      if (options.candidates !== undefined && !options.candidates.has(id)) continue;
      const hasCopy = entries.includes(`${id}.sqlite`);
      if (options.recoverable === null && hasCopy) continue;
      if (options.recoverable?.has(id) === true) {
        const offeredAt = readOfferedAt(workDir, id);
        if (offeredAt === null || now - offeredAt <= maxAgeMs) continue;
      } else if (ageMs <= maxAgeMs) {
        continue;
      }
      // Arbeitskopie zuerst, Begleitdatei zuletzt: Scheitert die Kopie, bleibt die Sitzung vollständig.
      try {
        for (const entry of [...entries].sort((a, b) => rank(a) - rank(b))) {
          rmSync(join(workDir, entry), { recursive: true, force: true });
          removed += 1;
        }
      } catch (cause) {
        logger.warn('could not remove orphaned working copy', { session: id, cause });
        continue;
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
