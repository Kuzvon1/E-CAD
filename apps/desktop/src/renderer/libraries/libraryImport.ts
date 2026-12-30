/**
 * Bibliothek importieren (ADR 0097): Dialog und Prüfung in Main, Rückfrage vor dem Ersetzen im Fenster
 * (`LibraryHost` meldet sie an), dann dauerhaft speichern. Menü und Verwaltungsfenster nutzen denselben Weg.
 */
import { ecadError, err, ok } from '@ecad/core';
import type {
  EcadResult,
  EcadUserLibraryApi,
  LibraryIpcInvokeMap,
  SymbolLibraryFile,
  Unsubscribe,
} from '@ecad/core/contracts';
import { reloadUserLibraries } from './userLibraryStore';

export type PickedLibrary = LibraryIpcInvokeMap['user-library:pick']['response'];

/** Fragt den Anwender; `true` = speichern. Bei `same` gibt es nichts zu speichern. */
export type ConfirmImport = (picked: PickedLibrary) => Promise<boolean>;

let confirm: ConfirmImport | null = null;

export function registerImportConfirm(ask: ConfirmImport): Unsubscribe {
  confirm = ask;
  return () => {
    if (confirm === ask) confirm = null;
  };
}

/** Fehler wie `pickLibrary`/`storeLibrary`; Ablehnen der Rückfrage ist `CANCELLED`. */
export async function importUserLibrary(
  api: EcadUserLibraryApi | undefined,
): Promise<EcadResult<SymbolLibraryFile>> {
  const cancelled = err(ecadError('CANCELLED'));
  if (api === undefined) return cancelled;
  const picked = await api.pickLibrary(undefined);
  if (!picked.ok) return picked;
  const { file, replaces, currentChecksum } = picked.value;
  if (replaces !== 'new') {
    const accepted = confirm === null ? false : await confirm(picked.value);
    if (!accepted || replaces === 'same') return cancelled;
  }
  const stored = await api.storeLibrary({ file, expectedChecksum: currentChecksum });
  await reloadUserLibraries(api);
  return stored.ok ? ok(file) : stored;
}
