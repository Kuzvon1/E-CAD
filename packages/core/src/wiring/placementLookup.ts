import { computeConnectivity } from '../connectivity/compute';
import type { DocumentState } from '../contracts/commands';
import type { ConnectivityModel, Net } from '../contracts/connectivity';
import type { EntityId } from '../contracts/document';
import type {
  PageAreaQuery,
  PlacementWiringLookup,
  PotentialKey,
} from '../contracts/placementWiring';
import type { SymbolDefinition } from '../contracts/symbol';
import { createPageQueries } from '../queries/pageQueries';
import { resolveBridgedConnections, resolvePotentialPaths } from '../rules/connectivityRules';
import { approximateTextMetrics } from '../text/metrics';

/**
 * Lesezugriff des Einsetz- und Verbindeplans (placementWiring.ts, M13). Potenziale eines Netzes sind hier
 * bewusst weiter gefasst als in der Netzliste: direkte und weitergegebene, dazu die direkten Potenziale aller
 * Netze, in die das Netz über Schaltglieder speist (ein Kontakt zwischen zwei Potenzialen soll nicht
 * automatisch entstehen, gleich in welcher Reihenfolge gesetzt wird).
 */

/** Alle Anschlüsse, die im Symbol über Brücken und Potenzialdurchgänge erreichbar sind (ungerichtet). */
export function connectedPins(definition: SymbolDefinition, connectionId: string): string[] {
  const links: (readonly string[])[] = [
    ...resolveBridgedConnections(definition),
    ...resolvePotentialPaths(definition),
  ];
  const seen = new Set<string>([connectionId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const group of links) {
      if (!group.some((id) => seen.has(id))) continue;
      for (const id of group) {
        if (!seen.has(id)) {
          seen.add(id);
          grew = true;
        }
      }
    }
  }
  return [...seen].sort();
}

/**
 * Zugriff aus den vorhandenen Abfragen der Oberfläche (`BoundPageQueries`) und dem Verbindungsmodell.
 * `connectivity` darf eine Funktion sein (`() => engine.get()`); sie wird erst bei der ersten Potenzialfrage
 * aufgerufen. Gilt nur für `state`: Nach jeder Änderung neu anlegen (billig).
 */
export function createPlacementWiringLookup(
  state: DocumentState,
  areas: PageAreaQuery,
  connectivity: ConnectivityModel | (() => ConnectivityModel),
): PlacementWiringLookup {
  let model: ConnectivityModel | null = null;
  const net = (): ConnectivityModel =>
    (model ??= typeof connectivity === 'function' ? connectivity() : connectivity);
  const closures = new Map<Net, ReadonlySet<PotentialKey>>();
  let continuations: Map<string, EntityId[]> | null = null;

  const definitionOf = (objectId: EntityId): SymbolDefinition | undefined => {
    const o = state.pageObjects.get(objectId);
    return o?.kind === 'symbol' ? state.projectSymbols.get(o.symbolId)?.definition : undefined;
  };

  const ofNet = (start: Net | undefined): ReadonlySet<PotentialKey> => {
    if (start === undefined) return new Set();
    let known = closures.get(start);
    if (known !== undefined) return known;
    const out = new Set<PotentialKey>([...start.potentialIds, ...start.propagatedPotentialIds]);
    const seen = new Set<Net>([start]);
    const queue: Net[] = [start];
    for (let i = 0; i < queue.length && out.size < 2; i++) {
      for (const pin of queue[i]?.pins ?? []) {
        const definition = definitionOf(pin.objectId);
        if (definition === undefined) continue;
        for (const [source, target] of resolvePotentialPaths(definition)) {
          if (source !== pin.connectionId) continue;
          const next = net().netOfPin(pin.objectId, target);
          if (next === undefined || seen.has(next)) continue;
          seen.add(next);
          queue.push(next);
          for (const id of next.potentialIds) out.add(id);
        }
      }
    }
    known = out;
    closures.set(start, known);
    return known;
  };

  const connector = (objectId: EntityId): ReadonlySet<PotentialKey> => {
    const o = state.pageObjects.get(objectId);
    const out = new Set(ofNet(net().netOfObject(objectId)));
    if (o?.kind === 'potentialConnector') out.add(o.potentialId);
    return out;
  };

  return {
    state,
    objectIdsInBox: (pageId, box) => areas.objectIdsInBox(pageId, box),
    potentialsOfPin(objectId, connectionId) {
      const own = net().netOfPin(objectId, connectionId);
      if (own !== undefined) return ofNet(own);
      const definition = definitionOf(objectId);
      const out = new Set<PotentialKey>();
      if (definition === undefined) return out;
      for (const id of connectedPins(definition, connectionId)) {
        for (const p of ofNet(net().netOfPin(objectId, id))) out.add(p);
      }
      return out;
    },
    potentialsOfConnector: connector,
    potentialsOfContinuation(name) {
      if (continuations === null) {
        continuations = new Map();
        for (const o of state.pageObjects.values()) {
          if (o.kind !== 'continuation') continue;
          const key = o.name.trim();
          const list = continuations.get(key);
          if (list === undefined) continuations.set(key, [o.id]);
          else list.push(o.id);
        }
      }
      const out = new Set<PotentialKey>();
      for (const id of continuations.get(name.trim()) ?? []) {
        for (const p of connector(id)) out.add(p);
      }
      return out;
    },
  };
}

/** Zugriff nur aus dem Zustand (Befehl ohne Vorschau, Tests, Plugins): rechnet bei Bedarf vollständig. */
export function createStatePlacementWiringLookup(state: DocumentState): PlacementWiringLookup {
  let areas: PageAreaQuery | null = null;
  return createPlacementWiringLookup(
    state,
    {
      objectIdsInBox: (pageId, box) =>
        (areas ??= createPageQueries(state, approximateTextMetrics)).objectIdsInBox(pageId, box),
    },
    () => computeConnectivity(state),
  );
}
