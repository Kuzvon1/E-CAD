import { constants } from 'node:fs';
import {
  copyFile,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  utimes,
} from 'node:fs/promises';

export interface FsStat {
  readonly mtimeMs: number;
  readonly size: number;
}

/**
 * Dünne, injizierbare Fassade über das Dateisystem. Nur so lassen sich Fehler beim
 * Schreiben/Umbenennen (ADR 0003) deterministisch testen.
 */
export interface DbFs {
  /** `null`, wenn die Datei nicht existiert. */
  stat(path: string): Promise<FsStat | null>;
  /** Liest die ersten `length` Bytes (weniger bei kürzerer Datei). */
  readHead(path: string, length: number): Promise<Uint8Array>;
  mkdir(dir: string): Promise<void>;
  /** Kopiert exklusiv; wirft `EEXIST`, wenn das Ziel existiert. */
  copyFileExclusive(source: string, target: string): Promise<void>;
  /** Erzwingt das Schreiben der Datei auf den Datenträger. */
  fsync(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Setzt Zugriffs- und Änderungszeit der Datei. */
  touch(path: string, when: Date): Promise<void>;
  /** Namen der Einträge eines Ordners; leer, wenn er nicht existiert. */
  readdir(dir: string): Promise<string[]>;
  readText(path: string): Promise<string>;
  /**
   * Ersetzt die Datei atomar: `<path>.tmp` schreiben, auf den Datenträger zwingen, umbenennen. Eigene Methode,
   * damit die Begleitdatei nicht über `rename` (Speichern des Projekts) läuft.
   */
  writeAtomic(path: string, text: string): Promise<void>;
  /** Löscht die Datei, wenn vorhanden (kein Fehler, wenn nicht). */
  remove(path: string): Promise<void>;
}

export function errnoCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

export const nodeFs: DbFs = {
  async stat(path) {
    try {
      const s = await stat(path);
      return { mtimeMs: s.mtimeMs, size: s.size };
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') return null;
      throw error;
    }
  },
  async readHead(path, length) {
    const handle = await open(path, 'r');
    try {
      const buffer = new Uint8Array(length);
      const { bytesRead } = await handle.read(buffer, 0, length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  },
  async mkdir(dir) {
    await mkdir(dir, { recursive: true });
  },
  async copyFileExclusive(source, target) {
    await copyFile(source, target, constants.COPYFILE_EXCL);
  },
  async fsync(path) {
    const handle = await open(path, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  async rename(from, to) {
    await rename(from, to);
  },
  async touch(path, when) {
    await utimes(path, when, when);
  },
  async readdir(dir) {
    try {
      return await readdir(dir);
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') return [];
      throw error;
    }
  },
  async readText(path) {
    return readFile(path, 'utf8');
  },
  async writeAtomic(path, text) {
    const temp = `${path}.tmp`;
    const handle = await open(temp, 'w');
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Unter Windows sperren Virenscanner die Datei kurz (wie beim Speichern, ADR 0003).
    for (let attempt = 1; ; attempt++) {
      try {
        await rename(temp, path);
        return;
      } catch (error) {
        const code = errnoCode(error);
        const retryable = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
        if (!retryable || attempt > 5) throw error;
        await new Promise((done) => setTimeout(done, attempt * 25));
      }
    }
  },
  async remove(path) {
    await rm(path, { force: true, maxRetries: 5, retryDelay: 50 });
  },
};
