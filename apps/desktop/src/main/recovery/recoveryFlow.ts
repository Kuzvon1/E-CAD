/**
 * Angebot nach einem Absturz (ADR 0073): je verwaister Arbeitskopie Wiederherstellen, Später oder Verwerfen.
 * „Später“ (auch Esc) lässt alles liegen. Nichts wird gespeichert; gelöscht wird hier nur nach der Rückfrage.
 * Das erste „Später“ startet die Frist, nach der das Aufräumen die Kopie entfernt (`workingCopies.ts`).
 */
import { ecadError } from '@ecad/core';
import type {
  EcadError,
  EcadResult,
  Logger,
  ProjectRecoveryStore,
  RecoverableProject,
} from '@ecad/core/contracts';
import type { RecoveryOffers } from '../workingCopies';

export type RecoveryChoice = 'recover' | 'later' | 'discard';

export interface RecoveryDialogs {
  confirmRecover(
    project: RecoverableProject,
    position: { readonly index: number; readonly total: number },
    /** Bis dahin hebt „Später“ die Kopie auf. */
    keepUntil: number,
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
  readonly offers: RecoveryOffers;
  readonly workDir: string;
  readonly logger: Logger;
}

/** @returns die danach noch wiederherstellbaren Sitzungen; `null` = Liste nicht lesbar. */
export async function offerRecovery(deps: RecoveryDeps): Promise<ReadonlySet<string> | null> {
  const { store, dialogs, offers, logger, workDir } = deps;
  const listed = await store.listRecoverable();
  if (!listed.ok) {
    logger.warn('could not offer recovery', { code: listed.error.code });
    return null;
  }
  const remaining = new Set(listed.value.map((project) => project.sessionId));
  const open = listed.value.filter((project) => !offers.isExpired(project.sessionId));
  const total = open.length;
  for (const [index, project] of open.entries()) {
    const { sessionId } = project;
    const choice = await dialogs.confirmRecover(
      project,
      { index: index + 1, total },
      offers.keepUntil(sessionId),
    );
    if (choice === 'later') {
      offers.noteLater(sessionId);
    } else if (choice === 'discard') {
      if (!(await dialogs.confirmDiscard(project))) {
        offers.noteLater(sessionId);
        continue;
      }
      const discarded = await store.discardRecoverable(sessionId);
      if (discarded.ok) {
        offers.forget(sessionId);
        remaining.delete(sessionId);
      } else {
        await dialogs.showRecoveryFailed(discarded.error, workDir);
      }
    } else {
      let recovered: EcadResult<unknown>;
      try {
        recovered = await deps.recover(project.sessionId);
      } catch (cause) {
        logger.error('recovery threw', { cause });
        recovered = { ok: false, error: ecadError('INTERNAL') };
      }
      // Nur ein Projekt ist offen; weitere Kopien werden beim nächsten Start angeboten.
      if (recovered.ok) {
        offers.forget(sessionId);
        remaining.delete(sessionId);
        return remaining;
      }
      if (recovered.error.code !== 'CANCELLED') {
        await dialogs.showRecoveryFailed(recovered.error, workDir);
      }
    }
  }
  return remaining;
}
