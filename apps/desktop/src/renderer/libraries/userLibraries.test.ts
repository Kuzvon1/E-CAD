import { afterEach, describe, expect, it } from 'vitest';
import { ecadError, err, ok } from '@ecad/core';
import type {
  EcadUserLibraryApi,
  LibraryReplaceKind,
  SymbolLibraryFile,
} from '@ecad/core/contracts';
import { newUserLibrary } from '@ecad/symbols';
import { CatalogStore } from '../symbols/CatalogStore';
import { importUserLibrary, registerImportConfirm } from './libraryImport';
import { getUserLibraries, reloadUserLibraries, resetUserLibraries } from './userLibraryStore';

afterEach(resetUserLibraries);

const file = (id: string): SymbolLibraryFile => newUserLibrary(id, id, 400);

/** Attrappe des Benutzerordners: Kennung → Inhalt; die Prüfsumme ist die Version. */
function fakeApi(files: SymbolLibraryFile[], replaces: LibraryReplaceKind = 'new') {
  const reads: string[] = [];
  const stores: (string | null)[] = [];
  const api = {
    listLibraries: () =>
      Promise.resolve(
        ok({
          libraries: files.map((f) => ({ ...f, builtin: false, checksum: f.version })),
          invalidFiles: [],
        }),
      ),
    getLibrary: ({ libraryId }: { libraryId: string }) => {
      reads.push(libraryId);
      const found = files.find((f) => f.libraryId === libraryId);
      return Promise.resolve(found ? ok(found) : err(ecadError('VALIDATION_FAILED')));
    },
    pickLibrary: () =>
      Promise.resolve(
        ok({ file: file('user.new'), replaces, currentVersion: null, currentChecksum: null }),
      ),
    storeLibrary: ({ expectedChecksum }: { expectedChecksum: string | null }) => {
      stores.push(expectedChecksum);
      return Promise.resolve(ok({ checksum: 'x' }));
    },
  } as unknown as EcadUserLibraryApi;
  return { api, reads, stores };
}

const ids = (store: CatalogStore): string[] =>
  store.catalog
    .libraries()
    .filter((l) => !l.builtin)
    .map((l) => l.libraryId);

describe('eigene Bibliotheken im Fenster', () => {
  it('füllt den Katalog, holt Unverändertes nicht neu und nimmt Entferntes heraus', async () => {
    const early = new CatalogStore();
    const files = [file('user.a'), file('user.b')];
    const { api, reads } = fakeApi(files);
    await reloadUserLibraries(api);
    expect(ids(early)).toEqual(['user.a', 'user.b']);
    // Auch ein später angelegter Katalog kennt sie.
    expect(ids(new CatalogStore())).toEqual(['user.a', 'user.b']);
    const version = early.getVersion();
    await reloadUserLibraries(api);
    expect(reads).toEqual(['user.a', 'user.b']);
    expect(early.getVersion()).toBe(version);
    files.shift();
    await reloadUserLibraries(api);
    expect(ids(early)).toEqual(['user.b']);
  });

  it('behält den Stand, wenn die Liste nicht gelesen werden kann', async () => {
    const store = new CatalogStore();
    await reloadUserLibraries(fakeApi([file('user.a')]).api);
    const broken = {
      listLibraries: () => Promise.resolve(err(ecadError('FILE_ACCESS_DENIED'))),
    } as unknown as EcadUserLibraryApi;
    await reloadUserLibraries(broken);
    expect(ids(store)).toEqual(['user.a']);
    expect(getUserLibraries().error?.code).toBe('FILE_ACCESS_DENIED');
  });

  it('fragt nur, wenn es die Bibliothek schon gibt, und speichert nach Ablehnung nichts', async () => {
    const asked: LibraryReplaceKind[] = [];
    let accept = false;
    const unregister = registerImportConfirm((picked) => {
      asked.push(picked.replaces);
      return Promise.resolve(accept);
    });
    const fresh = fakeApi([]);
    expect((await importUserLibrary(fresh.api)).ok).toBe(true);
    expect([asked, fresh.stores]).toEqual([[], [null]]);
    const older = fakeApi([], 'older');
    expect((await importUserLibrary(older.api)).ok).toBe(false);
    expect(older.stores).toEqual([]);
    accept = true;
    expect((await importUserLibrary(older.api)).ok).toBe(true);
    // „Gleich“ wird auch nach Zustimmung nicht neu geschrieben.
    const same = fakeApi([], 'same');
    expect((await importUserLibrary(same.api)).ok).toBe(false);
    expect(same.stores).toEqual([]);
    expect(asked).toEqual(['older', 'older', 'same']);
    unregister();
    // Ohne Fenster für die Rückfrage wird nichts ersetzt.
    expect((await importUserLibrary(older.api)).ok).toBe(false);
  });
});
