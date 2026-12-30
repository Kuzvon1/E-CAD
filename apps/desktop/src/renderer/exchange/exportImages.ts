/** Bilder eines Exports oder Drucks (M15, ADR 0094). */
import { collectImageRefs } from '@ecad/core';
import type { DocumentState, ImageRef, PageDisplayList } from '@ecad/core/contracts';

/** Alle Bilder des Projekts: Main hält die vorhandenen fest, die Ausgabe nimmt nur die gezeichneten. */
export function projectImageHashes(state: DocumentState): string[] {
  return collectImageRefs({
    pageObjects: state.pageObjects.values(),
    titleBlockTemplates: state.titleBlockTemplates.values(),
  }).map((ref) => ref.hash);
}

/** Bildverweise der Blätter, ohne Doppel. */
export function pageImageRefs(pages: readonly PageDisplayList[]): ImageRef[] {
  const refs = new Map<string, ImageRef>();
  for (const page of pages) {
    for (const item of page.items) {
      for (const command of item.commands) {
        if (command.op === 'image') refs.set(command.image.hash, command.image);
      }
    }
  }
  return [...refs.values()];
}
