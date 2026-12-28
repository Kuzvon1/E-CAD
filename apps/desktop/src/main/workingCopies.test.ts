import { mkdirSync, mkdtempSync, existsSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LogContext, Logger } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { cleanupOrphanedWorkingCopies, createRecoveryOffers } from './workingCopies';

const DAY = 86_400_000;

function memoryLogger() {
  const records: { level: string; message: string; context?: LogContext }[] = [];
  const push = (level: string) => (message: string, context?: LogContext) => {
    records.push({ level, message, ...(context === undefined ? {} : { context }) });
  };
  const logger: Logger = {
    debug: push('debug'),
    info: push('info'),
    warn: push('warn'),
    error: push('error'),
    child: () => logger,
  };
  return { logger, records };
}

function makeEntry(dir: string, name: string, ageMs: number, now: number): string {
  const path = join(dir, name);
  writeFileSync(path, 'x');
  const t = (now - ageMs) / 1000;
  utimesSync(path, t, t);
  return path;
}

describe('cleanupOrphanedWorkingCopies', () => {
  it('entfernt Einträge älter als 14 Tage, behält jüngere und protokolliert', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-wc-'));
    const now = Date.now();
    const old = makeEntry(dir, 'alt.work.ecad', 15 * DAY, now);
    const young = makeEntry(dir, 'jung.work.ecad', 2 * DAY, now);
    const { logger, records } = memoryLogger();
    const removed = cleanupOrphanedWorkingCopies({ workDir: dir, logger, now: () => now });
    expect(removed).toBe(1);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(young)).toBe(true);
    const found = records.find((r) => r.message === 'orphaned working copies found');
    expect(found?.context).toMatchObject({ count: 2 });
    expect(records.some((r) => r.message === 'removed expired orphaned working copy')).toBe(true);
  });

  it('bewertet je Sitzung: alte Hauptdatei mit jungem WAL bleibt komplett erhalten', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-wc-'));
    const now = Date.now();
    const main = makeEntry(dir, 'aaaa-1111.sqlite', 20 * DAY, now);
    const wal = makeEntry(dir, 'aaaa-1111.sqlite-wal', 1 * DAY, now);
    const { logger, records } = memoryLogger();
    expect(cleanupOrphanedWorkingCopies({ workDir: dir, logger, now: () => now })).toBe(0);
    expect(existsSync(main)).toBe(true);
    expect(existsSync(wal)).toBe(true);
    const found = records.find((r) => r.message === 'orphaned working copies found');
    expect(found?.context).toMatchObject({ count: 1, files: 2 });
  });

  it('entfernt eine komplett alte Sitzungsgruppe vollständig, andere Sitzungen bleiben', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-wc-'));
    const now = Date.now();
    const files = [
      'bbbb-2222.sqlite',
      'bbbb-2222.sqlite-wal',
      'bbbb-2222.sqlite-shm',
      'bbbb-2222.sqlite.src1',
    ].map((n, i) => makeEntry(dir, n, (16 + i) * DAY, now));
    const other = makeEntry(dir, 'cccc-3333.sqlite', 3 * DAY, now);
    const { logger } = memoryLogger();
    expect(cleanupOrphanedWorkingCopies({ workDir: dir, logger, now: () => now })).toBe(4);
    for (const f of files) expect(existsSync(f)).toBe(false);
    expect(existsSync(other)).toBe(true);
  });

  it('räumt die Begleitdatei mit der Arbeitskopie weg (ADR 0073)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-wc-'));
    const now = Date.now();
    const files = ['dddd-4444.session.json', 'dddd-4444.sqlite', 'dddd-4444.session.json.tmp'].map(
      (n) => makeEntry(dir, n, 20 * DAY, now),
    );
    const { logger } = memoryLogger();
    expect(cleanupOrphanedWorkingCopies({ workDir: dir, logger, now: () => now })).toBe(3);
    for (const f of files) expect(existsSync(f)).toBe(false);
  });

  it('legt fehlendes Verzeichnis an und protokolliert nichts bei leerem Verzeichnis', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ecad-wc-')), 'working');
    const { logger, records } = memoryLogger();
    expect(cleanupOrphanedWorkingCopies({ workDir: dir, logger })).toBe(0);
    expect(existsSync(dir)).toBe(true);
    expect(records).toEqual([]);
  });

  it('entfernt auch alte Verzeichnisse rekursiv', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-wc-'));
    const now = Date.now();
    const sub = join(dir, 'sub');
    mkdirSync(sub);
    writeFileSync(join(sub, 'f'), 'x');
    const t = (now - 20 * DAY) / 1000;
    utimesSync(sub, t, t);
    const { logger } = memoryLogger();
    expect(cleanupOrphanedWorkingCopies({ workDir: dir, logger, now: () => now })).toBe(1);
    expect(existsSync(sub)).toBe(false);
  });
});

describe('wiederherstellbare Arbeitskopien (ADR 0073, Nachtrag)', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecad-wc-'));
    const clock = { now: Date.now() };
    const { logger } = memoryLogger();
    const offers = createRecoveryOffers({ workDir: dir, logger, now: () => clock.now });
    const clean = (recoverable: ReadonlySet<string> | null, candidates?: ReadonlySet<string>) =>
      cleanupOrphanedWorkingCopies({
        workDir: dir,
        logger,
        now: () => clock.now,
        recoverable,
        ...(candidates === undefined ? {} : { candidates }),
      });
    return { dir, clock, offers, clean };
  };

  it('nie angeboten: bleibt; saubere Kopie verfällt nach 14 Tagen', () => {
    const t = setup();
    const dirty = makeEntry(t.dir, 'aaaa.sqlite', 90 * DAY, t.clock.now);
    const saved = makeEntry(t.dir, 'bbbb.sqlite', 15 * DAY, t.clock.now);
    expect(t.clean(new Set(['aaaa']))).toBe(1);
    expect(existsSync(dirty)).toBe(true);
    expect(existsSync(saved)).toBe(false);
  });

  it('14 Tage nach dem ersten „Später“ entfernt, samt Vermerk', () => {
    const t = setup();
    const copy = makeEntry(t.dir, 'aaaa.sqlite', 90 * DAY, t.clock.now);
    t.offers.noteLater('aaaa');
    t.clock.now += 14 * DAY;
    t.offers.noteLater('aaaa');
    expect(t.offers.isExpired('aaaa')).toBe(false);
    expect(t.clean(new Set(['aaaa']))).toBe(0);
    t.clock.now += 1;
    expect(t.offers.isExpired('aaaa')).toBe(true);
    expect(t.clean(new Set(['aaaa']))).toBe(2);
    expect(existsSync(copy)).toBe(false);
  });

  it('unbekannte Liste: keine Kopie löschen; nur Sitzungen vom Start anfassen', () => {
    const t = setup();
    const copy = makeEntry(t.dir, 'aaaa.sqlite', 90 * DAY, t.clock.now);
    const other = makeEntry(t.dir, 'bbbb.sqlite', 90 * DAY, t.clock.now);
    makeEntry(t.dir, 'cccc.offered.json', 0, t.clock.now);
    expect(t.clean(null)).toBe(1);
    expect(existsSync(copy)).toBe(true);
    expect(t.clean(new Set(), new Set(['aaaa']))).toBe(1);
    expect(existsSync(other)).toBe(true);
  });
});
