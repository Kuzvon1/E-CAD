import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildEmptySnapshot } from '@ecad/core/test-support';
import { afterAll, describe, expect, it } from 'vitest';
import { createFileSink } from '../logging/fileLogger';
import { createLogger } from '../logging/logger';
import {
  buildDiagnosticsReport,
  countProject,
  readLogEntries,
  stackFrames,
  toLogEntry,
} from './report';
import { KnownLogMessages } from './logMessages';

const dir = mkdtempSync(join(tmpdir(), 'ecad-diag-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Auffällige Namen, die nirgends im Paket stehen dürfen. */
const Secrets = [
  'Zitronenanlage',
  'Quittenpfad',
  'Mirabellenbenutzer',
  'Stachelbeertext',
  'Hagebutte',
];

describe('Diagnosepaket', () => {
  it('enthält keine Namen aus Projekt, Pfad, Anwender, Text und Fehlermeldung', () => {
    const logger = createLogger({
      sink: createFileSink({ dir }),
      minLevel: 'debug',
      scope: 'main',
    });
    const error = new Error(`Hagebutte kaputt\n    at Stachelbeertext (C:\\Quittenpfad\\x.js:1:2)`);
    error.stack = `Error: ${error.message}\n    at open (C:\\Quittenpfad\\out\\main\\index.js:1:2)`;
    Object.assign(error, { code: 'Zitronenanlage' });
    logger.error('open failed', {
      filePath: 'C:\\Users\\Mirabellenbenutzer\\Quittenpfad\\Zitronenanlage.ecad',
      error: 'Hagebutte',
      cause: error,
    });
    logger.warn('project action failed', {
      code: 'FILE_NOT_FOUND',
      params: { path: 'C:\\Quittenpfad' },
      detail: 'Stachelbeertext',
    });
    logger.info('Zitronenanlage geöffnet');
    logger.child('renderer').error('Stachelbeertext', {
      code: 'FILE_NOT_FOUND',
      cause: { stack: 'Error\n    at Hagebutte (a.js:1:1)' },
    });
    logger.child('Mirabellenbenutzer/x').info('open failed');

    const report = buildDiagnosticsReport({
      createdAt: '2026-12-28T00:00:00.000Z',
      app: { version: '1', packaged: false, language: 'de' },
      system: {
        platform: 'win32',
        release: '10',
        arch: 'x64',
        electron: '1',
        chromium: '1',
        memoryMb: 1,
        displays: [{ width: 1, height: 1, scaleFactor: 1, label: 'Hagebutte' } as never],
        gpu: { '2d_canvas': 'enabled' },
      },
      project: countProject(buildEmptySnapshot({ sessionId: 'Zitronenanlage' })),
      crashDumps: [{ time: 't', bytes: 1, path: 'C:\\Quittenpfad' } as never],
      log: readLogEntries(dir),
    });
    const text = JSON.stringify(report);
    for (const secret of Secrets) expect(text).not.toContain(secret);
    expect(report.log.map((entry) => [entry.scope, entry.message, entry.code])).toEqual([
      ['main', 'open failed', undefined],
      ['main', 'project action failed', 'FILE_NOT_FOUND'],
      ['main', 'other', undefined],
      ['renderer', 'renderer', undefined],
      ['other', 'open failed', undefined],
    ]);
    expect(report.log[0]?.frames?.length).toBeGreaterThan(0);
    expect(report.log[3]?.frames).toBeUndefined();
    expect(report.project).toEqual({ pages: 0, objects: expect.any(Number) as number, devices: 0 });
  });

  it('Stapel nur mit Funktionsname, Zeile und Spalte, nur aus eigenen Bündeln', () => {
    const stack = [
      'Error: at geheim (C:\\a\\out\\main\\x.js:9:9)',
      '    at ProjectController.open (file:///C:/Quittenpfad/out/main/index.js:10:5)',
      '    at async Promise.all (index 0)',
      '    at C:\\Program Files (x86)\\E\\resources\\app.asar\\out\\main\\chunks\\a-1.js:3:4',
      '    at eval Zitronen Anlage (/q/out/preload/index.cjs:1:1)',
      '    at Fremd.ding (C:\\Quittenpfad\\plugin.js:1:1)',
      '    at node:internal/process:1:1',
    ].join('\n');
    expect(stackFrames(stack, 'at geheim (C:\\a\\out\\main\\x.js:9:9)')).toEqual([
      'ProjectController.open:10:5',
      '<anonymous>:3:4',
      '<anonymous>:1:1',
    ]);
  });

  it('nachträglich geänderte Meldung: keine Rahmen (Review M12 N5)', () => {
    const error = new Error('Liste\n    at Kunde.Mueller (Halle Nord:7:7)');
    const stack = String(error.stack);
    error.message = 'anders';
    expect(stackFrames(stack, error.message)).toEqual([]);
    expect(stackFrames(stack, '')).toEqual([]);
    // Auch eine neue Meldung, die nur ein Teil der alten ist, trennt nicht sicher.
    expect(stackFrames(stack, 'Liste')).not.toContain('Kunde.Mueller:7:7');
    const own = 'Error: Liste\n    at Kunde.Mueller (C:\\x\\out\\main\\i.js:7:7)\nEnde';
    for (const changed of ['anders', '', 'ist', 'Lis']) {
      expect(stackFrames(own, changed), changed).toEqual([]);
    }
  });

  it('verwirft kaputte Zeilen und begrenzt die Zahl', () => {
    for (const line of ['', 'x', '[]', '{"time":"Hagebutte","level":"info"}']) {
      expect(toLogEntry(line)).toBeNull();
    }
    expect(readLogEntries(dir, 2)).toHaveLength(2);
    expect(readLogEntries(join(dir, 'fehlt'))).toEqual([]);
  });

  it('jede Meldung aus Main und db steht in der Positivliste', () => {
    const found = new Set<string>();
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (path.endsWith('.ts') && !path.endsWith('.test.ts')) {
          const calls = readFileSync(path, 'utf8').matchAll(
            /(?:logger|log|Logger)(?:\??\.child\('[^']*'\))?\??\.(?:debug|info|warn|error)\(\s*(['`])((?:(?!\1)[^\\\n]|\\.)*)\1/g,
          );
          for (const [, quote, message = ''] of calls) {
            // Zusammengesetzte Meldungen dürfte die Liste nicht erkennen.
            expect(quote === '`' && message.includes('${'), path).toBe(false);
            found.add(message.replaceAll("\\'", "'"));
          }
        }
      }
    };
    walk(resolve(import.meta.dirname, '..'));
    walk(resolve(import.meta.dirname, '../../../../../packages/db/src'));
    expect(found.size).toBeGreaterThan(100);
    expect([...found].filter((message) => !KnownLogMessages.includes(message))).toEqual([]);
  });
});
