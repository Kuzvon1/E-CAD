/**
 * Öffnen aus Aufrufzeile, zweiter Instanz und `open-file` (M12 T4). Angenommen wird nur ein vorhandener Pfad mit
 * der Endung `.ecad`; Schalter und alles andere werden übergangen.
 */
import { statSync } from 'node:fs';
import { extname, resolve } from 'node:path';

const isExistingFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** Absoluter Pfad einer Projektdatei oder `null`. */
export function acceptProjectPath(
  candidate: string,
  cwd: string,
  exists: (path: string) => boolean = isExistingFile,
): string | null {
  if (candidate.startsWith('-') || extname(candidate).toLowerCase() !== '.ecad') return null;
  const path = resolve(cwd, candidate);
  return exists(path) ? path : null;
}

/** Erster annehmbarer Pfad nach dem Programmnamen (`argv[0]`). */
export function projectPathFromArgv(
  argv: readonly string[],
  cwd: string,
  exists?: (path: string) => boolean,
): string | null {
  for (const arg of argv.slice(1)) {
    const path = acceptProjectPath(arg, cwd, exists);
    if (path !== null) return path;
  }
  return null;
}

export interface OpenQueue {
  add(path: string | null): void;
  /** Ab jetzt wird geöffnet, zuerst das Wartende, immer eines nach dem anderen. */
  start(open: (path: string) => Promise<unknown>): void;
}

/** Sammelt Pfade, die vor der Bereitschaft (auch während der Wiederherstellung) eintreffen. */
export function createOpenQueue(onError: (cause: unknown) => void): OpenQueue {
  const waiting: string[] = [];
  let open: ((path: string) => Promise<unknown>) | null = null;
  let chain: Promise<unknown> = Promise.resolve();
  const run = (path: string): void => {
    chain = chain.then(() => open?.(path)).catch(onError);
  };
  return {
    add(path) {
      if (path === null) return;
      if (open === null) waiting.push(path);
      else run(path);
    },
    start(next) {
      open = next;
      for (const path of waiting.splice(0)) run(path);
    },
  };
}
