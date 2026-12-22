import { lstat } from 'node:fs/promises';

/** Gibt es unter dem Pfad etwas (auch eine Verknüpfung)? */
export const pathExists = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false,
  );

const MaxDialogs = 3;

/**
 * Speichern-Dialog mit fester Endung (Review M6 N8): Muss die Endung nachträglich ergänzt werden und gibt es
 * das Ziel schon, erscheint der Dialog noch einmal mit dem vollen Namen, damit die Überschreib-Rückfrage die
 * richtige Datei meint. `null` = abgebrochen.
 */
export async function pickSaveTarget(
  pick: (suggestion: string) => Promise<string | null>,
  exists: (path: string) => Promise<boolean>,
  suggestedName: string,
  extension: string,
): Promise<string | null> {
  let suggestion = `${suggestedName}.${extension}`;
  for (let attempt = 0; attempt < MaxDialogs; attempt++) {
    const path = await pick(suggestion);
    if (path === null) return null;
    if (path.toLowerCase().endsWith(`.${extension}`)) return path;
    const full = `${path}.${extension}`;
    if (!(await exists(full))) return full;
    suggestion = full;
  }
  return null;
}

/** Unter Windows Gerätenamen, auch mit Endung. */
const Reserved = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** Dateinamen je Seite (ohne Endung): gleiche Namen bekommen `_2`, `_3` … ohne Groß-/Kleinschreibung. */
export function uniqueFileNames(names: readonly string[], extension: string): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base = Reserved.test(name) ? `_${name}` : name;
    let candidate = base;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base}_${String(n)}`;
    used.add(candidate.toLowerCase());
    return `${candidate}.${extension}`;
  });
}
