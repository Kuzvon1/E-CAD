import {
  compareStates,
  createDocumentState,
  initialRevisionPages,
  latestReleasedRevision,
  mergePageNotes,
} from '@ecad/core';
import type {
  DocumentState,
  EcadError,
  EcadQualityApi,
  EntityId,
  Revision,
  RevisionChange,
  RevisionComparison,
  RevisionPage,
} from '@ecad/core/contracts';

/** Fenster „Revisionen“ und Freigabe: reine Abläufe ohne React. */

export type LoadedState =
  | { readonly ok: true; readonly state: DocumentState }
  | { readonly ok: false; readonly error: EcadError };

/** Abgelegten Stand laden und als Zustand aufbauen. */
export async function loadArchivedState(
  api: Pick<EcadQualityApi, 'loadState'>,
  checksum: string,
): Promise<LoadedState> {
  const loaded = await api.loadState({ checksum });
  if (!loaded.ok) return loaded;
  const state = createDocumentState(loaded.value.snapshot);
  return state.ok ? { ok: true, state: state.value } : state;
}

/** `null`: Die Stände unterscheiden sich so stark, dass core keinen Vergleich bilden kann. */
export function safeCompare(
  before: DocumentState,
  after: DocumentState,
): RevisionComparison | null {
  try {
    return compareStates(before, after);
  } catch {
    return null;
  }
}

export interface ReleasePages {
  readonly pages: readonly RevisionPage[];
  /** Warum alle Seiten genannt werden, obwohl es einen Vorgänger gibt. */
  readonly notice: 'missingPrevious' | 'tooLarge' | null;
}

/**
 * Seitenliste der Freigabe: gegenüber dem Stand der letzten freigegebenen Revision, sonst alle Seiten.
 * Schon geschriebene Änderungstexte bleiben.
 */
export async function releasePages(
  api: Pick<EcadQualityApi, 'loadState'>,
  state: DocumentState,
  revision: Revision,
): Promise<ReleasePages> {
  const all = (notice: ReleasePages['notice']): ReleasePages => ({
    pages: mergePageNotes(initialRevisionPages(state), revision.pages),
    notice,
  });
  const checksum = latestReleasedRevision(state)?.stateChecksum ?? null;
  if (checksum === null) return all(null);
  const previous = await loadArchivedState(api, checksum);
  if (!previous.ok) return all('missingPrevious');
  const comparison = safeCompare(previous.state, state);
  return comparison === null
    ? all('tooLarge')
    : { pages: mergePageNotes(comparison.pages, revision.pages), notice: null };
}

/** Stelle im aktuellen Projekt zu einer Änderung; `null`, wenn es dort nichts mehr zu zeigen gibt. */
export function jumpTarget(
  state: DocumentState,
  change: RevisionChange,
): { readonly pageId: EntityId; readonly objectId: EntityId | null } | null {
  const ids =
    change.subject === 'device' ? state.getDeviceObjectIds(change.subjectId) : [change.subjectId];
  for (const id of ids) {
    const object = state.pageObjects.get(id);
    if (object !== undefined && state.pages.has(object.pageId)) {
      return { pageId: object.pageId, objectId: object.id };
    }
  }
  const pageId = change.pageIds.find((id) => state.pages.has(id));
  return pageId === undefined ? null : { pageId, objectId: null };
}
