/**
 * Nicht gespeicherter Entwurf je Projekt im `localStorage`: Er übersteht Projektwechsel, Beenden und Absturz und wird
 * beim nächsten Öffnen des Projekts angeboten.
 */
import { validateTitleBlockDefinition } from '@ecad/core';
import type { TitleBlockDefinition } from '@ecad/core/contracts';
import { removeDraftImages } from './draftImages';

export interface StoredDraft {
  readonly templateId: string;
  /** Noch nicht angelegte Kopie von `templateId`. */
  readonly copy: boolean;
  readonly name: string;
  readonly baseName: string;
  /** Fassung, von der die Bearbeitung ausging. */
  readonly base: TitleBlockDefinition;
  readonly draft: TitleBlockDefinition;
}

export const DraftStorageKey = 'ecad.templateDrafts';

function readAll(): Record<string, StoredDraft> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(DraftStorageKey) ?? '{}');
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, StoredDraft>)
      : {};
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, StoredDraft>): void {
  try {
    if (Object.keys(all).length === 0) window.localStorage.removeItem(DraftStorageKey);
    else window.localStorage.setItem(DraftStorageKey, JSON.stringify(all));
  } catch {
    // Voller Speicher: Der Entwurf bleibt im Fenster.
  }
}

export function loadDraft(projectId: string): StoredDraft | null {
  const stored = readAll()[projectId];
  if (stored === undefined) return null;
  const usable =
    typeof stored.templateId === 'string' &&
    typeof stored.name === 'string' &&
    typeof stored.baseName === 'string' &&
    validateTitleBlockDefinition(stored.base).ok &&
    validateTitleBlockDefinition(stored.draft).ok;
  return usable ? stored : null;
}

export function storeDraft(projectId: string, draft: StoredDraft): void {
  writeAll({ ...readAll(), [projectId]: draft });
}

export function removeDraft(projectId: string): void {
  const { [projectId]: _removed, ...rest } = readAll();
  writeAll(rest);
  void removeDraftImages(projectId);
}
