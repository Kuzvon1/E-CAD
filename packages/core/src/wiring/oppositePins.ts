import type { OppositePins, ResolveOppositePins } from '../contracts/placementWiring';
import type { SymbolDefinition } from '../contracts/symbol';
import { resolvePotentialPaths } from '../rules/connectivityRules';
import { transformSymbolDirection, transformSymbolPoint } from '../symbols/transform';

/** Wechsler/Umschalter: ein Anschluss gehört zu mehreren Potenzialdurchgängen. */
function isChangeover(definition: SymbolDefinition): boolean {
  const seen = new Set<string>();
  for (const path of resolvePotentialPaths(definition)) {
    for (const id of path) {
      if (seen.has(id)) return true;
      seen.add(id);
    }
  }
  return false;
}

/** Contract `ResolveOppositePins` (placementWiring.ts, ADR 0082). */
export const resolveOppositePins: ResolveOppositePins = (definition, placement) => {
  if (isChangeover(definition)) return [];
  const pins = definition.connections.map((c) => ({
    connectionId: c.id,
    position: transformSymbolPoint(c.position, placement),
    direction: transformSymbolDirection(c.direction, placement),
  }));
  type Pin = (typeof pins)[number];
  const candidates: { first: Pin; second: Pin; distance: number }[] = [];
  for (const first of pins) {
    for (const second of pins) {
      const dx = second.position.x - first.position.x;
      const dy = second.position.y - first.position.y;
      const vertical =
        first.direction === 'up' && second.direction === 'down' && dx === 0 && dy > 0;
      const horizontal =
        first.direction === 'left' && second.direction === 'right' && dy === 0 && dx > 0;
      if (vertical || horizontal) candidates.push({ first, second, distance: dx + dy });
    }
  }
  const order = (a: Pin, b: Pin): number =>
    a.position.y - b.position.y || a.position.x - b.position.x;
  candidates.sort((a, b) => a.distance - b.distance || order(a.first, b.first));
  const used = new Set<string>();
  const out: (OppositePins & { readonly pin: Pin })[] = [];
  for (const { first, second } of candidates) {
    if (used.has(first.connectionId) || used.has(second.connectionId)) continue;
    used.add(first.connectionId);
    used.add(second.connectionId);
    out.push({
      pin: first,
      first: { connectionId: first.connectionId, position: first.position },
      second: { connectionId: second.connectionId, position: second.position },
    });
  }
  out.sort((a, b) => order(a.pin, b.pin));
  return out.map(({ first, second }) => ({ first, second }));
};
