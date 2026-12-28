/**
 * Nachrichten AUS der Sandbox prüfen (Contract plugin.ts). Jede gilt als feindlich. `params` prüft erst die
 * Auswertung; hier nur Größe und Gestalt. Beides wird am TEXT geprüft, bevor etwas geparst wird: Parsen und
 * Weiterreichen kosten je nach Gestalt das Hundertfache (1,3 Mio. leere Listen: rund 600 ms in Main).
 */
import { ecadError, err, ok } from '@ecad/core';
import {
  PluginLimits,
  PluginMethodPermissions,
  type EcadResult,
  type PluginMethod,
  type PluginSandboxMessage,
  type ValidatePluginSandboxMessage,
} from '@ecad/core/contracts';

/** Fehlertext und Protokollzeile werden gekürzt, nicht abgelehnt. */
export const SandboxTextLimits = { log: 4_000, error: 4_000 } as const;
/**
 * Obergrenzen der Gestalt. Weit über den größten erlaubten Aufrufen: 20 000 Operationen (rund 60 000 Behälter,
 * 200 000 Felder) und eine Tabelle mit 20 000 Zeilen zu 50 Spalten (rund 40 000 Behälter, 1,04 Mio. Werte).
 */
export const SandboxShapeLimits = {
  depth: 32,
  /** Objekte und Listen. */
  containers: 100_000,
  /**
   * Felder aller Objekte, eines einzelnen und VERSCHIEDENE Feldnamen. Teuer beim Parsen sind vor allem viele
   * verschiedene Namen (gemessen bis 400 ms je Nachricht); erlaubt sind höchstens 64 Eigenschaften bzw.
   * Platzhalter je Objekt.
   */
  members: 300_000,
  membersPerObject: 200,
  distinctNames: 1_000,
  /** Werte überhaupt. */
  values: 1_200_000,
} as const;
/** Alles außer den großen Anfragen ist klein (Protokollzeilen und Fehlertexte sind in der Hülle gekürzt). */
export const SandboxSmallMessageBytes = 64 * 1024;
const LargeMethods: ReadonlySet<string> = new Set<PluginMethod>([
  'document.edit',
  'ui.showTable',
  'ui.askForm',
]);

/** So schreibt die Hülle jede Anfrage; nur in dieser Form darf eine Nachricht groß sein. */
const requestHead =
  /^\{"type":"request","id":([1-9]\d{0,15}),"method":"([A-Za-z.]{1,40})","params":/;

export interface RequestHead {
  readonly id: number;
  readonly method: PluginMethod;
}

/** Kennung und Methode einer Anfrage, ohne sie zu parsen: Die Rechte lassen sich vorher prüfen. */
export function peekRequest(raw: string): RequestHead | null {
  const match = requestHead.exec(raw);
  const id = Number(match?.[1]);
  const method = match?.[2] ?? '';
  return Number.isSafeInteger(id) && Object.hasOwn(PluginMethodPermissions, method)
    ? { id, method: method as PluginMethod }
    : null;
}

/** Größe in Bytes und je Methode; `null` = in Ordnung. */
export function checkMessageSize(raw: string, head: RequestHead | null): string | null {
  const max =
    head !== null && LargeMethods.has(head.method)
      ? PluginLimits.maxMessageBytes
      : SandboxSmallMessageBytes;
  return raw.length > max || Buffer.byteLength(raw, 'utf8') > max ? 'message too large' : null;
}

const Quote = 34;
const Backslash = 92;
const Comma = 44;
const Colon = 58;
const OpenBracket = 91;
const OpenBrace = 123;
const CloseBracket = 93;
const CloseBrace = 125;

/** Zählt Tiefe, Behälter, Felder und Werte in einem Durchgang über den Text; `null` = innerhalb der Grenzen. */
export function checkMessageShape(raw: string): string | null {
  const limits = SandboxShapeLimits;
  /** Felder je offenem Behälter; Listen haben keine. */
  const open: number[] = [];
  let containers = 0;
  let members = 0;
  let values = 0;
  const names = new Set<string>();
  let stringStart = 0;
  let stringEnd = 0;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c === Quote) {
      // Zeichenketten überspringen: Das nächste nicht maskierte Anführungszeichen beendet sie.
      let end = raw.indexOf('"', i + 1);
      while (end > 0) {
        let slashes = 0;
        while (raw.charCodeAt(end - 1 - slashes) === Backslash) slashes++;
        if (slashes % 2 === 0) break;
        end = raw.indexOf('"', end + 1);
      }
      if (end < 0) return 'not JSON';
      stringStart = i + 1;
      stringEnd = end;
      i = end;
    } else if (c === OpenBracket || c === OpenBrace) {
      open.push(0);
      if (open.length > limits.depth) return 'too deeply nested';
      if (++containers > limits.containers) return 'too many containers';
    } else if (c === CloseBracket || c === CloseBrace) {
      open.pop();
    } else if (c === Comma) {
      if (++values > limits.values) return 'too many values';
    } else if (c === Colon) {
      const own = (open.pop() ?? 0) + 1;
      open.push(own);
      if (own > limits.membersPerObject || ++members > limits.members) return 'too many fields';
      names.add(raw.slice(stringStart, stringEnd));
      if (names.size > limits.distinctNames) return 'too many field names';
    }
  }
  return null;
}

