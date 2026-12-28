/**
 * Nicht gespeicherte Skripttexte (Review M11 W7): Sie bleiben beim Schließen, beim Wechsel zu einem anderen
 * Skript und über den Neustart erhalten, bis gespeichert oder gelöscht wird.
 */
import type { UserScript } from '@ecad/core/contracts';

export interface ScriptDraft {
  readonly script: UserScript;
  /** Gespeicherte Fassung, von der der Entwurf ausgeht; `null` = noch nie gespeichert. */
  readonly base: UserScript | null;
}

export interface ScriptDrafts {
  readonly drafts: Readonly<Record<string, ScriptDraft>>;
  /** Zuletzt angezeigtes Skript. */
  readonly lastId: string | null;
}

export const DraftsKey = 'ecad.scriptDrafts';
const empty: ScriptDrafts = { drafts: {}, lastId: null };
/** Gilt auch, wenn der Speicher nicht schreibbar oder voll ist. */
let memory: ScriptDrafts | null = null;

const isScript = (value: unknown): value is UserScript => {
  const s = value as Partial<Record<keyof UserScript, unknown>> | null;
  return (
    typeof s?.id === 'string' &&
    typeof s.name === 'string' &&
    typeof s.code === 'string' &&
    Array.isArray(s.permissions)
  );
};

export function loadDrafts(): ScriptDrafts {
  if (memory !== null) return memory;
  try {
    const parsed = JSON.parse(localStorage.getItem(DraftsKey) ?? 'null') as ScriptDrafts | null;
    if (parsed === null) return empty;
    const drafts = Object.fromEntries(
      Object.entries(parsed.drafts).filter(([id, d]) => isScript(d.script) && d.script.id === id),
    );
    return { drafts, lastId: typeof parsed.lastId === 'string' ? parsed.lastId : null };
  } catch {
    return empty;
  }
}

/** Merkt sich das angezeigte Skript; `dirty: false` entfernt seinen Entwurf. */
export function rememberScript(draft: ScriptDraft, dirty: boolean): ScriptDrafts {
  const { id } = draft.script;
  const drafts = Object.fromEntries(
    Object.entries(loadDrafts().drafts).filter(([key]) => key !== id),
  );
  if (dirty) drafts[id] = draft;
  memory = { drafts, lastId: id };
  try {
    localStorage.setItem(DraftsKey, JSON.stringify(memory));
  } catch {
    // Dann gilt der Entwurf für diese Sitzung.
  }
  return memory;
}
