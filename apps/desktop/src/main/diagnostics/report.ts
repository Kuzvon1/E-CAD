/**
 * Diagnosepaket nach Positivliste (ADR 0074, `DiagnosticsReport`). Aus dem Protokoll kommt nur, was nachweislich
 * aus dem Programm stammt: bekannte Meldungen, Bereich, Fehlercode und Stapel als Funktionsname, Zeile, Spalte.
 * Kontexte, Pfade, Namen und Texte bleiben draußen.
 */
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  DiagnosticsLimits,
  ErrorCodes,
  LogLevels,
  type DiagnosticsLogEntry,
  type DiagnosticsReport,
  type DocumentSnapshot,
} from '@ecad/core/contracts';
import { KnownLogMessages } from './logMessages';

const Time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const Scope = /^[a-z][a-z0-9.-]{0,31}$/;
const FunctionName =
  /^(?:async )?(?:new )?[A-Za-z_$#<][A-Za-z0-9_$#<>]*(?:\.[A-Za-z_$#<][A-Za-z0-9_$#<>]*)*(?: \[as [A-Za-z0-9_$]+\])?$/;
/** Je Datei nur das Ende; mehr braucht die Höchstzahl der Einträge nicht. */
const MaxBytesPerFile = 2 * 1024 * 1024;

const known: ReadonlySet<string> = new Set(KnownLogMessages);

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Kopf eines Stapels vor der Meldung: nur Fehlername, ggf. mit Code. */
const StackHead = /^[A-Za-z_$][\w$]*(?: \[[\w$]+\])?: $/;
/** Kopf ohne Meldung. */
const BareHead = /^[A-Za-z_$][\w$]*(?: \[[\w$]+\])?:?$/;
/** Nur Zeilen aus den eigenen Bündeldateien (`out/main`, `out/preload`, auch im Archiv). */
const OwnFrame =
  /^\s+at (?:([^()]+?) \()?.*[\\/]out[\\/](?:main|preload)[\\/](?:chunks[\\/])?[\w.-]+\.c?js:(\d+):(\d+)\)?$/;

/**
 * Stapel hinter der Meldung, oder `null`, wenn sie sich nicht sicher abtrennen lässt (etwa nachträglich
 * geändert): Dann könnte der alte Text als Stapelzeile gelten.
 */
function framePart(stack: string, message: string): string | null {
  if (message === '') {
    return BareHead.test(stack.split('\n', 1)[0] ?? '') ? stack : null;
  }
  const at = stack.indexOf(message);
  if (at < 0 || !StackHead.test(stack.slice(0, at))) return null;
  const rest = stack.slice(at + message.length);
  return rest === '' || rest.startsWith('\n') ? rest : null;
}

/** Nur Funktionsname, Zeile und Spalte; die Fehlermeldung selbst wird vorher abgetrennt. */
export function stackFrames(stack: string, message: string): string[] {
  const frames: string[] = [];
  for (const line of framePart(stack, message)?.split('\n') ?? []) {
    const match = OwnFrame.exec(line.trimEnd());
    if (match === null) continue;
    const [, name, row = '', column = ''] = match;
    const safeName = name !== undefined && FunctionName.test(name) ? name : '<anonymous>';
    frames.push(`${safeName}:${row}:${column}`);
    if (frames.length === DiagnosticsLimits.maxFrames) break;
  }
  return frames;
}

/** Ein Protokolleintrag nach Positivliste oder `null`, wenn die Zeile keiner ist. */
export function toLogEntry(line: string): DiagnosticsLogEntry | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = record(JSON.parse(line));
  } catch {
    return null;
  }
  const { time, level, scope, message } = parsed;
  if (typeof time !== 'string' || !Time.test(time)) return null;
  if (typeof level !== 'string' || !(LogLevels as readonly string[]).includes(level)) return null;
  const safeScope = typeof scope === 'string' && Scope.test(scope) ? scope : 'other';
  const safeMessage =
    safeScope === 'renderer'
      ? 'renderer'
      : typeof message === 'string' && known.has(message)
        ? message
        : 'other';
  const entry: DiagnosticsLogEntry = { time, level, scope: safeScope, message: safeMessage };
  // Kontext des Renderers ist fremder Inhalt: auch Code und Stapel bleiben draußen.
  if (safeScope === 'renderer') return entry;
  const context = record(parsed['context']);
  const cause = record(context['cause']);
  const code = [context['code'], cause['code']].find(
    (value): value is string =>
      typeof value === 'string' && (ErrorCodes as readonly string[]).includes(value),
  );
  const stack = cause['stack'];
  const frames =
    typeof stack === 'string'
      ? stackFrames(stack, typeof cause['message'] === 'string' ? cause['message'] : '')
      : [];
  return {
    ...entry,
    ...(code === undefined ? {} : { code }),
    ...(frames.length > 0 ? { frames } : {}),
  };
}

