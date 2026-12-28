/**
 * Alte Benutzerverzeichnisse früherer Selbsttests (`%TEMP%/ecad-self-test-XXXXXX`) entfernen: Was Chromium beim
 * Beenden offen hielt, blieb liegen. Gelöscht wird nur, was sicher vom Selbsttest stammt: Name wie von `mkdtemp`,
 * echtes Verzeichnis, nicht frisch, ausschließlich bekannte Einträge und ein eigener Nachweis (die Testdatei
 * oder die eigene Protokollzeile mit genau diesem Ordner).
 */
import { closeSync, lstatSync, openSync, readdirSync, readSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '@ecad/core/contracts';

export const SelfTestDirPrefix = 'ecad-self-test-';
const DirName = /^ecad-self-test-[A-Za-z0-9]{6}$/;
const MinAgeMs = 60 * 60 * 1000;

/** Was der Selbsttest selbst und Chromium in einem Benutzerverzeichnis anlegen. */
const KnownEntries = new Set([
  'blob_storage',
  'Cache',
  'Code Cache',
  'Crashpad',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'declarative_performance_observer.db',
  'declarative_performance_observer.db-journal',
  'Dictionaries',
  'DIPS',
  'DIPS-journal',
  'DIPS-shm',
  'DIPS-wal',
  'Extension State',
  'GPUCache',
  'GPUPersistentCache',
  'GrShaderCache',
  'IndexedDB',
  'Local State',
  'Local Storage',
  'logs',
  'Network',
  'Partitions',
  'Preferences',
  'Session Storage',
  'ShaderCache',
  'Shared Dictionary',
  'SharedStorage',
  'SharedStorage-wal',
  'self-test.ecad',
  'settings.json',
  'shared_proto_db',
  'VideoDecodeStats',
  'WebStorage',
  'working',
]);

function logNamesDirectory(dir: string, name: string): boolean {
  try {
    const logs = join(dir, 'logs');
    for (const file of readdirSync(logs)) {
      if (!/^ecad-\d{4}-\d{2}-\d{2}\.log$/.test(file)) continue;
      const head = Buffer.alloc(4096);
      const handle = openSync(join(logs, file), 'r');
      let length: number;
      try {
        length = readSync(handle, head, 0, head.length, 0);
      } finally {
        closeSync(handle);
      }
      const text = head.toString('utf8', 0, length);
      if (text.includes('"app starting"') && text.includes(name)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function isOwnLeftover(dir: string, name: string, now: number): boolean {
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || now - stat.mtimeMs < MinAgeMs) return false;
  const entries = readdirSync(dir);
  if (entries.some((entry) => !KnownEntries.has(entry))) return false;
  return entries.includes('self-test.ecad') || logNamesDirectory(dir, name);
}

/** @returns Namen der vollständig entfernten Ordner. */
export function removeOldSelfTestDirs(
  tempDir: string,
  logger: Logger,
  now: number = Date.now(),
): string[] {
  const removed: string[] = [];
  let names: string[];
  try {
    names = readdirSync(tempDir);
  } catch {
    return removed;
  }
  for (const name of names) {
    if (!DirName.test(name)) continue;
    const dir = join(tempDir, name);
    try {
      if (!isOwnLeftover(dir, name, now)) continue;
      rmSync(dir, { recursive: true, force: true });
      removed.push(name);
    } catch {
      // Noch in Benutzung oder gesperrt: beim nächsten Start.
    }
  }
  if (removed.length > 0) logger.info('removed old self test folders', { count: removed.length });
  return removed;
}
