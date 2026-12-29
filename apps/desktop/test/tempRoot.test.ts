import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTempRoot,
  removeStaleTempRoots,
  StaleTempRootAgeMs,
  TempRootHeartbeatMs,
  TempRootMarker,
  TempRootMarkerText,
  TempRootPrefix,
} from '../../../test/tempRoot';

const bases: string[] = [];
function base(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-temproot-'));
  bases.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of bases.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Legt einen Ordner an; `ageMs` setzt die Änderungszeit von Ordner und Markierung zurück. */
function folder(parent: string, name: string, marker: string | null, ageMs: number): string {
  const path = join(parent, name);
  mkdirSync(path);
  writeFileSync(join(path, 'inhalt.txt'), 'x');
  if (marker !== null) writeFileSync(join(path, TempRootMarker), marker);
  const then = new Date(Date.now() - ageMs);
  if (marker !== null) utimesSync(join(path, TempRootMarker), then, then);
  utimesSync(path, then, then);
  return path;
}

const old = StaleTempRootAgeMs + 60_000;

describe('Temp-Ordner der Testläufe (M13)', () => {
  it('der Lauf selbst arbeitet in einem markierten Ordner', () => {
    expect(basename(tmpdir())).toMatch(/^ecad-tests-[A-Za-z0-9]{6}$/);
    expect(readFileSync(join(tmpdir(), TempRootMarker), 'utf8')).toBe(TempRootMarkerText);
  });

  it('entfernt nur Reste mit passendem Namen, Markierung und Alter über 24 Stunden', () => {
    const dir = base();
    const stale = folder(dir, `${TempRootPrefix}aaaaaa`, TempRootMarkerText, old);
    const keep = [
      folder(dir, 'ecad-fremd', TempRootMarkerText, old),
      folder(dir, `${TempRootPrefix}ohneMk`, null, old),
      folder(dir, `${TempRootPrefix}fremdM`, 'etwas anderes', old),
      folder(dir, `${TempRootPrefix}frisch`, TempRootMarkerText, 0),
      folder(dir, `${TempRootPrefix}langer-name`, TempRootMarkerText, old),
      folder(dir, 'ecad-e2e-abcdef', TempRootMarkerText, old),
    ];
    expect(removeStaleTempRoots(dir)).toEqual([basename(stale)]);
    expect(existsSync(stale)).toBe(false);
    for (const path of keep) expect(existsSync(join(path, 'inhalt.txt')), path).toBe(true);
  });

  it('folgt beim Löschen keiner Junction nach außen', () => {
    const dir = base();
    const foreign = folder(base(), 'fremd', null, 0);
    const stale = folder(dir, `${TempRootPrefix}bbbbbb`, TempRootMarkerText, old);
    symlinkSync(foreign, join(stale, 'link'), 'junction');
    const then = new Date(Date.now() - old);
    utimesSync(stale, then, then);
    expect(removeStaleTempRoots(dir)).toEqual([basename(stale)]);
    expect(existsSync(join(foreign, 'inhalt.txt'))).toBe(true);
  });

  it('lenkt TEMP um und löscht am Ende genau den eigenen Ordner', () => {
    const dir = base();
    const neighbour = folder(dir, `${TempRootPrefix}parall`, TempRootMarkerText, 0);
    const before = tmpdir();
    const root = createTempRoot(dir);
    expect(tmpdir()).toBe(root.path);
    mkdtempSync(join(tmpdir(), 'ecad-e2e-'));
    root.release();
    expect(tmpdir()).toBe(before);
    expect(existsSync(root.path)).toBe(false);
    expect(existsSync(neighbour)).toBe(true);
  });

  it('ein länger als 24 Stunden laufender Lauf behält seinen Ordner (M13 N4)', () => {
    vi.useFakeTimers();
    const dir = base();
    const root = createTempRoot(dir);
    try {
      const then = new Date(Date.now() - old);
      utimesSync(join(root.path, TempRootMarker), then, then);
      utimesSync(root.path, then, then);
      vi.advanceTimersByTime(TempRootHeartbeatMs);
      expect(removeStaleTempRoots(dir)).toEqual([]);
      expect(existsSync(root.path)).toBe(true);
    } finally {
      root.release();
      vi.useRealTimers();
    }
  });
});
