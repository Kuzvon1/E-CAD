/**
 * Vorschau für Einsetzen und Verbinden (M13 T5, ADR 0082/0083): Teile für `planPlacementWiring` und die
 * Zeichenbefehle des Plans. Die Zeichenfläche malt die Vorschau einfarbig (`OverlayColors.preview`), deshalb
 * unterscheidet allein die Form:
 * - verbleibende Teile einer aufgetrennten Leitung: Doppellinie beidseits der Leitung, an den Schnitten ein Querstrich,
 * - herausfallendes Stück: Zickzack,
 * - neue Leitung: gestrichelt, mit Ringen an beiden Enden.
 */
import type {
  ChangeSet,
  DocumentState,
  DrawCommand,
  EntityId,
  PlacementPart,
  PlacementWiringPlan,
  Point,
  ResolvedStroke,
} from '@ecad/core/contracts';
import { applyChangeSet, wirePoints } from '@ecad/core';
import type { ConnectorPlacement } from './connectorTool';
import { polylineCommand } from './wireEdit';

export function connectorPart(
  placement: ConnectorPlacement,
  ref: string,
  position: Point,
): PlacementPart {
  if (placement.kind === 'continuation') {
    return {
      kind: 'continuation',
      ref,
      position,
      direction: placement.direction,
      name: placement.name.trim(),
    };
  }
  const potential = placement.potential;
  return {
    kind: 'potentialConnector',
    ref,
    position,
    direction: placement.direction,
    potential:
      potential.type === 'existing' ? potential.potentialId : `new:${potential.definition.name}`,
  };
}

/**
 * Symbole, die ein Befehl (Einfügen, Makro) anlegen würde und die `wirePlacedObjects` einsetzen darf: ohne
 * mitgebrachte Leitung. Lage relativ zu `origin`.
 */
export function createdSymbolParts(
  state: DocumentState,
  changes: ChangeSet,
  origin: Point,
): PlacementPart[] {
  const definitions = new Map(state.projectSymbols);
  const wired = new Set<EntityId>();
  for (const change of changes.changes) {
    if (change.kind === 'projectSymbol' && change.after !== null) {
      definitions.set(change.id, change.after);
    }
    if (change.kind === 'pageObject' && change.after?.kind === 'wire') {
      for (const end of [change.after.from, change.after.to]) {
        if (end.type === 'connection') wired.add(end.objectId);
      }
    }
  }
  const parts: PlacementPart[] = [];
  for (const change of changes.changes) {
    if (change.kind !== 'pageObject' || change.before !== null) continue;
    const object = change.after;
    if (object?.kind !== 'symbol' || wired.has(object.id)) continue;
    const definition = definitions.get(object.symbolId)?.definition;
    if (definition === undefined) continue;
    parts.push({
      kind: 'symbol',
      ref: object.id,
      definition,
      placement: {
        position: { x: object.position.x - origin.x, y: object.position.y - origin.y },
        rotation: object.rotation,
        mirrored: object.mirrored,
      },
    });
  }
  return parts;
}

export function moveParts(parts: readonly PlacementPart[], by: Point): PlacementPart[] {
  const shift = (p: Point): Point => ({ x: p.x + by.x, y: p.y + by.y });
  return parts.map((part) =>
    part.kind === 'symbol'
      ? { ...part, placement: { ...part.placement, position: shift(part.placement.position) } }
      : { ...part, position: shift(part.position) },
  );
}

/**
 * Beschränkt den Plan auf das, was der Befehl tatsächlich täte (`changes` aus einem Probelauf). Nötig bei
 * Klemmen mit Leistenzuordnung: Ihre Potenziale kennt erst der Befehl (T2).
 */
export function confirmedPlan(
  plan: PlacementWiringPlan,
  state: DocumentState,
  changes: ChangeSet,
): PlacementWiringPlan {
  const applied = applyChangeSet(state, changes);
  if (!applied.ok) return plan;
  const after = applied.value;
  const changed = new Set<EntityId>();
  const added = new Set<string>();
  const span = (points: readonly Point[]): string =>
    [points[0], points[points.length - 1]]
      .map((p) => `${String(p?.x)},${String(p?.y)}`)
      .sort()
      .join(';');
  for (const change of changes.changes) {
    if (change.kind !== 'pageObject') continue;
    if (change.before !== null) changed.add(change.id);
    else if (change.after?.kind === 'wire') added.add(span(wirePoints(after, change.after)));
  }
  return {
    insertions: plan.insertions.filter((i) => changed.has(i.wireId)),
    connections: plan.connections.filter((c) => added.has(span(c.points))),
  };
}

