/** Zeichnung eines Makros mit eingesetzten Werten (Vorschaubild und Vorschau am Cursor). */
import { buildMacroPreview, createDocumentState, err, ok } from '@ecad/core';
import type {
  Box,
  DrawCommand,
  EcadResult,
  Language,
  Macro,
  ProjectInfo,
} from '@ecad/core/contracts';
import { buildPageDisplayList } from '@ecad/render';

export interface MacroDrawing {
  /** Koordinaten relativ zum Bezugspunkt des Makros (Ursprung). */
  readonly commands: readonly DrawCommand[];
  readonly bounds: Box;
}

export interface MacroDrawingContext {
  readonly projectInfo: ProjectInfo;
  readonly translate: (key: string) => string;
  readonly language: Language;
}

export function drawMacro(
  macro: Macro,
  values: Readonly<Record<string, string>>,
  context: MacroDrawingContext,
): EcadResult<MacroDrawing> {
  const preview = buildMacroPreview(macro, values);
  if (!preview.ok) return err(preview.error);
  const state = createDocumentState(preview.value.snapshot);
  if (!state.ok) return err(state.error);
  const list = buildPageDisplayList(preview.value.pageId, {
    state: state.value,
    projectInfo: context.projectInfo,
    translate: context.translate,
    language: context.language,
    purpose: 'screen',
  });
  const items = list.items.filter((item) => item.source.type !== 'sheet');
  const bounds = items.reduce<Box>(
    (box, item) => ({
      minX: Math.min(box.minX, item.bounds.minX),
      minY: Math.min(box.minY, item.bounds.minY),
      maxX: Math.max(box.maxX, item.bounds.maxX),
      maxY: Math.max(box.maxY, item.bounds.maxY),
    }),
    { minX: 0, minY: 0, maxX: preview.value.size.width, maxY: preview.value.size.height },
  );
  return ok({ commands: items.flatMap((item) => item.commands), bounds });
}
