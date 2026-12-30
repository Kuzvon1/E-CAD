/** Logik der Makro-Werkstatt und der Makroangaben ohne React (M15, ADR 0098). */
import { canonicalJson, ok, sha256Hex } from '@ecad/core';
import {
  MacroDraftIntervalMs,
  MacroLimits,
  type EcadExtensionApi,
  type EcadResult,
  type Macro,
} from '@ecad/core/contracts';

export const sameMacro = (a: Macro, b: Macro): boolean => canonicalJson(a) === canonicalJson(b);

/** Stand, von dem eine Bearbeitung ausgeht (`MacroDraft.baseChecksum`). */
export const macroChecksum = (macro: Macro): string =>
  sha256Hex(new TextEncoder().encode(canonicalJson(macro)));

/** Was die Datei mit dieser ID inzwischen enthält; `missing` = gelöscht. */
export interface StoredMacro {
  readonly checksum: string;
  readonly missing: boolean;
}

export async function storedMacro(
  api: Pick<EcadExtensionApi, 'getMacro'>,
  id: string,
): Promise<EcadResult<StoredMacro>> {
  const current = await api.getMacro({ id });
  if (current.ok) return ok({ checksum: macroChecksum(current.value), missing: false });
  return current.error.params?.['reason'] === 'macroUnknown'
    ? ok({ checksum: '', missing: true })
    : current;
}

/** „Als neues Makro speichern“: neue ID, Name mit Zusatz, damit beide unterscheidbar sind. */
export function asNewMacro(macro: Macro, suffix: string, id: string): Macro {
  const tail = ` (${suffix})`;
  return {
    ...macro,
    id,
    name: `${macro.name.slice(0, MacroLimits.nameMaxLength - tail.length)}${tail}`,
  };
}

export interface PlaceholderChanges {
  /** Entfallene Zuordnungen je Abfrage. */
  readonly removed: readonly { readonly label: string; readonly count: number }[];
  /** Abfragen, deren Vorgabewert der Zeichnung gefolgt ist. */
  readonly followed: readonly string[];
}

/** Vergleich mit der gespeicherten Fassung: Das gilt auch nach dem Weiterarbeiten an einem Zwischenstand. */
export function placeholderChanges(base: Macro, next: Macro): PlaceholderChanges {
  const after = new Map(next.placeholders.map((p) => [p.key, p] as const));
  const removed: { label: string; count: number }[] = [];
  const followed: string[] = [];
  for (const before of base.placeholders) {
    const now = after.get(before.key);
    if (now === undefined) continue;
    const count = before.bindings.length - now.bindings.length;
    if (count > 0) removed.push({ label: before.label, count });
    if (before.defaultValue !== now.defaultValue) followed.push(before.label);
  }
  return { removed, followed };
}

// --- Zwischenstand gegen Absturz -------------------------------------------------------------

export interface DraftWriter {
  /**
   * Nach jeder Änderung; geschrieben wird gebündelt und spätestens nach `MacroDraftIntervalMs`. `write` liest den
   * Stand erst, wenn es läuft; es gilt die zuletzt übergebene Funktion.
   */
  changed(write: () => Promise<void>): void;
  /** Sofort schreiben, was aussteht. */
  flush(): Promise<void>;
  /** Kein Schreiben mehr; löst auf, wenn nichts mehr unterwegs ist. */
  stop(): Promise<void>;
}

/** Reserve für das Schreiben selbst: Es fehlen höchstens die letzten 2 s. */
export const DraftDelayMs = MacroDraftIntervalMs - 500;

/** Die Aufrufe laufen nacheinander, damit ein älterer Stand nie einen neueren überholt. */
export function createDraftWriter(): DraftWriter {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();
  let pending: (() => Promise<void>) | null = null;
  let stopped = false;
  const cancel = (): boolean => {
    if (timer === null) return false;
    clearTimeout(timer);
    timer = null;
    return true;
  };
  const run = (): void => {
    timer = null;
    const write = pending;
    if (write !== null) chain = chain.then(write).catch(() => undefined);
  };
  return {
    changed(write) {
      if (stopped) return;
      pending = write;
      // Läuft schon eine Frist, bleibt sie: fortlaufendes Arbeiten schiebt das Schreiben nicht auf.
      timer ??= setTimeout(run, DraftDelayMs);
    },
    flush() {
      if (cancel()) run();
      return chain;
    },
    stop() {
      stopped = true;
      cancel();
      return chain;
    },
  };
}
