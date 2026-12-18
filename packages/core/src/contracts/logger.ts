/**
 * Logger-Schnittstelle. Pakete bekommen einen Logger injiziert und kennen keine Logging-Bibliothek.
 * Die Implementierung (Datei, Konsole, Weiterleitung aus dem Renderer) liegt in apps/desktop.
 *
 * Regeln:
 * - Nachrichten englisch, kurz, ohne Interpolation; variable Teile in `context`.
 * - Kein Logging von Projektinhalten in großem Umfang, keine Secrets.
 * - Dateipfade dürfen geloggt werden (lokale App, Diagnose).
 */
export const LogLevels = ['debug', 'info', 'warn', 'error'] as const;

export type LogLevel = (typeof LogLevels)[number];

/** Strukturierter Kontext; Werte müssen JSON-serialisierbar sein. */
export type LogContext = Readonly<Record<string, unknown>>;

export interface Logger {
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
  /** Liefert einen Logger mit festem Bereich, z. B. `logger.child('db.migrations')`. */
  child(scope: string): Logger;
}

/** Ein Logeintrag, wie er in die Logdatei geschrieben wird (JSON Lines). */
export interface LogRecord {
  /** ISO-8601-Zeitstempel (UTC). */
  readonly time: string;
  readonly level: LogLevel;
  /** Herkunft: 'main', 'renderer', 'db', … bzw. Kind-Bereich 'db.migrations'. */
  readonly scope: string;
  readonly message: string;
  readonly context?: LogContext;
}
