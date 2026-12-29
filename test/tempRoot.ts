/**
 * Ein Temp-Ordner je Testlauf (M13): `globalSetup` von Vitest und Playwright legt ihn an und lenkt `TEMP`, `TMP` und
 * `TMPDIR` dorthin, damit alles, was Tests und die gestartete App ablegen, mit ihm verschwindet.
 *
 * Gelöscht wird nur der eigene Ordner sowie Reste früherer Läufe, bei denen Name, Markierung und ein Alter über
 * 24 Stunden zusammentreffen. Nie nach dem Muster `ecad-*`.
 */
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const TempRootPrefix = 'ecad-tests-';
export const TempRootMarker = 'ecad-test-root.txt';
export const TempRootMarkerText = 'Temp-Ordner eines Testlaufs von ECAD Studio.\n';
export const StaleTempRootAgeMs = 24 * 60 * 60 * 1000;
/** So oft erneuert ein laufender Lauf (auch im Beobachtungsmodus) den Zeitstempel seiner Markierung. */
export const TempRootHeartbeatMs = 60 * 60 * 1000;

/** Genau die Form von `mkdtemp`. */
const RootName = /^ecad-tests-[A-Za-z0-9]{6}$/;
const Variables = ['TEMP', 'TMP', 'TMPDIR'] as const;

function isStaleRoot(path: string, now: number): boolean {
  const dir = lstatSync(path);
  if (!dir.isDirectory()) return false;
  const markerPath = join(path, TempRootMarker);
  const marker = lstatSync(markerPath);
  if (!marker.isFile() || readFileSync(markerPath, 'utf8') !== TempRootMarkerText) return false;
  return now - Math.max(dir.mtimeMs, marker.mtimeMs) > StaleTempRootAgeMs;
}

/** Junctions und Verknüpfungen darin werden entfernt, nicht verfolgt. Gesperrte Dateien: mehrere Versuche. */
function removeTree(path: string): void {
  rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** @returns Namen der entfernten Reste früherer Läufe. */
export function removeStaleTempRoots(base: string, now: number = Date.now()): string[] {
  const removed: string[] = [];
  let names: string[];
  try {
    names = readdirSync(base);
  } catch {
    return removed;
  }
  for (const name of names) {
    if (!RootName.test(name)) continue;
    const path = join(base, name);
    try {
      if (!isStaleRoot(path, now)) continue;
      removeTree(path);
      removed.push(name);
    } catch {
      // Ohne Markierung, gesperrt oder schon weg: liegen lassen.
    }
  }
  return removed;
}

export interface TempRoot {
  readonly path: string;
  /** Stellt die Umgebung wieder her und löscht genau diesen Ordner; ein Fehlschlag lässt den Lauf grün. */
  release(): void;
}

export function createTempRoot(base: string = tmpdir()): TempRoot {
  removeStaleTempRoots(base);
  const path = mkdtempSync(join(base, TempRootPrefix));
  writeFileSync(join(path, TempRootMarker), TempRootMarkerText, 'utf8');
  const previous = Variables.map((name) => [name, process.env[name]] as const);
  for (const name of Variables) process.env[name] = path;
  const heartbeat = setInterval(() => {
    try {
      const now = new Date();
      utimesSync(join(path, TempRootMarker), now, now);
    } catch {
      // Ordner schon weg.
    }
  }, TempRootHeartbeatMs);
  heartbeat.unref();
  return {
    path,
    release() {
      clearInterval(heartbeat);
      for (const [name, value] of previous) {
        if (value === undefined) Reflect.deleteProperty(process.env, name);
        else process.env[name] = value;
      }
      try {
        removeTree(path);
      } catch (cause) {
        process.stderr.write(
          `Temp-Ordner des Testlaufs blieb liegen: ${path} (${String(cause)})\n`,
        );
      }
    },
  };
}

/** `globalSetup` für Vitest; der Rückgabewert läuft am Ende, auch nach fehlgeschlagenen Tests. */
export default function setup(): () => void {
  const root = createTempRoot();
  return () => {
    root.release();
  };
}