// --- Zeichnen ---------------------------------------------------------------------------------------

/** Ersetzt die Zeichenfläche durch ihre Vorschaufarbe. */
const stroke = (width: number): ResolvedStroke => ({
  color: '#e37400',
  width: Math.max(1, Math.round(width)),
  lineType: 'solid',
});

const line = (a: Point, b: Point, s: ResolvedStroke): DrawCommand => ({
  op: 'line',
  x1: Math.round(a.x),
  y1: Math.round(a.y),
  x2: Math.round(b.x),
  y2: Math.round(b.y),
  stroke: s,
});

/** Strecke als einzelne Striche fester Länge (das Muster der Linienarten hängt an der Breite). */
function dashes(a: Point, b: Point, dash: number, gap: number, s: ResolvedStroke): DrawCommand[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length === 0) return [];
  // Sehr lange Strecken: gröber stricheln, damit die Befehlsliste klein bleibt.
  const scale = Math.max(1, length / ((dash + gap) * 200));
  const at = (d: number): Point => ({
    x: a.x + ((b.x - a.x) * d) / length,
    y: a.y + ((b.y - a.y) * d) / length,
  });
  const out: DrawCommand[] = [];
  for (let d = 0; d < length; d += (dash + gap) * scale) {
    out.push(line(at(d), at(Math.min(length, d + dash * scale)), s));
  }
  return out;
}

/** Zickzack entlang der Strecke. */
function zigzag(
  a: Point,
  b: Point,
  step: number,
  height: number,
  s: ResolvedStroke,
): DrawCommand[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length === 0) return [];
  const n = Math.max(2, Math.min(200, Math.round(length / step)));
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const points = Array.from({ length: n + 1 }, (_, i) => {
    const d = (length * i) / n;
    const off = i === 0 || i === n ? 0 : i % 2 === 0 ? -height : height;
    return { x: Math.round(a.x + ux * d - uy * off), y: Math.round(a.y + uy * d + ux * off) };
  });
  return polylineCommand(points, s);
}

/** Zwei Linien im Abstand `gap` beidseits jedes Segments. */
function rails(points: readonly Point[], gap: number, s: ResolvedStroke): DrawCommand[] {
  const out: DrawCommand[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a === undefined || b === undefined) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const dx = (-(b.y - a.y) / length) * gap;
    const dy = ((b.x - a.x) / length) * gap;
    for (const side of [1, -1]) {
      const shift = (p: Point): Point => ({ x: p.x + side * dx, y: p.y + side * dy });
      out.push(line(shift(a), shift(b), s));
    }
  }
  return out;
}

/** Zeichenbefehle des Plans; `px` = Seiteneinheiten je Bildschirmpixel. */
export function planCommands(plan: PlacementWiringPlan, px: number): DrawCommand[] {
  const out: DrawCommand[] = [];
  for (const insertion of plan.insertions) {
    for (const piece of insertion.pieces) out.push(...rails(piece, 4 * px, stroke(1.5 * px)));
    for (const cut of insertion.cuts) {
      out.push(...zigzag(cut.enter, cut.exit, 5 * px, 4 * px, stroke(1.5 * px)));
      const horizontal = cut.enter.y === cut.exit.y;
      for (const p of [cut.enter, cut.exit]) {
        const half = { x: horizontal ? 0 : 9 * px, y: horizontal ? 9 * px : 0 };
        out.push(
          line(
            { x: p.x - half.x, y: p.y - half.y },
            { x: p.x + half.x, y: p.y + half.y },
            stroke(3 * px),
          ),
        );
      }
    }
  }
  for (const connection of plan.connections) {
    const [from, to] = connection.points;
    out.push(...dashes(from, to, 7 * px, 4 * px, stroke(3 * px)));
    for (const p of connection.points) {
      out.push({
        op: 'circle',
        cx: p.x,
        cy: p.y,
        r: Math.max(1, Math.round(5 * px)),
        stroke: stroke(2 * px),
        fill: null,
      });
    }
  }
  return out;
}
