/** Eigenschaftenfenster und Kontextmenü bitten `ImageHost`, das Bild eines Objekts zu ersetzen. */
import type { EntityId } from '@ecad/core/contracts';

const listeners = new Set<(objectId: EntityId) => void>();

export function requestReplaceImage(objectId: EntityId): void {
  for (const listener of [...listeners]) listener(objectId);
}

export function onReplaceImageRequest(listener: (objectId: EntityId) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
