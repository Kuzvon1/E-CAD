import {
  SymbolLimits,
  ecadError,
  err,
  ok,
  validateSymbolDefinition,
  type EcadResult,
  type SymbolDefinition,
  type SymbolDraftEditor,
  type Unsubscribe,
} from '@ecad/core';
import { followPassages } from './passages';

/** Maximale Zahl der Undo-Schritte. */
export const DraftUndoLimit = 200;

/**
 * Entwuerfe duerfen unvollstaendig sein (noch keine Grafik, Name gerade leer), muessen aber sonst
 * strukturell gueltig bleiben (Limits, Raster, eindeutige IDs). Dazu wird eine Kopie mit Platzhaltern
 * fuer genau diese Luecken geprueft; `validate()` prueft den Entwurf selbst streng.
 */
function validateLenient(def: SymbolDefinition, grid: number): EcadResult<SymbolDefinition> {
  const patched: SymbolDefinition = {
    ...def,
    name: {
      de: def.name.de.trim() === '' ? 'x' : def.name.de,
      en: def.name.en.trim() === '' ? 'x' : def.name.en,
    },
    graphics:
      def.graphics.length > 0
        ? def.graphics
        : [
            {
              kind: 'line',
              start: { x: 0, y: 0 },
              end: { x: 1, y: 0 },
              stroke: { width: null, lineType: null },
            },
          ],
  };
  const r = validateSymbolDefinition(patched, grid);
  return r.ok ? ok(def) : r;
}

/**
 * Editor fuer einen Symbolentwurf mit eigenem Undo/Redo (Schnappschuesse, max. `DraftUndoLimit`).
 * `connectionGrid` > 0 ganzzahlig, sonst Programmierfehler (wirft).
 */
export function createSymbolDraftEditor(
  initial: SymbolDefinition,
  connectionGrid: number,
): SymbolDraftEditor {
  if (!Number.isSafeInteger(connectionGrid) || connectionGrid < 1)
    throw new RangeError('connectionGrid muss eine positive Ganzzahl sein');
  let draft = initial;
  const undoStack: SymbolDefinition[] = [];
  const redoStack: SymbolDefinition[] = [];
  const listeners = new Set<(d: SymbolDefinition) => void>();
  const emit = (): void => {
    for (const l of [...listeners]) l(draft);
  };

  return {
    connectionGrid,
    getDraft: () => draft,
    apply(labelKey, update) {
      if (labelKey.trim() === '')
        return err(ecadError('VALIDATION_FAILED', { reason: 'emptyLabel' }, 'empty undo label'));
      const next = followPassages(draft, update(draft));
      if (next === draft) return ok(undefined);
      if (next.graphics.length > SymbolLimits.maxGraphics)
        return err(ecadError('INVALID_SYMBOL_LIBRARY', { reason: 'tooMany', field: 'graphics' }));
      const v = validateLenient(next, connectionGrid);
      if (!v.ok) return v;
      undoStack.push(draft);
      if (undoStack.length > DraftUndoLimit) undoStack.shift();
      redoStack.length = 0;
      draft = next;
      emit();
      return ok(undefined);
    },
    undo() {
      const prev = undoStack.pop();
      if (prev === undefined) return false;
      redoStack.push(draft);
      draft = prev;
      emit();
      return true;
    },
    redo() {
      const next = redoStack.pop();
      if (next === undefined) return false;
      undoStack.push(draft);
      draft = next;
      emit();
      return true;
    },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    validate: () => validateSymbolDefinition(draft, connectionGrid),
    onChanged(listener): Unsubscribe {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
