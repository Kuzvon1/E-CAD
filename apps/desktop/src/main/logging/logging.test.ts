import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IpcLimits, type LogRecord } from '@ecad/core/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createFileSink, logFileName, pruneLogFiles } from './fileLogger';
import { createLogger, createMemorySink, resolveLogLevel, serializeRecord } from './logger';
import { createRendererLogForwarder } from './rendererLog';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecad-log-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const fixedClock = () => new Date('2026-12-18T10:00:00.000Z');

describe('createLogger', () => {
  it('schreibt Einträge mit Zeit, Level, Scope und Kontext', () => {
    const sink = createMemorySink();
    const logger = createLogger({ sink, minLevel: 'debug', scope: 'main', clock: fixedClock });
    logger.info('hello', { a: 1 });
    logger.child('db.migrations').warn('x');
    expect(sink.records).toEqual([
      {
        time: '2026-12-18T10:00:00.000Z',
        level: 'info',
        scope: 'main',
        message: 'hello',
        context: { a: 1 },
      },
      { time: '2026-12-18T10:00:00.000Z', level: 'warn', scope: 'db.migrations', message: 'x' },
    ]);
  });

  it('filtert nach Level', () => {
    const sink = createMemorySink();
    const logger = createLogger({ sink, minLevel: 'warn', scope: 's' });
    logger.debug('a');
    logger.info('b');
    logger.warn('c');
    logger.error('d');
    expect(sink.records.map((r) => r.message)).toEqual(['c', 'd']);
  });

  it('wirft nie, auch wenn der Sink wirft', () => {
    const logger = createLogger({
      sink: {
        write: () => {
          throw new Error('disk full');
        },
      },
      minLevel: 'debug',
      scope: 's',
    });
    expect(() => {
      logger.error('x');
    }).not.toThrow();
  });
});

describe('resolveLogLevel', () => {
  it('Standard info, Dev debug, Umgebungsvariable gewinnt', () => {
    expect(resolveLogLevel(undefined, false)).toBe('info');
    expect(resolveLogLevel(undefined, true)).toBe('debug');
    expect(resolveLogLevel('WARN', true)).toBe('warn');
    expect(resolveLogLevel('quatsch', false)).toBe('info');
  });
});

describe('serializeRecord', () => {
  const base: LogRecord = { time: 't', level: 'error', scope: 's', message: 'm' };
  it('serialisiert Errors, BigInt und fängt Zirkelbezüge ab', () => {
    const parsed = JSON.parse(
      serializeRecord({ ...base, context: { e: new Error('boom'), n: 5n } }),
    ) as {
      context: { e: { message: string }; n: string };
    };
    expect(parsed.context.e.message).toBe('boom');
    expect(parsed.context.n).toBe('5');
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    const fallback = JSON.parse(serializeRecord({ ...base, context: circular })) as {
      context: object;
    };
    expect(fallback.context).toEqual({ unserializable: true });
  });
});

describe('createFileSink', () => {
  it('schreibt JSON Lines in ecad-YYYY-MM-DD.log und rotiert tageweise', () => {
    const dir = tempDir();
    const sink = createFileSink({ dir, maxFiles: 14 });
    const logger = createLogger({ sink, minLevel: 'debug', scope: 'main', clock: fixedClock });
    logger.info('eins');
    logger.info('zwei');
    createLogger({
      sink,
      minLevel: 'debug',
      scope: 'main',
      clock: () => new Date('2026-12-19T00:00:01.000Z'),
    }).info('drei');
    expect(readdirSync(dir).sort()).toEqual(['ecad-2026-12-18.log', 'ecad-2026-12-19.log']);
    const lines = readFileSync(join(dir, 'ecad-2026-12-18.log'), 'utf8').trim().split('\n');
    expect(lines.map((l) => (JSON.parse(l) as { message: string }).message)).toEqual([
      'eins',
      'zwei',
    ]);
  });

  it('behält nur maxFiles Dateien und löscht fremde Dateien nicht', () => {
    const dir = tempDir();
    for (let day = 1; day <= 20; day++) {
      writeFileSync(join(dir, `ecad-2026-11-${String(day).padStart(2, '0')}.log`), '');
    }
    writeFileSync(join(dir, 'notes.txt'), '');
    const deleted = pruneLogFiles(dir, 14);
    expect(deleted).toHaveLength(6);
    expect(deleted[0]).toBe('ecad-2026-11-01.log');
    expect(readdirSync(dir)).toHaveLength(15);
    expect(readdirSync(dir)).toContain('notes.txt');
  });

  it('logFileName nutzt das UTC-Datum', () => {
    expect(logFileName('2026-12-18T23:59:59.000Z')).toBe('ecad-2026-12-18.log');
  });
});

describe('createRendererLogForwarder', () => {
  it('loggt mit Scope renderer und begrenzt die Rate', () => {
    const sink = createMemorySink();
    const logger = createLogger({ sink, minLevel: 'debug', scope: 'main' });
    let now = 1000;
    const forward = createRendererLogForwarder(logger, () => now);
    for (let i = 0; i < IpcLimits.logRatePerSecond + 10; i++)
      forward({ level: 'info', message: `m${String(i)}` });
    expect(sink.records.filter((r) => r.scope === 'renderer')).toHaveLength(
      IpcLimits.logRatePerSecond,
    );
    now = 2500;
    forward({ level: 'error', message: 'later' });
    const warn = sink.records.find((r) => r.message === 'renderer log rate limit exceeded');
    expect(warn?.context).toEqual({ dropped: 10 });
    expect(sink.records.at(-1)).toMatchObject({
      scope: 'renderer',
      level: 'error',
      message: 'later',
    });
  });
});
