import {
  addRevisionTitleBlockTemplate,
  compareStates,
  createDocumentState,
  initialRevisionPages,
  latestReleasedRevision,
  mergePageNotes,
  updatePage,
  updateSettings,
} from '@ecad/core';
import {
  BuiltinIds,
  type Command,
  type DocumentState,
  type EcadError,
  type EcadQualityApi,
  type EntityId,
  type ProjectInfo,
  type ReleasedBaseline,
  type Revision,
  type RevisionChange,
  type RevisionComparison,
  type RevisionPage,
  type RevisionProjectTexts,
  type Transaction,
} from '@ecad/core/contracts';

/** Fenster „Revisionen“ und Freigabe: reine Abläufe ohne React. */

export type LoadedState =
  | {
      readonly ok: true;
      readonly state: DocumentState;
      /** Name und Beschreibung stehen neben dem Dokument, aber im Stand. */
      readonly project: RevisionProjectTexts;
    }
  | { readonly ok: false; readonly error: EcadError };

/** Abgelegten Stand laden und als Zustand aufbauen. */
export async function loadArchivedState(
  api: Pick<EcadQualityApi, 'loadState'>,
  checksum: string,
): Promise<LoadedState> {
  const loaded = await api.loadState({ checksum });
  if (!loaded.ok) return loaded;
  const state = createDocumentState(loaded.value.snapshot);
  if (!state.ok) return state;
  const { name, description } = loaded.value;
  return { ok: true, state: state.value, project: { name, description } };
}

/** Projektangaben beider Seiten für den Vergleich; ohne die heutigen (`null`) bleiben sie außen vor. */
export function projectPair(
  before: RevisionProjectTexts,
  after: RevisionProjectTexts | null,
): ReleasedBaseline['project'] | undefined {
  return after === null
    ? undefined
    : { before, after: { name: after.name, description: after.description } };
}

/** `null`: Die Stände unterscheiden sich so stark, dass core keinen Vergleich bilden kann. */
export function safeCompare(
  before: DocumentState,
  after: DocumentState,
  project?: ReleasedBaseline['project'],
  display?: Parameters<typeof compareStates>[3],
): RevisionComparison | null {
  try {
    return compareStates(before, after, project, display);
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
  projectInfo: ProjectInfo | null,
): Promise<ReleasePages> {
  const all = (notice: ReleasePages['notice']): ReleasePages => ({
    pages: mergePageNotes(initialRevisionPages(state), revision.pages),
    notice,
  });
  const checksum = latestReleasedRevision(state)?.stateChecksum ?? null;
  if (checksum === null) return all(null);
  const previous = await loadArchivedState(api, checksum);
  if (!previous.ok) return all('missingPrevious');
  const comparison = safeCompare(previous.state, state, projectPair(previous.project, projectInfo));
  return comparison === null
    ? all('tooLarge')
    : { pages: mergePageNotes(comparison.pages, revision.pages), notice: null };
}

/**
 * Zum Verwerfen einer offenen Revision: der Stand der letzten Freigabe (ADR 0060). `released: undefined`,
 * wenn es keine gibt oder ihr Stand fehlt; der Befehl lehnt dann selbst verständlich ab. `tooLarge`: Der
 * Vergleich ist nicht möglich, verworfen wird nicht.
 */
export async function discardBaseline(
  api: Pick<EcadQualityApi, 'loadState'>,
  state: DocumentState,
  projectInfo: ProjectInfo | null,
): Promise<{ readonly released?: ReleasedBaseline; readonly tooLarge?: true }> {
  const checksum = latestReleasedRevision(state)?.stateChecksum ?? null;
  if (checksum === null) return {};
  const previous = await loadArchivedState(api, checksum);
  if (!previous.ok) return {};
  const project = projectPair(previous.project, projectInfo ?? previous.project) ?? {
    before: previous.project,
    after: previous.project,
  };
  if (safeCompare(previous.state, state, project) === null) return { tooLarge: true };
  return { released: { checksum, state: previous.state, project } };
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

/**
 * „Änderungsliste ins Schriftfeld“: die Vorlage „mit Änderungsliste“ anlegen (oder die gleichnamige nehmen)
 * und überall dort verwenden, wo bisher das mitgelieferte Standardschriftfeld steht. Die Schritte gehören in
 * eine Transaktion.
 */
export function applyRevisionTemplate(
  tx: Transaction,
  state: DocumentState,
  name: string,
): EcadError | null {
  const run = (command: Command): EcadError | null => {
    const result = tx.execute(command);
    return result.ok ? null : result.error;
  };
  let templateId = [...state.titleBlockTemplates.values()].find(
    (tpl) => tpl.builtinKey === null && tpl.name === name,
  )?.id;
  if (templateId === undefined) {
    const added = tx.execute(addRevisionTitleBlockTemplate(name));
    if (!added.ok) return added.error;
    templateId = added.value.changes.find((c) => c.kind === 'titleBlockTemplate')?.id;
  }
  if (templateId === undefined) return null;
  const standard = BuiltinIds.defaultTitleBlockTemplate;
  for (const page of state.pages.values()) {
    if (page.templateId !== standard) continue;
    const failure = run(updatePage(page.id, { templateId }));
    if (failure !== null) return failure;
  }
  return state.settings.defaultTemplateId === standard
    ? run(updateSettings({ defaultTemplateId: templateId }))
    : null;
}
