/**
 * Entwurf einer Schriftfeldvorlage mit eigenem Undo (M15, contracts/templateEditor.ts, ADR 0096). Reine
 * Funktionen; alle Maße werden auf ganze 1/100 mm gerundet.
 */
import type { EcadError } from '../contracts/errors';
import type { Box, Point } from '../contracts/geometry';
import type {
  TemplateDraftEditor,
  TemplateDraftOperations,
  TemplateEditorFunctions,
  TemplateElementRef,
} from '../contracts/templateEditor';
import type { TemplateField, TemplateGraphic, TitleBlockDefinition } from '../contracts/titleBlock';
import { updateTitleBlockTemplate } from '../commands/templates';
import { roundDeep } from '../commands/helpers';
import { canonicalEquals } from '../model/canonical';
import { validateTitleBlockDefinition } from '../model/validate';
import { ecadError, err, ok } from '../result';
import { listTemplateSources } from './sources';
import { checkTemplateFit, getTemplateUsage } from './templateUsage';

export const TemplateDraftUndoLimit = 200;

export function createTemplateDraftEditor(initial: TitleBlockDefinition): TemplateDraftEditor {
  let draft = initial;
  const undoStack: TitleBlockDefinition[] = [];
  const redoStack: TitleBlockDefinition[] = [];
  const listeners = new Set<(d: TitleBlockDefinition) => void>();
  const emit = (): void => {
    for (const l of [...listeners]) l(draft);
  };
  const invalid = (reason: string): EcadError =>
    ecadError('VALIDATION_FAILED', { reason }, reason);
  return {
    getDraft: () => draft,
    apply(labelKey, update) {
      if (labelKey.trim() === '') return err(invalid('emptyLabel'));
      const next = update(draft);
      if (next === draft || canonicalEquals(next, draft)) return ok(undefined);
      const checked = validateTitleBlockDefinition(next);
      if (!checked.ok) return checked;
      undoStack.push(draft);
      if (undoStack.length > TemplateDraftUndoLimit) undoStack.shift();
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
    onChanged(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

type TitleBlock = TitleBlockDefinition['titleBlock'];

const withBlock = (
  draft: TitleBlockDefinition,
  patch: Partial<TitleBlock>,
): TitleBlockDefinition => ({ ...draft, titleBlock: { ...draft.titleBlock, ...patch } });

/** Wendet `graphic` bzw. `field` auf die genannten Elemente an; unbekannte Verweise bleiben ohne Wirkung. */
function mapElements(
  draft: TitleBlockDefinition,
  refs: readonly TemplateElementRef[],
  graphic: (g: TemplateGraphic) => TemplateGraphic,
  field: (f: TemplateField) => TemplateField,
): TitleBlockDefinition {
  const indices = new Set(refs.flatMap((r) => (r.type === 'graphic' ? [r.index] : [])));
  const keys = new Set(refs.flatMap((r) => (r.type === 'field' ? [r.key] : [])));
  return withBlock(draft, {
    graphics: draft.titleBlock.graphics.map((g, i) => (indices.has(i) ? graphic(g) : g)),
    fields: draft.titleBlock.fields.map((f) => (keys.has(f.key) ? field(f) : f)),
  });
}

function translateGraphic(g: TemplateGraphic, delta: Point): TemplateGraphic {
  const move = (p: Point): Point => ({ x: p.x + delta.x, y: p.y + delta.y });
  switch (g.kind) {
    case 'line':
      return { ...g, start: move(g.start), end: move(g.end) };
    case 'rectangle':
    case 'image':
      return { ...g, origin: move(g.origin) };
    case 'text':
      return { ...g, position: move(g.position) };
  }
}

/** Anker eines Texts im umschließenden Kasten nach seiner Ausrichtung. */
function anchorIn(box: Box, t: Pick<TemplateField, 'hAlign' | 'vAlign'>): Point {
  const x =
    t.hAlign === 'left' ? box.minX : t.hAlign === 'right' ? box.maxX : (box.minX + box.maxX) / 2;
  const y =
    t.vAlign === 'top'
      ? box.minY
      : t.vAlign === 'middle'
        ? (box.minY + box.maxY) / 2
        : box.maxY;
  return roundDeep({ x, y });
}

function resizeGraphic(g: TemplateGraphic, box: Box): TemplateGraphic {
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  const origin = { x: box.minX, y: box.minY };
  switch (g.kind) {
    case 'rectangle':
      return roundDeep({ ...g, origin, width, height });
    case 'image': {
      const scale = Math.min(width / g.width, height / g.height);
      return roundDeep({ ...g, origin, width: g.width * scale, height: g.height * scale });
    }
    case 'line': {
      // Die Endpunkte behalten ihre Lage im Kasten; eine Achse ohne Ausdehnung bleibt an dessen Anfang.
      const axis = (v: number, a: number, b: number, min: number, size: number): number =>
        a === b ? min : min + ((v - Math.min(a, b)) / Math.abs(b - a)) * size;
      const map = (p: Point): Point => ({
        x: axis(p.x, g.start.x, g.end.x, box.minX, width),
        y: axis(p.y, g.start.y, g.end.y, box.minY, height),
      });
      return roundDeep({ ...g, start: map(g.start), end: map(g.end) });
    }
    case 'text':
      return { ...g, position: anchorIn(box, g) };
  }
}

function freeFieldKey(fields: readonly TemplateField[]): string {
  const taken = new Set(fields.map((f) => f.key));
  let n = 1;
  while (taken.has(`field${String(n)}`)) n++;
  return `field${String(n)}`;
}

export const templateDraftOperations: TemplateDraftOperations = {
  addGraphic: (draft, graphic) =>
    withBlock(draft, { graphics: [...draft.titleBlock.graphics, roundDeep(graphic)] }),
  addField: (draft, field) =>
    withBlock(draft, {
      fields: [
        ...draft.titleBlock.fields,
        { ...roundDeep(field), key: freeFieldKey(draft.titleBlock.fields) },
      ],
    }),
  updateElement: (draft, ref, patch) => {
    const values = roundDeep(patch) as Record<string, unknown>;
    return mapElements(
      draft,
      [ref],
      (g) => {
        const next = { ...g, ...values, kind: g.kind } as TemplateGraphic;
        // Ein geänderter Beschriftungstext folgt nicht mehr der Sprache.
        return g.kind === 'text' &&
          next.kind === 'text' &&
          next.content !== g.content &&
          values['labelKey'] === undefined
          ? { ...next, labelKey: null }
          : next;
      },
      (f) => ({ ...f, ...values, key: f.key }),
    );
  },
  moveElements: (draft, refs, delta) => {
    const by = roundDeep(delta);
    return mapElements(
      draft,
      refs,
      (g) => translateGraphic(g, by),
      (f) => ({ ...f, position: { x: f.position.x + by.x, y: f.position.y + by.y } }),
    );
  },
  resizeElement: (draft, ref, box) =>
    mapElements(
      draft,
      [ref],
      (g) => resizeGraphic(g, box),
      (f) => ({
        ...f,
        position: anchorIn(box, f),
        maxWidth: Math.round(box.maxX - box.minX),
      }),
    ),
  deleteElements: (draft, refs) => {
    const indices = new Set(refs.flatMap((r) => (r.type === 'graphic' ? [r.index] : [])));
    const keys = new Set(refs.flatMap((r) => (r.type === 'field' ? [r.key] : [])));
    return withBlock(draft, {
      graphics: draft.titleBlock.graphics.filter((_, i) => !indices.has(i)),
      fields: draft.titleBlock.fields.filter((f) => !keys.has(f.key)),
    });
  },
  setFrame: (draft, patch) => {
    const frame = { ...draft.frame, ...roundDeep(patch) };
    // `columnCount: undefined` heißt „wieder nach Zielweite“; der Schlüssel entfällt.
    if (frame.zones !== null && frame.zones.columnCount === undefined) {
      const { columnCount: _none, ...zones } = frame.zones;
      return { ...draft, frame: { ...frame, zones } };
    }
    return { ...draft, frame };
  },
  setSize: (draft, width, height) =>
    withBlock(draft, { width: Math.round(width), height: Math.round(height) }),
};

export const templateEditorFunctions: TemplateEditorFunctions = {
  createDraftEditor: createTemplateDraftEditor,
  listSources: listTemplateSources,
  getUsage: getTemplateUsage,
  checkFit: checkTemplateFit,
  updateTemplate: updateTitleBlockTemplate,
};
