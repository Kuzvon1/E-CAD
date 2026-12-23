/**
 * Nachrichten AUS der Sandbox prüfen (Contract plugin.ts). Jede gilt als feindlich. `params` prüft erst die
 * Auswertung; hier nur, dass es eine Zeichenkette begrenzter Größe und Tiefe war.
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
/** Tiefer verschachtelt braucht keine Methode; Schutz vor Stapelüberlauf beim Weiterreichen. */
export const SandboxMaxDepth = 32;

const invalid = (detail: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason: 'pluginProtocol' }, detail));

const fieldsOf: Readonly<Record<string, readonly string[]>> = {
  ready: ['type', 'commands'],
  request: ['type', 'id', 'method', 'params'],
  runDone: ['type', 'runId', 'error'],
  log: ['type', 'text'],
};

function tooDeep(value: unknown): boolean {
  const stack: [unknown, number][] = [[value, 0]];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [item, depth] = next;
    if (typeof item !== 'object' || item === null) continue;
    if (depth >= SandboxMaxDepth) return true;
    for (const child of Object.values(item)) stack.push([child, depth + 1]);
  }
  return false;
}

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export const validatePluginSandboxMessage: ValidatePluginSandboxMessage = (
  raw,
): EcadResult<PluginSandboxMessage> => {
  if (typeof raw !== 'string') return invalid('not a string');
  const max = PluginLimits.maxMessageBytes;
  if (raw.length > max || Buffer.byteLength(raw, 'utf8') > max) return invalid('message too large');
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
  if (tooDeep(m)) return invalid('too deeply nested');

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
