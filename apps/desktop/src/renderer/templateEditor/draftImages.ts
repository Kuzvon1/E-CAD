/**
 * Bilddaten eines nicht gespeicherten Entwurfs. Das Projekt räumt beim nächsten Öffnen alle Bilder weg, die weder
 * das Dokument noch ein Stand nennt (ADR 0094); deshalb liegen sie hier neben dem Entwurf (IndexedDB, für den
 * `localStorage` sind sie zu groß) und werden beim Wiederaufnehmen erneut abgelegt.
 */
import type { ImageAsset } from '@ecad/core/contracts';

const Database = 'ecad-template-drafts';
const Store = 'images';

const keyOf = (projectId: string, hash: string): string => `${projectId}/${hash}`;

/** Alle Schlüssel eines Projekts. */
const rangeOf = (projectId: string): IDBKeyRange =>
  IDBKeyRange.bound(`${projectId}/`, `${projectId}/\uffff`);

/** Eine Transaktion; ohne IndexedDB oder bei Fehlern `fallback`, der Entwurf bleibt im Fenster. */
async function run<T>(
  mode: IDBTransactionMode,
  fallback: T,
  use: (store: IDBObjectStore) => () => T,
): Promise<T> {
  if (typeof indexedDB === 'undefined') return fallback;
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(Database, 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore(Store);
      };
      open.onsuccess = () => {
        resolve(open.result);
      };
      open.onerror = () => {
        reject(open.error ?? new Error('indexedDB'));
      };
    });
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(Store, mode);
        const result = use(tx.objectStore(Store));
        tx.oncomplete = () => {
          resolve(result());
        };
        tx.onabort = tx.onerror = () => {
          reject(tx.error ?? new Error('indexedDB'));
        };
      });
    } finally {
      db.close();
    }
  } catch {
    return fallback;
  }
}

export function putDraftImages(projectId: string, assets: readonly ImageAsset[]): Promise<void> {
  if (assets.length === 0) return Promise.resolve();
  return run('readwrite', undefined, (store) => {
    for (const asset of assets) store.put(asset, keyOf(projectId, asset.ref.hash));
    return () => undefined;
  });
}

export function getDraftImages(
  projectId: string,
  hashes: readonly string[],
): Promise<readonly ImageAsset[]> {
  if (hashes.length === 0) return Promise.resolve([]);
  return run<readonly ImageAsset[]>('readonly', [], (store) => {
    const requests = hashes.map((hash) => store.get(keyOf(projectId, hash)));
    return () => requests.flatMap((r) => (r.result === undefined ? [] : [r.result as ImageAsset]));
  });
}

export function removeDraftImages(projectId: string): Promise<void> {
  if (typeof IDBKeyRange === 'undefined') return Promise.resolve();
  return run('readwrite', undefined, (store) => {
    store.delete(rangeOf(projectId));
    return () => undefined;
  });
}
