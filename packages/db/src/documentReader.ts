import type { DatabaseSync } from 'node:sqlite';
import {
  createDocumentState,
  ecadError,
  err,
  ok,
  toDocumentSnapshot,
  type DocumentState,
  type EcadResult,
  type ProjectJsonContent,
} from '@ecad/core';
import { CorruptRowError, readDocumentRows } from './documentMapping';
import { readProjectInfo } from './projectInfo';
import { openDatabase, sqliteErrorCode } from './sqlite';

/** Liest das Dokument einer Arbeitskopie und validiert es über core. Verstöße -> FILE_CORRUPT. */
export function readDocumentState(
  db: DatabaseSync,
  sessionId: string,
  revision: number,
  onWarning: (warning: string) => void,
): EcadResult<DocumentState> {
  try {
    const rows = readDocumentRows(db, onWarning);
    const state = createDocumentState({ sessionId, revision, ...rows });
    if (state.ok) return state;
    return err(
      ecadError(
        'FILE_CORRUPT',
        { reason: 'INVALID_DOCUMENT', ...(state.error.params ?? {}) },
        state.error.detail ?? 'document content invalid',
      ),
    );
  } catch (error) {
    if (error instanceof CorruptRowError) {
      return err(ecadError('FILE_CORRUPT', { reason: 'INVALID_ROW' }, error.message));
    }
    throw error;
  }
}

/**
 * Inhalt eines Revisionsstands direkt aus der Arbeitskopie (ADR 0076), für den Worker: nur lesend, eine
 * Lesetransaktion, neben der offenen Sitzung. Ohne Revisionen, Sitzung und Zählerstand.
 */
export function readWorkCopyContent(workCopyPath: string): EcadResult<ProjectJsonContent> {
  let db: DatabaseSync | undefined;
  try {
    db = openDatabase(workCopyPath, true);
    db.exec('PRAGMA trusted_schema = OFF');
    db.exec('BEGIN');
    const { name, description } = readProjectInfo(db);
    // Ladetolerante Korrekturen protokolliert die Sitzung beim Öffnen; hier gibt es kein Protokoll.
    const state = readDocumentState(db, '', 0, () => undefined);
    db.exec('COMMIT');
    if (!state.ok) return state;
    const snapshot = { ...toDocumentSnapshot(state.value, '', 0), revisions: [] };
    return ok({ name, description, snapshot });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return err(
      ecadError(sqliteErrorCode(error) === undefined ? 'INTERNAL' : 'FILE_CORRUPT', {}, detail),
    );
  } finally {
    try {
      db?.close();
    } catch {
      // schon geschlossen
    }
  }
}
