import { appendFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { LogRecord } from '@ecad/core/contracts';
import { serializeRecord, type LogSink } from './logger';

const logFilePattern = /^ecad-\d{4}-\d{2}-\d{2}\.log$/;

export interface FileSinkOptions {
  /** Verzeichnis `<userData>/logs`. */
  readonly dir: string;
  /** Anzahl aufbewahrter Logdateien (ADR 0005: 14). */
  readonly maxFiles?: number;
}

/** Dateiname für den (UTC-)Tag eines Eintrags: `ecad-YYYY-MM-DD.log`. */
export function logFileName(time: string): string {
  return `ecad-${time.slice(0, 10)}.log`;
}

/** Löscht die ältesten Logdateien über `maxFiles` hinaus. Gibt gelöschte Namen zurück. */
export function pruneLogFiles(dir: string, maxFiles: number): string[] {
  const names = readdirSync(dir)
    .filter((name) => logFilePattern.test(name))
    .sort();
  const excess = names.slice(0, Math.max(0, names.length - maxFiles));
  for (const name of excess) rmSync(join(dir, name), { force: true });
  return excess;
}

/** JSON-Lines-Sink mit tageweiser Rotation. Schreibfehler werden verschluckt. */
export function createFileSink(options: FileSinkOptions): LogSink {
  const maxFiles = options.maxFiles ?? 14;
  let currentFile: string | null = null;
  return {
    write(record: LogRecord) {
      try {
        const name = logFileName(record.time);
        if (name !== currentFile) {
          mkdirSync(options.dir, { recursive: true });
          currentFile = name;
          pruneLogFiles(options.dir, maxFiles);
        }
        appendFileSync(join(options.dir, name), `${serializeRecord(record)}\n`, 'utf8');
      } catch (cause) {
        process.stderr.write(`log write failed: ${String(cause)}\n`);
      }
    },
  };
}

/** Konsolen-Sink (stderr) für den Dev-Modus. */
export function createConsoleSink(): LogSink {
  return {
    write(record) {
      process.stderr.write(`${serializeRecord(record)}\n`);
    },
  };
}
