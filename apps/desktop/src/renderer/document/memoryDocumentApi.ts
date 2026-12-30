/**
 * M15 (ADR 0098): Dokument, das nur im Speicher des Renderers lebt. Der `DocumentAdapter` bekommt diese Attrappe
 * statt der IPC-Schnittstelle; Projekt, Arbeitskopie und Undo-Verlauf erfahren nichts von seinen Änderungen.
 */
import { ok } from '@ecad/core';
import type { DocumentSnapshot } from '@ecad/core/contracts';
import type { DocumentAdapterOptions } from './DocumentAdapter';

export function memoryDocumentApi(snapshot: DocumentSnapshot): DocumentAdapterOptions['api'] {
  return {
    getSnapshot: () => Promise.resolve(ok(snapshot)),
    applyChanges: ({ baseRevision }) => Promise.resolve(ok({ revision: baseRevision + 1 })),
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    flushCompleted: () => Promise.resolve(ok(null)),
  };
}
