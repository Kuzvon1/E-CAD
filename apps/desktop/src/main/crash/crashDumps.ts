/** Absturzabbilder bleiben lokal; nur die jüngsten `DiagnosticsLimits.maxCrashDumps` werden aufbewahrt (ADR 0074). */
import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DiagnosticsLimits, type Logger } from '@ecad/core/contracts';

export interface CrashDump {
  readonly path: string;
  readonly mtimeMs: number;
  readonly bytes: number;
}

/** Alle `*.dmp` unter `dir`, jüngste zuerst. Fehlt der Ordner: leer. */
export function listCrashDumps(dir: string, depth = 3): CrashDump[] {
  const found: CrashDump[] = [];
  const walk = (current: string, level: number): void => {
    let names: string[];
    try {
      names = readdirSync(current);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(current, name);
      try {
        const stat = statSync(path);
        if (stat.isDirectory()) {
          if (level < depth) walk(path, level + 1);
        } else if (name.toLowerCase().endsWith('.dmp')) {
          found.push({ path, mtimeMs: stat.mtimeMs, bytes: stat.size });
        }
      } catch {
        // Inzwischen entfernt.
      }
    }
  };
  walk(dir, 0);
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function pruneCrashDumps(
  dir: string,
  logger: Logger,
  keep: number = DiagnosticsLimits.maxCrashDumps,
): void {
  for (const dump of listCrashDumps(dir).slice(keep)) {
    try {
      rmSync(dump.path, { force: true });
    } catch (cause) {
      logger.warn('could not remove old crash dump', { cause });
    }
  }
}
