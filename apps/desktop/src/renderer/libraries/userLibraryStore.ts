/**
 * Eigene Symbolbibliotheken im Fenster (ADR 0097): Stand aus dem Benutzerordner. `CatalogStore` hängt sich daran,
 * die Oberfläche (Verwaltung, Bibliotheksbrowser) auch. Geladen wird nur auf Anforderung.
 */
import type {
  EcadError,
  EcadUserLibraryApi,
  SymbolLibraryFile,
  Unsubscribe,
  UserLibraryListing,
} from '@ecad/core/contracts';

export interface UserLibraryState {
  /** `idle`: noch nie geladen. */
  readonly status: 'idle' | 'loading' | 'ready';
  readonly listing: UserLibraryListing;
  /** Inhalte der geladenen Bibliotheken, in der Reihenfolge der Liste. */
  readonly files: readonly SymbolLibraryFile[];
  /** Die Liste oder einzelne Inhalte ließen sich nicht lesen. */
  readonly error: EcadError | null;
}

const Empty: UserLibraryState = {
  status: 'idle',
  listing: { libraries: [], invalidFiles: [] },
  files: [],
  error: null,
};

let state = Empty;
let generation = 0;
/** Kennung → Prüfsumme und Inhalt; unveränderte Dateien werden nicht neu geholt. */
let cache = new Map<string, { readonly checksum: string; readonly file: SymbolLibraryFile }>();
const listeners = new Set<() => void>();

function publish(next: UserLibraryState): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

export const getUserLibraries = (): UserLibraryState => state;

export function subscribeUserLibraries(listener: () => void): Unsubscribe {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Liest Liste und Inhalte neu. Ein später begonnener Lauf gewinnt. */
export async function reloadUserLibraries(api: EcadUserLibraryApi): Promise<void> {
  const run = ++generation;
  publish({ ...state, status: 'loading' });
  const listed = await api.listLibraries(undefined);
  if (run !== generation) return;
  if (!listed.ok) {
    // Der bisherige Stand bleibt benutzbar.
    publish({ ...state, status: 'ready', error: listed.error });
    return;
  }
  const next: typeof cache = new Map();
  let error: EcadError | null = null;
  for (const { libraryId, checksum } of listed.value.libraries) {
    const known = cache.get(libraryId);
    if (known?.checksum === checksum) {
      next.set(libraryId, known);
      continue;
    }
    const read = await api.getLibrary({ libraryId });
    if (run !== generation) return;
    if (read.ok) next.set(libraryId, { checksum, file: read.value });
    else error = read.error;
  }
  cache = next;
  publish({
    status: 'ready',
    listing: listed.value,
    files: [...next.values()].map((entry) => entry.file),
    error,
  });
}

/** Nur für Tests. */
export function resetUserLibraries(): void {
  generation++;
  cache = new Map();
  publish(Empty);
}
