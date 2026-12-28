/**
 * Angebot nach einem Absturz (ADR 0073): je verwaister Arbeitskopie Wiederherstellen, Später oder Verwerfen.
 * „Später“ (auch Esc) lässt alles liegen. Nichts wird gespeichert; gelöscht wird nur nach der Rückfrage.
 */
import { ecadError } from '@ecad/core';
import type {
  EcadError,
  EcadResult,
  Logger,
  ProjectRecoveryStore,
  RecoverableProject,
} from '@ecad/core/contracts';

export type RecoveryChoice = 'recover' | 'later' | 'discard';

export interface RecoveryDialogs {
  confirmRecover(
    project: RecoverableProject,
    position: { readonly index: number; readonly total: number },
  ): Promise<RecoveryChoice>;
  confirmDiscard(project: RecoverableProject): Promise<boolean>;
  /** `folder`: hier liegt die unveränderte Arbeitskopie. */
  showRecoveryFailed(error: EcadError, folder: string): Promise<void>;
}

export interface RecoveryDeps {
  readonly store: Pick<ProjectRecoveryStore, 'listRecoverable' | 'discardRecoverable'>;
  /** Übernimmt die Kopie als offenes Projekt (`ProjectController.recover`). */
  readonly recover: (sessionId: string) => Promise<EcadResult<unknown>>;
  readonly dialogs: RecoveryDialogs;
  readonly workDir: string;
  readonly logger: Logger;
}

export async function offerRecovery(deps: RecoveryDeps): Promise<void> {
  const { store, dialogs, logger, workDir } = deps;
  const listed = await store.listRecoverable();
  if (!listed.ok) {
    logger.warn('could not offer recovery', { code: listed.error.code });
    return;
  }
  const total = listed.value.length;
  for (const [index, project] of listed.value.entries()) {
    const choice = await dialogs.confirmRecover(project, { index: index + 1, total });
    if (choice === 'discard') {
      if (!(await dialogs.confirmDiscard(project))) continue;
      const discarded = await store.discardRecoverable(project.sessionId);
      if (!discarded.ok) await dialogs.showRecoveryFailed(discarded.error, workDir);
    } else if (choice === 'recover') {
      let recovered: EcadResult<unknown>;
      try {
        recovered = await deps.recover(project.sessionId);
      } catch (cause) {
        logger.error('recovery threw', { cause });
        recovered = { ok: false, error: ecadError('INTERNAL') };
      }
      // Nur ein Projekt ist offen; weitere Kopien werden beim nächsten Start angeboten.
      if (recovered.ok) return;
      if (recovered.error.code !== 'CANCELLED') {
        await dialogs.showRecoveryFailed(recovered.error, workDir);
      }
    }
  }
}
