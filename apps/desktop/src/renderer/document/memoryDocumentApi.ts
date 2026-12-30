/**
 * M15 (ADR 0098): Dokument, das nur im Speicher des Renderers lebt. Der `DocumentAdapter` bekommt diese Attrappe
 * statt der IPC-Schnittstelle; Projekt, Arbeitskopie und Undo-Verlauf erfahren nichts von seinen Änderungen.
 */
import { ok } from '@ecad/core';
import type { DocumentSnapshot, EcadDocumentApi } from '@ecad/core/contracts';

export function memoryDocumentApi(snapshot: DocumentSnapshot): EcadDocumentApi {
  // Der Adapter ruft nur diese fünf; Menü, Projekt und Vorlagen gibt es hier absichtlich nicht.
  const used: Pick<
    EcadDocumentApi,
    'getSnapshot' | 'applyChanges' | 'onReset' | 'onFlushRequested' | 'flushCompleted'
  > = {
    getSnapshot: () => Promise.resolve(ok(snapshot)),
    applyChanges: ({ baseRevision }) => Promise.resolve(ok({ revision: baseRevision + 1 })),
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    flushCompleted: () => Promise.resolve(ok(null)),
  };
  return used as EcadDocumentApi;
}
