import {
  LogLevels,
  type LogContext,
  type LogLevel,
  type LogRecord,
  type Logger,
} from '@ecad/core/contracts';

/** Ziel für Logeinträge (Datei, Konsole, Speicher in Tests). */
export interface LogSink {
  write(record: LogRecord): void;
}

const levelRank: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 };

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && (LogLevels as readonly string[]).includes(value);
}

/** Standard `info`, im Dev-Modus `debug`; `ECAD_LOG_LEVEL` überschreibt beides. */
export function resolveLogLevel(envValue: string | undefined, isDev: boolean): LogLevel {
  const normalized = envValue?.trim().toLowerCase();
  if (isLogLevel(normalized)) return normalized;
  return isDev ? 'debug' : 'info';
}

export interface CreateLoggerOptions {
  readonly sink: LogSink;
  readonly minLevel: LogLevel;
  readonly scope: string;
  readonly clock?: () => Date;
}

/** Erzeugt einen Logger gemäß Contract `Logger`; `child(scope)` ersetzt den Bereich. */
export function createLogger(options: CreateLoggerOptions): Logger {
  const { sink, minLevel, scope } = options;
  const clock = options.clock ?? (() => new Date());
  const emit = (level: LogLevel, message: string, context?: LogContext): void => {
    if (levelRank[level] < levelRank[minLevel]) return;
    const record: LogRecord = {
      time: clock().toISOString(),
      level,
      scope,
      message,
      ...(context === undefined ? {} : { context }),
    };
    try {
      sink.write(record);
    } catch {
      // Logging darf die App nie zum Absturz bringen.
    }
  };
  return {
    debug: (message, context) => {
      emit('debug', message, context);
    },
    info: (message, context) => {
      emit('info', message, context);
    },
    warn: (message, context) => {
      emit('warn', message, context);
    },
    error: (message, context) => {
      emit('error', message, context);
    },
    child: (childScope) => createLogger({ ...options, scope: childScope }),
  };
}

/** Serialisiert einen Eintrag als eine JSON-Zeile (ohne Zeilenumbruch am Ende). */
export function serializeRecord(record: LogRecord): string {
  const replacer = (_key: string, value: unknown): unknown => {
    if (value instanceof Error) {
      return { name: value.name, message: value.message, stack: value.stack };
    }
    if (typeof value === 'bigint') return value.toString();
    return value;
  };
  try {
    return JSON.stringify(record, replacer);
  } catch {
    return JSON.stringify({
      time: record.time,
      level: record.level,
      scope: record.scope,
      message: record.message,
      context: { unserializable: true },
    });
  }
}

/** Sink, der mehrere Sinks bedient. */
export function combineSinks(...sinks: readonly LogSink[]): LogSink {
  return {
    write(record) {
      for (const sink of sinks) sink.write(record);
    },
  };
}

/** Sink für Tests: sammelt Einträge im Speicher. */
export function createMemorySink(): LogSink & { readonly records: LogRecord[] } {
  const records: LogRecord[] = [];
  return {
    records,
    write(record) {
      records.push(record);
    },
  };
}
