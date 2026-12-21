import { assignedWireIds, findWiresCrossingSegment, placeCableDefinition } from '@ecad/core';
import type {
  CableCommandFactories,
  CoreAssignmentStrategy,
  DocumentState,
  DrawCommand,
  EntityId,
  Point,
} from '@ecad/core/contracts';
import { PreviewStroke } from './tools';

/** Kabelwahl des Werkzeugs „Kabeldefinitionslinie“ (vorhandenes oder neues Kabel) und Strategie. */
export interface CableLineRequest {
  readonly cable: Parameters<CableCommandFactories['placeCableDefinition']>[0]['cable'];
  readonly strategy: CoreAssignmentStrategy;
}

/** Vorschau: gekreuzte Leitungen (Reihenfolge ab Anfang) und die Ader, die sie beim Absetzen bekämen. */
export interface CableLinePreview {
  readonly start: Point;
  readonly end: Point;
  readonly crossed: readonly { readonly wireId: EntityId; readonly point: Point }[];
  /** Leitung → Aderbezeichnung (nur Leitungen, die eine Ader bekämen). */
  readonly assigned: ReadonlyMap<EntityId, string>;
  /** Leitungen, die schon eine Ader haben (bleiben unverändert) → deren Bezeichnung. */
  readonly existing: ReadonlyMap<EntityId, string>;
}

/**
 * Trockenlauf von `placeCableDefinition` (dieselbe Logik wie beim Absetzen, ohne das Dokument zu ändern):
 * welche Leitungen werden gekreuzt, welche Ader bekäme jede. Deterministische Platzhalter-IDs.
 */
export function cableLinePreview(
  state: DocumentState,
  pageId: EntityId,
  start: Point,
  end: Point,
  request: CableLineRequest,
): CableLinePreview {
  const crossed = findWiresCrossingSegment(state, pageId, start, end);
  const assigned = new Map<EntityId, string>();
  const existing = new Map<EntityId, string>();
  for (const hit of crossed) {
    const w = state.pageObjects.get(hit.wireId);
    if (w?.kind !== 'wire' || w.cableCoreId === undefined) continue;
    existing.set(hit.wireId, state.cableCores.get(w.cableCoreId)?.designation ?? '?');
  }
  if (crossed.length > 0 && (start.x !== end.x || start.y !== end.y)) {
    let n = 0;
    const generateId = (): EntityId => {
      n += 1;
      return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
    };
    const prepared = placeCableDefinition({
      pageId,
      start,
      end,
      cable: request.cable,
      assignCrossedWires: true,
      strategy: request.strategy,
    }).prepare({ state, generateId });
    if (prepared.ok) {
      const newCores = new Map<EntityId, string>();
      for (const c of prepared.value.changes) {
        if (c.kind === 'cableCore' && c.after !== null) newCores.set(c.id, c.after.designation);
      }
      const ids = new Set(assignedWireIds(prepared.value));
      for (const c of prepared.value.changes) {
        if (c.kind !== 'pageObject' || !ids.has(c.id) || c.after?.kind !== 'wire') continue;
        const coreId = c.after.cableCoreId;
        if (coreId === undefined) continue;
        assigned.set(
          c.id,
          newCores.get(coreId) ?? state.cableCores.get(coreId)?.designation ?? '?',
        );
      }
    }
  }
  return { start, end, crossed, assigned, existing };
}

const MarkerRadius = 60;

/** Overlay-Befehle der Vorschau: Linie, Marke je gekreuzter Leitung, Aderbezeichnung daneben. */
export function cableLinePreviewCommands(
  preview: CableLinePreview,
  textHeight: number,
): DrawCommand[] {
  const stroke = PreviewStroke;
  const out: DrawCommand[] = [
    {
      op: 'line',
      x1: preview.start.x,
      y1: preview.start.y,
      x2: preview.end.x,
      y2: preview.end.y,
      stroke,
    },
  ];
  for (const hit of preview.crossed) {
    const label = preview.assigned.get(hit.wireId) ?? preview.existing.get(hit.wireId);
    const fresh = preview.assigned.has(hit.wireId);
    out.push({
      op: 'circle',
      cx: hit.point.x,
      cy: hit.point.y,
      r: MarkerRadius,
      stroke,
      fill: fresh ? stroke.color : null,
    });
    if (label !== undefined) {
      out.push({
        op: 'text',
        x: hit.point.x + MarkerRadius * 2,
        y: hit.point.y - MarkerRadius * 2,
        text: fresh ? label : `(${label})`,
        height: textHeight,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        color: stroke.color,
        scaleX: 1,
      });
    }
  }
  return out;
}
