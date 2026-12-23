/** Stände ablegen und laden (ADR 0060): db in Main, Packen und Prüfen im Worker. */
import type {
  ArchivedStateInfo,
  ArchivedStateWire,
  EcadResult,
  IoWorkerClient,
} from '@ecad/core/contracts';
import type { ProjectController } from '../project/ProjectController';

export interface RevisionStates {
  archive(expectedRevision: number): Promise<EcadResult<ArchivedStateInfo>>;
  load(checksum: string): Promise<EcadResult<ArchivedStateWire>>;
}

export function createRevisionStates(deps: {
  readonly controller: Pick<ProjectController, 'archiveState' | 'getArchivedState'>;
  readonly io: IoWorkerClient;
}): RevisionStates {
  return {
    archive: (expectedRevision) =>
      deps.controller.archiveState(expectedRevision, (state) => deps.io.run('packState', state)),
    async load(checksum) {
      const stored = await deps.controller.getArchivedState(checksum);
      if (!stored.ok) return stored;
      return deps.io.run('unpackState', { packed: stored.value.packed, checksum });
    },
  };
}
