import type { EntityChange } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { EntityId, Layer, Page, PageObject, StructureNode } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type { EcadError, EcadResult } from '../contracts/errors';
import { CrossReferencePlacementKeys } from '../contracts/crossReference';
import { invalidChange } from '../model/validate';
import { err } from '../result';

/** Fehler `INVALID_DOCUMENT_CHANGE` mit `params.reason` (und optional weiteren Parametern). */
export function fail(
  reason: string,
  params?: Readonly<Record<string, string | number | boolean>>,
): EcadError {
  return invalidChange(reason, undefined, params);
}

export function failResult<T>(
  reason: string,
  params?: Readonly<Record<string, string | number | boolean>>,
): EcadResult<T> {
  return err(fail(reason, params));
}

const ReservedPlacementKeys: ReadonlySet<string> = new Set(
  Object.values(CrossReferencePlacementKeys),
);

/**
 * Darf ein `textPlacements`-Schlüssel an einer Instanz bleiben? Ja, wenn das Symbol einen gleichnamigen
 * Textplatzhalter hat oder der Schlüssel für Querverweise reserviert ist (`CrossReferencePlacementKeys`,
 * ADR 0026/0027) – reservierte Schlüssel überleben Eigenschaften, Zwischenablage und Projektsymbol-Updates.
 */
export function isKeptPlacementKey(slotKeys: ReadonlySet<string>, key: string): boolean {
  return slotKeys.has(key) || ReservedPlacementKeys.has(key);
}

/** Rundet jede Zahl in einer (verschachtelten) Struktur auf eine Ganzzahl (ADR 0008: alle Modellzahlen sind ganzzahlig). */
export function roundDeep<T>(value: T): T {
  if (typeof value === 'number') return (Math.round(value) + 0) as T;
  if (Array.isArray(value)) return value.map((v) => roundDeep(v as unknown)) as T;
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = roundDeep(v);
    return out as T;
  }
  return value;
}

export function pageObjectChange(
  before: PageObject | null,
  after: PageObject | null,
): EntityChange {
  const id = (after ?? before)?.id ?? '';
  return { kind: 'pageObject', id, before, after };
}

export function isLayerLocked(state: DocumentState, layerId: EntityId): boolean {
  return state.layers.get(layerId)?.locked === true;
}

export function lookupObject(state: DocumentState, id: EntityId): EcadResult<PageObject> {
  const o = state.pageObjects.get(id);
  if (o === undefined) return failResult('unknownObject', { id });
  if (isLayerLocked(state, o.layerId)) return failResult('layerLocked', { id });
  return { ok: true, value: o };
}

export function lookupPage(state: DocumentState, id: EntityId): EcadResult<Page> {
  const p = state.pages.get(id);
  if (p === undefined) return failResult('unknownPage', { id });
  return { ok: true, value: p };
}

export function lookupLayer(state: DocumentState, id: EntityId): EcadResult<Layer> {
  const l = state.layers.get(id);
  if (l === undefined) return failResult('unknownLayer', { id });
  return { ok: true, value: l };
}

export function lookupNode(state: DocumentState, id: EntityId): EcadResult<StructureNode> {
  const n = state.structureNodes.get(id);
  if (n === undefined) return failResult('unknownStructureNode', { id });
  return { ok: true, value: n };
}

/** Standardlayer des Dokuments (immer vorhanden, `graphics`). */
export function graphicsLayerId(): EntityId {
  return BuiltinIds.layers.graphics;
}

/** Nächste freie Seitennummer für (Funktion, Ort): größte vorhandene + 1, mindestens 1. */
export function nextPageNumber(
  state: DocumentState,
  functionNodeId: EntityId | null,
  locationNodeId: EntityId | null,
  exceptPageId?: EntityId,
): number {
  let max = 0;
  for (const p of state.pages.values()) {
    if (p.id === exceptPageId) continue;
    if (
      p.functionNodeId === functionNodeId &&
      p.locationNodeId === locationNodeId &&
      p.number > max
    )
      max = p.number;
  }
  return max + 1;
}

export function hasPageNumber(
  state: DocumentState,
  functionNodeId: EntityId | null,
  locationNodeId: EntityId | null,
  number: number,
  exceptPageId?: EntityId,
): boolean {
  for (const p of state.pages.values()) {
    if (p.id === exceptPageId) continue;
    if (
      p.functionNodeId === functionNodeId &&
      p.locationNodeId === locationNodeId &&
      p.number === number
    )
      return true;
  }
  return false;
}
