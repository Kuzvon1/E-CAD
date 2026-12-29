import type { Command, DocumentState } from '../contracts/commands';
import { CrossReferencePlacementKeys } from '../contracts/crossReference';
import type { SymbolInstanceObject, SymbolTextPlacement } from '../contracts/device';
import type { EntityId, PageObject } from '../contracts/document';
import type { Point } from '../contracts/geometry';
import type { MovableTextRef, TextPlacementCommandFactories } from '../contracts/textPlacement';
import { ChangeBuilder } from '../commands/builder';
import { failResult, isLayerLocked } from '../commands/helpers';
import { crossReferenceTextSlot } from '../crossReference/layout';
import { ok } from '../result';

/**
 * Befehle zum Verschieben von Texten (M13, ADR 0084): gespeichert wird `textPlacements.<Schlüssel>.offset`
 * bzw. `label.offset`. Ein sichtbarer Text ohne Versatz hat keinen Eintrag.
 */

/** Neuer Eintrag zu Versatz und Sichtbarkeit; `null` = Standard, kein Eintrag nötig. */
function placement(offset: Point, visible: boolean): SymbolTextPlacement | null {
  const x = Math.round(offset.x) + 0;
  const y = Math.round(offset.y) + 0;
  return visible && x === 0 && y === 0 ? null : { offset: { x, y }, visible };
}

function withEntry(
  o: SymbolInstanceObject,
  key: string,
  entry: SymbolTextPlacement | null,
): SymbolInstanceObject {
  const rest = Object.entries(o.textPlacements).filter(([k]) => k !== key);
  if (entry !== null) rest.push([key, entry]);
  return { ...o, textPlacements: Object.fromEntries(rest) };
}

/** Schlüssel in `textPlacements`, wenn die Referenz zum Symbol passt, sonst `null`. */
function placementKey(
  state: DocumentState,
  o: SymbolInstanceObject,
  ref: MovableTextRef,
): string | null {
  if (ref.kind === 'contactMirror') {
    return ref.key === '' ? CrossReferencePlacementKeys.contactMirror : null;
  }
  if (ref.kind === 'crossReference') {
    return ref.key === crossReferenceTextSlot(state, o).key ? ref.key : null;
  }
  if (ref.kind !== 'slot') return null;
  const slot = state.projectSymbols
    .get(o.symbolId)
    ?.definition.textSlots.find((s) => s.key === ref.key);
  return slot !== undefined && slot.source !== 'crossReference' ? slot.key : null;
}

/** Objekt mit neuem Versatz bzw. zurückgesetzt (`offset` = null); `null`, wenn die Referenz nicht passt. */
function apply(
  state: DocumentState,
  o: PageObject,
  ref: MovableTextRef,
  offset: Point | null,
): PageObject | null {
  const to = offset ?? { x: 0, y: 0 };
  if (o.kind === 'symbol') {
    const key = placementKey(state, o, ref);
    if (key === null) return null;
    const current = o.textPlacements[key];
    if (offset === null && current === undefined) return o;
    return withEntry(o, key, placement(to, current?.visible ?? true));
  }
  if (
    (o.kind === 'wire' && ref.kind === 'wireLabel') ||
    ((o.kind === 'potentialConnector' || o.kind === 'continuation') &&
      ref.kind === 'connectorLabel')
  ) {
    return { ...o, label: placement(to, o.label?.visible ?? true) };
  }
  return null;
}

/** Objekt zum Ändern (Entwurf), sonst Fehler. */
function editable(state: DocumentState, b: ChangeBuilder, id: EntityId) {
  const o = b.object(id);
  if (o === undefined) return failResult<PageObject>('unknownObject', { id });
  if (isLayerLocked(state, o.layerId)) return failResult<PageObject>('layerLocked', { id });
  return ok(o);
}

/** Contract `TextPlacementCommandFactories.moveText`. */
export function moveText(ref: MovableTextRef, offset: Point, mergeKey?: string): Command {
  return {
    labelKey: 'commands.moveText',
    mergeKey,
    prepare({ state }) {
      if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) {
        return failResult('invalidOffset');
      }
      const b = new ChangeBuilder(state);
      const o = editable(state, b, ref.objectId);
      if (!o.ok) return o;
      const next = apply(state, o.value, ref, offset);
      if (next === null) return failResult('unknownTextSlot', { id: ref.objectId });
      b.putObject(next);
      return ok(b.build());
    },
  };
}

/** Contract `TextPlacementCommandFactories.resetTexts`. */
export function resetTexts(refs: readonly MovableTextRef[]): Command {
  return {
    labelKey: 'commands.resetTexts',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      for (const ref of refs) {
        const o = editable(state, b, ref.objectId);
        if (!o.ok) return o;
        const next = apply(state, o.value, ref, null);
        if (next === null) return failResult('unknownTextSlot', { id: ref.objectId });
        b.putObject(next);
      }
      return ok(b.build());
    },
  };
}

/** Alle Einträge eines Objekts zurücksetzen, Ausgeblendetes bleibt ausgeblendet. */
function resetAll(o: PageObject): PageObject {
  const zero = { x: 0, y: 0 };
  switch (o.kind) {
    case 'symbol': {
      const kept = Object.entries(o.textPlacements).flatMap(([key, p]) =>
        p.visible ? [] : [[key, { offset: zero, visible: false }] as const],
      );
      return { ...o, textPlacements: Object.fromEntries(kept) };
    }
    case 'wire':
    case 'potentialConnector':
    case 'continuation':
      return o.label === null ? o : { ...o, label: placement(zero, o.label.visible) };
    default:
      return o;
  }
}

/** Contract `TextPlacementCommandFactories.resetAllTexts`. */
export function resetAllTexts(objectIds: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.resetTexts',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      for (const id of objectIds) {
        const o = editable(state, b, id);
        if (!o.ok) return o;
        b.putObject(resetAll(o.value));
      }
      return ok(b.build());
    },
  };
}

export const textPlacementCommands: TextPlacementCommandFactories = {
  moveText,
  resetTexts,
  resetAllTexts,
};
