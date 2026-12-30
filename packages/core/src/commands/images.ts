/** Bildbefehle (M15, contracts/images.ts `ImageCommandFactories`, ADR 0094). */
import type { Command } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { ImageCommandFactories, ImagePlacement, ImageRef } from '../contracts/images';
import { failResult } from './helpers';
import { createObjects, updateObjects } from './objects';

/** Legt ein Bild auf die Seite, oberhalb aller Objekte seines Layers (Standard `graphics`). */
export const placeImage: ImageCommandFactories['placeImage'] = (input) => {
  const { layerId, ...rest } = input;
  return createObjects([
    { kind: 'image', ...rest, ...(layerId === undefined ? {} : { layerId }) },
  ]);
};

/** Rechteck im Seitenverhältnis des neuen Bilds, mittig in das bisherige eingepasst. */
function fitInto(
  old: Pick<ImagePlacement, 'origin' | 'width' | 'height' | 'quarterTurns'>,
  image: ImageRef,
): Pick<ImagePlacement, 'origin' | 'width' | 'height'> {
  const turned = old.quarterTurns % 2 === 1;
  const w = turned ? image.pixelHeight : image.pixelWidth;
  const h = turned ? image.pixelWidth : image.pixelHeight;
  const scale = Math.min(old.width / w, old.height / h);
  const width = Math.round(w * scale);
  const height = Math.round(h * scale);
  return {
    origin: {
      x: old.origin.x + Math.round((old.width - width) / 2),
      y: old.origin.y + Math.round((old.height - height) / 2),
    },
    width,
    height,
  };
}

/**
 * Ändert Lage, Größe oder Bild. Ein neues Bild ohne Angaben zum Rechteck behält Lage und Drehung und wird mit
 * seinem Seitenverhältnis in das bisherige Rechteck eingepasst.
 */
export const updateImage: ImageCommandFactories['updateImage'] = (
  objectId: EntityId,
  patch,
): Command => ({
  labelKey: 'commands.updateImage',
  prepare(context) {
    const o = context.state.pageObjects.get(objectId);
    if (o === undefined) return failResult('unknownObject', { id: objectId });
    if (o.kind !== 'image') return failResult('wrongObjectKind', { id: objectId });
    const keepsBox =
      patch.origin === undefined && patch.width === undefined && patch.height === undefined;
    const fitted =
      patch.image !== undefined && keepsBox && patch.image.hash !== o.image.hash
        ? fitInto({ ...o, quarterTurns: patch.quarterTurns ?? o.quarterTurns }, patch.image)
        : {};
    return updateObjects([{ id: objectId, patch: { ...patch, ...fitted } }]).prepare(context);
  },
});

export const imageCommandFactories: ImageCommandFactories = { placeImage, updateImage };