function tail(path: string): string {
  const size = statSync(path).size;
  if (size <= MaxBytesPerFile) return readFileSync(path, 'utf8');
  const buffer = Buffer.alloc(MaxBytesPerFile);
  const handle = openSync(path, 'r');
  try {
    readSync(handle, buffer, 0, buffer.length, size - buffer.length);
  } finally {
    closeSync(handle);
  }
  return buffer.toString('utf8');
}

/** Die jüngsten Einträge, älteste zuerst. */
export function readLogEntries(
  logDir: string,
  max: number = DiagnosticsLimits.maxLogEntries,
): DiagnosticsLogEntry[] {
  let names: string[];
  try {
    names = readdirSync(logDir).filter((name) => /^ecad-\d{4}-\d{2}-\d{2}\.log$/.test(name));
  } catch {
    return [];
  }
  let entries: DiagnosticsLogEntry[] = [];
  for (const name of names.sort().reverse()) {
    if (entries.length >= max) break;
    let text: string;
    try {
      text = tail(join(logDir, name));
    } catch {
      continue;
    }
    const found = text
      .split('\n')
      .map(toLogEntry)
      .filter((entry) => entry !== null);
    entries = [...found, ...entries];
  }
  return entries.slice(-max);
}

/** Nur Zahlen: Seiten, Objekte (alle übrigen Einträge des Dokuments) und Betriebsmittel. */
export function countProject(
  snapshot: DocumentSnapshot,
): NonNullable<DiagnosticsReport['project']> {
  let objects = 0;
  for (const [key, value] of Object.entries(snapshot)) {
    if (key !== 'pages' && Array.isArray(value)) objects += value.length;
  }
  return { pages: snapshot.pages.length, objects, devices: snapshot.devices.length };
}

export type DiagnosticsInput = Omit<DiagnosticsReport, 'format' | 'formatVersion'>;

/** Setzt das Paket Feld für Feld zusammen, damit nichts Zusätzliches mitläuft. */
export function buildDiagnosticsReport(input: DiagnosticsInput): DiagnosticsReport {
  const { app, system, project } = input;
  return {
    format: 'ecad-studio.diagnostics',
    formatVersion: 1,
    createdAt: input.createdAt,
    app: { version: app.version, packaged: app.packaged, language: app.language },
    system: {
      platform: system.platform,
      release: system.release,
      arch: system.arch,
      electron: system.electron,
      chromium: system.chromium,
      memoryMb: system.memoryMb,
      displays: system.displays.map(({ width, height, scaleFactor }) => ({
        width,
        height,
        scaleFactor,
      })),
      gpu: Object.fromEntries(
        Object.entries(system.gpu).filter(([, value]) => typeof value === 'string'),
      ),
    },
    project:
      project === null
        ? null
        : { pages: project.pages, objects: project.objects, devices: project.devices },
    crashDumps: input.crashDumps.map(({ time, bytes }) => ({ time, bytes })),
    log: input.log,
  };
}
