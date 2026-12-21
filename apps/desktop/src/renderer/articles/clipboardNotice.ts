import { findClipboardArticleConflicts } from '@ecad/core';
import type { ClipboardPayload, DocumentState } from '@ecad/core/contracts';

type Translate = (key: string, params?: Record<string, string | number>) => string;

/**
 * Hinweis nach dem Einfügen: Artikel der Zwischenablage, die im Zielprojekt schon mit abweichenden Daten
 * vorhanden sind (die Projektkopie bleibt). `null` = kein Hinweis nötig. Der Aufrufer ruft dies mit dem
 * Zustand VOR dem Einfügen und der eingefügten Nutzlast auf.
 */
export function articleConflictNotice(
  state: DocumentState,
  payload: ClipboardPayload,
  t: Translate,
): string | null {
  const conflicts = findClipboardArticleConflicts(state, payload);
  const first = conflicts[0];
  if (first === undefined) return null;
  return t('articles.clipboard.conflict', {
    count: conflicts.length,
    name: `${first.manufacturer} ${first.orderNumber}`,
  });
}
