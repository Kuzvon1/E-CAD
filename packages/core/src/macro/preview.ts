import type { BuildMacroPreview } from '../contracts/macro';
import { clipboardBox } from '../commands/clipboard';
import { translatePageObject } from '../commands/objects';
import { createDocumentState, toDocumentSnapshot } from '../model/state';
import { err, ok } from '../result';
import { macroSnapshot } from './document';
import { applyValues, macroError, resolveValues } from './placeholders';

/**
 * Makro mit eingesetzten Werten als Dokument mit einer Seite (contracts/macro.ts `BuildMacroPreview`). Der
 * Bezugspunkt des Makros liegt im Ursprung: Die Vorschau am Cursor zeichnet die Seite um den Zielpunkt versetzt.
 */
export const buildMacroPreview: BuildMacroPreview = (macro, values) => {
  const resolved = resolveValues(macro, values);
  if (!resolved.ok) return err(resolved.error);
  const content = applyValues(macro, resolved.values);
  const { x, y } = content.anchor;
  const moved = {
    ...content,
    objects: content.objects.map((o) => translatePageObject(o, -x, -y)),
  };
  const pageId = moved.objects[0]?.pageId ?? '';
  const loaded = createDocumentState(macroSnapshot(moved, macro.discipline, pageId));
  if (!loaded.ok) return err(macroError('macroInvalid', { field: 'values' }));
  const state = loaded.value;
  let width = 0;
  let height = 0;
  for (const o of state.pageObjects.values()) {
    const box = clipboardBox(state, o);
    width = Math.max(width, box.maxX);
    height = Math.max(height, box.maxY);
  }
  return ok({
    snapshot: toDocumentSnapshot(state, 'macro-preview', 0),
    pageId,
    size: { width, height },
  });
};
