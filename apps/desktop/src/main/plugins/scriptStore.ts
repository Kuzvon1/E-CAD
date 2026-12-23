/**
 * Skripte des Anwenders (ADR 0069): je Skript eine Datei `scripts/<uuid>.json`, atomar geschrieben. Sie liegen nie
 * in der Projektdatei.
 */
import { lstat, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ecadError, err, ok } from '@ecad/core';
import {
  PluginLimits,
  PluginPermissions,
  type EcadResult,
  type Logger,
  type UserScript,
} from '@ecad/core/contracts';
import { writeTextAtomic } from '../symbolLibraryFiles';
import { createQueue, readPlainFile } from './files';

export const scriptIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** JSON maskiert Zeichen auf höchstens das Sechsfache. */
const fileMaxBytes = PluginLimits.codeMaxBytes * 6 + 4_096;

export interface ScriptStore {
  list(): Promise<EcadResult<readonly Omit<UserScript, 'code'>[]>>;
  get(id: string): Promise<EcadResult<UserScript>>;
  save(script: UserScript): Promise<EcadResult<null>>;
  remove(id: string): Promise<EcadResult<null>>;
}

const failed = (reason: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, reason));

function parseScript(text: string, id: string): UserScript | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const s = parsed as Partial<Record<keyof UserScript, unknown>> | null;
  if (
    s?.id !== id ||
    typeof s.name !== 'string' ||
    s.name.length > PluginLimits.textMaxLength ||
    typeof s.code !== 'string' ||
    Buffer.byteLength(s.code, 'utf8') > PluginLimits.codeMaxBytes ||
    !Array.isArray(s.permissions)
  ) {
    return null;
  }
  const granted = s.permissions as unknown[];
  return {
    id,
    name: s.name,
    code: s.code,
    permissions: PluginPermissions.filter((p) => granted.includes(p)),
  };
}

export function createScriptStore(deps: {
  readonly dir: string;
  readonly logger: Logger;
}): ScriptStore {
  const { dir, logger } = deps;
  const queue = createQueue();
  const pathOf = (id: string): string => join(dir, `${id}.json`);

  const ids = async (): Promise<string[]> => {
    const names = await readdir(dir).catch((cause: unknown) => {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
      return [] as string[];
    });
    return names
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length))
      .filter((id) => scriptIdPattern.test(id))
      .sort();
  };

  const read = async (id: string): Promise<UserScript | null> => {
    const file = await readPlainFile(pathOf(id), fileMaxBytes);
    const script = file.ok ? parseScript(file.text, id) : null;
    if (script === null) logger.warn('script file ignored', { id });
    return script;
  };

  const guarded = <T>(task: () => Promise<EcadResult<T>>): Promise<EcadResult<T>> =>
    queue(async () => {
      try {
        return await task();
      } catch (cause) {
        logger.warn('script store failed', { cause });
        return err(ecadError('SAVE_FAILED', undefined, 'script store failed'));
      }
    });

  return {
    list: () =>
      guarded(async () => {
        const found: Omit<UserScript, 'code'>[] = [];
        for (const id of (await ids()).slice(0, PluginLimits.maxScripts)) {
          const script = await read(id);
          if (script === null) continue;
          const { code: _code, ...info } = script;
          found.push(info);
        }
        return ok(found.sort((a, b) => a.name.localeCompare(b.name)));
      }),

    get: (id) =>
      guarded(async () => {
        const script = scriptIdPattern.test(id) ? await read(id) : null;
        return script === null ? failed('scriptUnknown') : ok(script);
      }),

    save: (script) =>
      guarded(async () => {
        if (!scriptIdPattern.test(script.id)) return failed('scriptUnknown');
        const present = await ids();
        if (!present.includes(script.id) && present.length >= PluginLimits.maxScripts) {
          return failed('scriptTooMany');
        }
        await mkdir(dir, { recursive: true });
        // `rename` ersetzt eine Verknüpfung am Ziel, statt ihr zu folgen.
        await writeTextAtomic(pathOf(script.id), `${JSON.stringify(script, null, 2)}\n`);
        return ok(null);
      }),

    remove: (id) =>
      guarded(async () => {
        if (!scriptIdPattern.test(id)) return failed('scriptUnknown');
        const info = await lstat(pathOf(id)).catch(() => null);
        if (info === null) return failed('scriptUnknown');
        await rm(pathOf(id), { force: true });
        return ok(null);
      }),
  };
}
