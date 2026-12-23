/** Dateizugriff der Plugin- und Skriptablage: keine Verknüpfungen, Größe vor dem Lesen, atomar schreiben. */
import { lstat, open, readFile } from 'node:fs/promises';

export type ReadProblem = 'missing' | 'notAFile' | 'tooLarge' | 'encoding' | 'unreadable';

export type ReadResult =
  | { readonly ok: true; readonly text: string; readonly bytes: Buffer }
  | { readonly ok: false; readonly problem: ReadProblem };

/** Liest eine reguläre Datei als UTF-8. Verknüpfungen (auch Junctions) werden nicht verfolgt. */
export async function readPlainFile(path: string, maxBytes: number): Promise<ReadResult> {
  try {
    const info = await lstat(path);
    if (!info.isFile()) return { ok: false, problem: 'notAFile' };
    if (info.size > maxBytes) return { ok: false, problem: 'tooLarge' };
    const bytes = await readFile(path);
    if (bytes.length > maxBytes) return { ok: false, problem: 'tooLarge' };
    try {
      // `fatal`: Geprüft, gespeichert und ausgeführt wird genau derselbe Text. Eine BOM fällt weg.
      return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), bytes };
    } catch {
      return { ok: false, problem: 'encoding' };
    }
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    return { ok: false, problem: code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
}

/** Neue Datei anlegen und auf den Datenträger bringen (Ziel darf noch nicht existieren). */
export async function writeNewFile(path: string, content: Buffer | string): Promise<void> {
  const handle = await open(path, 'wx');
  try {
    await handle.writeFile(content);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Reihenfolge erzwingen: Lesen-Ändern-Schreiben derselben Ablage darf sich nicht überlappen. */
export function createQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  };
}