const invalid = (detail: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason: 'pluginProtocol' }, detail));

const fieldsOf: Readonly<Record<string, readonly string[]>> = {
  ready: ['type', 'commands'],
  request: ['type', 'id', 'method', 'params'],
  runDone: ['type', 'runId', 'error'],
  log: ['type', 'text'],
};

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export const validatePluginSandboxMessage: ValidatePluginSandboxMessage = (
  raw,
): EcadResult<PluginSandboxMessage> => {
  if (typeof raw !== 'string') return invalid('not a string');
  const head = peekRequest(raw);
  const problem = checkMessageSize(raw, head) ?? checkMessageShape(raw);
  if (problem !== null) return invalid(problem);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return invalid('not JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return invalid('not an object');
  }
  const m = parsed as Record<string, unknown>;
  const type = m['type'];
  const fields = typeof type === 'string' && Object.hasOwn(fieldsOf, type) ? fieldsOf[type] : null;
  if (!fields) return invalid('unknown type');
  if (
    Object.keys(m).length !== fields.length ||
    !fields.every((field) => Object.hasOwn(m, field))
  ) {
    return invalid('unexpected fields');
  }

  switch (type) {
    case 'ready': {
      const commands = m['commands'];
      if (
        !Array.isArray(commands) ||
        commands.length > PluginLimits.maxCommands ||
        !commands.every((c): c is string => typeof c === 'string' && c.length <= 100)
      ) {
        return invalid('commands');
      }
      return ok({ type, commands });
    }
    case 'request': {
      const { id, method, params } = m;
      if (!positive(id)) return invalid('id');
      if (typeof method !== 'string' || !Object.hasOwn(PluginMethodPermissions, method)) {
        return invalid('unknown method');
      }
      // Doppelte Felder: Geprüft wurde vorab der Kopf, gelten darf kein anderer Wert.
      if (head !== null && (head.id !== id || head.method !== method)) return invalid('head');
      return ok({ type, id, method: method as PluginMethod, params });
    }
    case 'runDone': {
      const { runId, error } = m;
      if (!positive(runId) || (error !== null && typeof error !== 'string')) {
        return invalid('runDone');
      }
      return ok({
        type,
        runId,
        error: error === null ? null : error.slice(0, SandboxTextLimits.error),
      });
    }
    default: {
      const text = m['text'];
      if (typeof text !== 'string') return invalid('text');
      return ok({ type: 'log', text: text.slice(0, SandboxTextLimits.log) });
    }
  }
};
