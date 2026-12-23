import type { Command } from '../contracts/commands';
import { BuiltinIds } from '../contracts/document';
import type { EntityId } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type {
  ConnectorPatch,
  PlaceContinuationInput,
  PlacePotentialConnectorInput,
  PotentialAssignment,
} from '../contracts/wiringEditing';
import type {
  ConnectorObject,
  ContinuationObject,
  PotentialConnectorObject,
} from '../contracts/wiring';
import { ConnectorLimits } from '../contracts/wiring';
import { ok } from '../result';
import { isElectricalPage } from '../rules/discipline';
import { ChangeBuilder } from './builder';
import { failResult, isLayerLocked, roundDeep } from './helpers';
import { checkPotentialName } from './potentials';
import { WireDraft, reconcileWires } from './wireSupport';

/**
 * Potenzialverbinder und Unterbrechungsstellen (wiringEditing.ts). Lage und Drehung ändern
 * `moveObjects`/`transformObjects`; Richtungsänderung hier führt angehängte Leitungen nach.
 */

const NamePattern = new RegExp(ConnectorLimits.namePattern);

/** Bezeichnung einer Unterbrechungsstelle: getrimmt, Muster `ConnectorLimits.namePattern`. */
function continuationName(raw: string): EcadResult<string> {
  const name = raw.trim();
  if (name.length > ConnectorLimits.nameMaxLength || !NamePattern.test(name)) {
    return failResult('invalidName');
  }
  return ok(name);
}

function placementLayer(state: ChangeBuilder['state'], layerId: EntityId): EcadResult<EntityId> {
  const layer = state.layers.get(layerId);
  if (layer === undefined) return failResult('unknownLayer', { id: layerId });
  if (layer.locked) return failResult('layerLocked', { id: layerId });
  return ok(layerId);
}

/** Potenzial eines neuen Verbinders auflösen bzw. im Entwurf anlegen. */
function assignPotential(
  b: ChangeBuilder,
  assignment: PotentialAssignment,
  generateId: () => EntityId,
): EcadResult<EntityId> {
  if (assignment.type === 'existing') {
    if (b.potential(assignment.potentialId) === undefined) {
      return failResult('unknownPotential', { id: assignment.potentialId });
    }
    return ok(assignment.potentialId);
  }
  const named = checkPotentialName(b, assignment.definition.name);
  if (!named.ok) return named;
  const id = generateId();
  b.putPotential({ ...assignment.definition, name: named.value, id });
  return ok(id);
}

/** Setzt einen Potenzialverbinder (Potenzial vorhanden oder im selben Schritt neu angelegt). */
export function placePotentialConnector(input: PlacePotentialConnectorInput): Command {
  return {
    labelKey: 'commands.placePotentialConnector',
    prepare({ state, generateId }) {
      if (!state.pages.has(input.pageId)) return failResult('unknownPage', { id: input.pageId });
      if (!isElectricalPage(state, input.pageId)) return failResult('notOnThisPageKind');
      const layerId = placementLayer(state, input.layerId ?? BuiltinIds.layers.connectors);
      if (!layerId.ok) return layerId;
      const b = new ChangeBuilder(state);
      const potentialId = assignPotential(b, input.potential, generateId);
      if (!potentialId.ok) return potentialId;
      const connector: PotentialConnectorObject = {
        id: generateId(),
        pageId: input.pageId,
        layerId: layerId.value,
        z: b.topZ(input.pageId, layerId.value) + 1,
        kind: 'potentialConnector',
        position: roundDeep(input.position),
        potentialId: potentialId.value,
        direction: input.direction,
        label: null,
      };
      b.putObject(connector);
      return ok(b.build());
    },
  };
}

/** Setzt eine Unterbrechungsstelle (Bezeichnung getrimmt). */
export function placeContinuation(input: PlaceContinuationInput): Command {
  return {
    labelKey: 'commands.placeContinuation',
    prepare({ state, generateId }) {
      if (!state.pages.has(input.pageId)) return failResult('unknownPage', { id: input.pageId });
      const layerId = placementLayer(state, input.layerId ?? BuiltinIds.layers.connectors);
      if (!layerId.ok) return layerId;
      const name = continuationName(input.name);
      if (!name.ok) return name;
      const b = new ChangeBuilder(state);
      const connector: ContinuationObject = {
        id: generateId(),
        pageId: input.pageId,
        layerId: layerId.value,
        z: b.topZ(input.pageId, layerId.value) + 1,
        kind: 'continuation',
        position: roundDeep(input.position),
        name: name.value,
        direction: input.direction,
        label: null,
      };
      b.putObject(connector);
      return ok(b.build());
    },
  };
}

/** Ändert Potenzial (nur Potenzialverbinder), Bezeichnung (nur Unterbrechungsstelle), Richtung, Beschriftung, Layer. */
export function updateConnector(connectorId: EntityId, patch: ConnectorPatch): Command {
  return {
    labelKey: 'commands.updateConnector',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const o = b.object(connectorId);
      if (o === undefined) return failResult('unknownObject', { id: connectorId });
      if (o.kind !== 'potentialConnector' && o.kind !== 'continuation') {
        return failResult('wrongObjectKind', { id: connectorId });
      }
      if (isLayerLocked(state, o.layerId)) return failResult('layerLocked', { id: connectorId });
      let next: ConnectorObject = o;
      if (patch.potentialId !== undefined) {
        if (next.kind !== 'potentialConnector')
          return failResult('notApplicable', { key: 'potentialId' });
        if (b.potential(patch.potentialId) === undefined) {
          return failResult('unknownPotential', { id: patch.potentialId });
        }
        next = { ...next, potentialId: patch.potentialId };
      }
      if (patch.name !== undefined) {
        if (next.kind !== 'continuation') return failResult('notApplicable', { key: 'name' });
        const name = continuationName(patch.name);
        if (!name.ok) return name;
        next = { ...next, name: name.value };
      }
      if (patch.layerId !== undefined && patch.layerId !== next.layerId) {
        const layerId = placementLayer(state, patch.layerId);
        if (!layerId.ok) return layerId;
        next = { ...next, layerId: layerId.value };
      }
      if (patch.direction !== undefined) next = { ...next, direction: patch.direction };
      if (patch.label !== undefined) next = { ...next, label: roundDeep(patch.label) };
      b.putObject(next);
      // Richtungswechsel: angehängte Leitungen neu routen bzw. Gummiband
      reconcileWires(new WireDraft(b));
      return ok(b.build());
    },
  };
}
