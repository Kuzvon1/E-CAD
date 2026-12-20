import { approximateTextMetrics } from '@ecad/core';
import { buildObjectItems } from '@ecad/render';
import {
  BuiltinIds,
  type Command,
  type DocumentState,
  type DrawCommand,
  type EntityId,
  type Language,
  type PageObject,
  type PotentialAssignment,
  type PotentialDefinition,
  type Point,
  type WireDirection,
} from '@ecad/core/contracts';
import { placeContinuation, placePotentialConnector } from '@ecad/core';

/**
 * Werkzeuge „Potenzialverbinder“ und „Unterbrechungsstelle“: Vorschau am Cursor, Leertaste dreht die
 * Richtung, jeder Klick setzt einen Verbinder (bis Esc).
 */
export type ConnectorPlacement =
  | {
      readonly kind: 'potentialConnector';
      readonly potential: PotentialAssignment;
      readonly direction: WireDirection;
    }
  | { readonly kind: 'continuation'; readonly name: string; readonly direction: WireDirection };

const Rotation: Readonly<Record<WireDirection, WireDirection>> = {
  down: 'left',
  left: 'up',
  up: 'right',
  right: 'down',
};

/** Nächste Richtung beim Drehen (90° im Uhrzeigersinn der Grafik). */
export function nextDirection(direction: WireDirection): WireDirection {
  return Rotation[direction];
}

const GhostPotentialId = '00000000-0000-4000-8000-ffffffffffff';
const GhostObjectId = '00000000-0000-4000-8000-fffffffffffe';

/** Vorübergehendes Seitenobjekt für Vorschau (wird nie ins Dokument geschrieben). */
function ghostObject(placement: ConnectorPlacement, pageId: EntityId, position: Point): PageObject {
  const base = {
    id: GhostObjectId,
    pageId,
    layerId: BuiltinIds.layers.connectors,
    z: 0,
    position,
    direction: placement.direction,
    label: null,
  };
  if (placement.kind === 'continuation') {
    return { ...base, kind: 'continuation', name: placement.name };
  }
  const potentialId =
    placement.potential.type === 'existing' ? placement.potential.potentialId : GhostPotentialId;
  return { ...base, kind: 'potentialConnector', potentialId };
}

/**
 * Zustand für die Vorschau: Bei einem neu anzulegenden Potenzial wird die Definition nur für den
 * Szenenaufbau ergänzt (Prototyp-Kette, das Dokument bleibt unverändert).
 */
function ghostState(state: DocumentState, placement: ConnectorPlacement): DocumentState {
  if (placement.kind !== 'potentialConnector' || placement.potential.type !== 'new') return state;
  const definition: PotentialDefinition = {
    id: GhostPotentialId,
    ...placement.potential.definition,
  };
  const potentials = new Map(state.potentials);
  potentials.set(GhostPotentialId, definition);
  const view = Object.create(state) as DocumentState;
  Object.defineProperty(view, 'potentials', { value: potentials });
  return view;
}

/** Zeichenbefehle der Vorschau (gleiche Grafik wie das spätere Objekt). */
export function connectorGhostCommands(
  state: DocumentState,
  placement: ConnectorPlacement,
  pageId: EntityId,
  position: Point,
  language: Language,
): DrawCommand[] {
  const object = ghostObject(placement, pageId, position);
  const items = buildObjectItems(object, {
    layers: state.layers,
    metrics: approximateTextMetrics,
    language,
    state: ghostState(state, placement),
  });
  return items.flatMap((item) => item.commands);
}

/** Befehl zum Setzen an `position`. */
export function placeConnectorCommand(
  placement: ConnectorPlacement,
  pageId: EntityId,
  position: Point,
): Command {
  return placement.kind === 'continuation'
    ? placeContinuation({ pageId, position, direction: placement.direction, name: placement.name })
    : placePotentialConnector({
        pageId,
        position,
        direction: placement.direction,
        potential: placement.potential,
      });
}

/**
 * Nach dem ersten Setzen mit neu angelegtem Potenzial: weitere Verbinder verwenden die nun vorhandene
 * Definition (gleicher Name).
 */
export function settlePlacement(
  state: DocumentState,
  placement: ConnectorPlacement,
): ConnectorPlacement {
  if (placement.kind !== 'potentialConnector' || placement.potential.type !== 'new') {
    return placement;
  }
  const name = placement.potential.definition.name;
  for (const p of state.potentials.values()) {
    if (p.name === name) {
      return { ...placement, potential: { type: 'existing', potentialId: p.id } };
    }
  }
  return placement;
}
