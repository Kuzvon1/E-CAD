import type { CabinetDuctFill } from '../contracts/cabinetLayout';
import type { EntityId } from '../contracts/document';
import type { Coord } from '../contracts/geometry';

/**
 * Fill of one cable duct (ADR 0049): sum of the outer circle areas of the wires at the fullest place,
 * relative to width × depth. Areas are integers in (1/100 mm)², rounded once per wire.
 */

/** One wire running through the duct between two coordinates of the duct axis. */
export interface DuctOccupancy {
  /** Identifies the wire, so that a wire is counted once even with several stretches. */
  readonly wireKey: number | string;
  readonly from: Coord;
  readonly to: Coord;
  /** Outer diameter; `null` = unknown (counted, but not part of the area). */
  readonly diameter: Coord | null;
}

export interface DuctFillInput {
  readonly ductId: EntityId;
  readonly faceWidth: Coord;
  readonly depth: Coord;
  readonly limitPercent: number;
  readonly occupancies: readonly DuctOccupancy[];
}

export function wireArea(diameter: Coord): number {
  return Math.round((Math.PI * diameter * diameter) / 4);
}

/** Largest area sum over all partial stretches; wires that only meet at a point do not add up. */
function maxAreaAlong(occupancies: readonly DuctOccupancy[]): number {
  const events: { readonly at: Coord; readonly delta: number }[] = [];
  for (const { from, to, diameter } of occupancies) {
    if (diameter === null || from === to) continue;
    const area = wireArea(diameter);
    events.push({ at: Math.min(from, to), delta: area });
    events.push({ at: Math.max(from, to), delta: -area });
  }
  // At the same coordinate, wires that end leave before new ones enter.
  events.sort((a, b) => a.at - b.at || a.delta - b.delta);
  let sum = 0;
  let max = 0;
  for (const { delta } of events) {
    sum += delta;
    max = Math.max(max, sum);
  }
  return max;
}

export function computeDuctFill(input: DuctFillInput): CabinetDuctFill {
  const { ductId, faceWidth, depth, limitPercent } = input;
  const present = input.occupancies.filter((o) => o.from !== o.to);
  const wires = new Set(present.map((o) => o.wireKey));
  const unknown = new Set(present.filter((o) => o.diameter === null).map((o) => o.wireKey));
  const maxArea = maxAreaAlong(present);
  const crossSection = faceWidth * depth;
  return {
    ductId,
    wireCount: wires.size,
    unknownDiameterCount: unknown.size,
    maxArea,
    // Round half up in integers.
    fillPermille: Math.floor((maxArea * 2000 + crossSection) / (crossSection * 2)),
    limitPercent,
    exceeded: maxArea * 100 > crossSection * limitPercent,
  };
}
