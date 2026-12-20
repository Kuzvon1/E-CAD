import { planWireNumbers } from '@ecad/core';
import type {
  ConnectivityModel,
  DocumentState,
  EcadError,
  EntityId,
  WireNumberingRequest,
  WireNumberingScope,
  WireNumberingSettings,
  WireNumberOverwriteMode,
} from '@ecad/core/contracts';

/** Bereich im Nummerierungsdialog. */
export type NumberingScopeChoice = 'project' | 'page' | 'selection';

export interface NumberingChoices {
  readonly scope: NumberingScopeChoice;
  readonly overwrite: WireNumberOverwriteMode;
  /** Nummernvorlage für diesen Lauf (Standard aus den Projekteinstellungen). */
  readonly template: string;
}

export interface NumberingContext {
  readonly pageId: EntityId | null;
  readonly selectedWireIds: readonly EntityId[];
}

/** Bereich als Contract-Wert; `null`, wenn er im Kontext nicht möglich ist. */
export function scopeOf(
  choice: NumberingScopeChoice,
  context: NumberingContext,
): WireNumberingScope | null {
  switch (choice) {
    case 'project':
      return { type: 'project' };
    case 'page':
      return context.pageId === null ? null : { type: 'pages', pageIds: [context.pageId] };
    case 'selection':
      return context.selectedWireIds.length === 0
        ? null
        : { type: 'wires', wireIds: context.selectedWireIds };
  }
}

/** Auftrag für `numberWires`/`planWireNumbers`; Vorlage nur abweichend übergeben. */
export function buildNumberingRequest(
  base: WireNumberingSettings,
  choices: NumberingChoices,
  context: NumberingContext,
): WireNumberingRequest | null {
  const scope = scopeOf(choices.scope, context);
  if (scope === null) return null;
  return choices.template === base.template
    ? { scope, overwrite: choices.overwrite }
    : { scope, overwrite: choices.overwrite, settings: { ...base, template: choices.template } };
}

export type NumberingPreview =
  | {
      readonly ok: true;
      /** Anzahl Leitungen, die eine (neue) Nummer bekommen. */
      readonly count: number;
      /** Vergebene Nummern (eindeutig, natürlich sortiert, höchstens `limit`). */
      readonly samples: readonly string[];
    }
  | { readonly ok: false; readonly error: EcadError };

/** Vorschau im Dialog (rein, über core `planWireNumbers`). */
export function previewNumbering(
  state: DocumentState,
  request: WireNumberingRequest,
  connectivity?: ConnectivityModel,
  limit = 8,
): NumberingPreview {
  const plan = planWireNumbers(state, request, connectivity);
  if (!plan.ok) return { ok: false, error: plan.error };
  let changed = 0;
  const numbers = new Set<string>();
  for (const [id, number] of plan.value) {
    const wire = state.pageObjects.get(id);
    if (wire?.kind === 'wire' && wire.attributes.number === number) continue;
    changed += 1;
    numbers.add(number);
  }
  const samples = [...numbers]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .slice(0, limit);
  return { ok: true, count: changed, samples };
}
