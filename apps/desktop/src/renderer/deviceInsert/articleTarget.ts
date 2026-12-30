import { drawnPolesOfDevice } from '@ecad/core';
import type { DocumentState, EntityId } from '@ecad/core/contracts';

export interface ArticleTarget {
  readonly deviceId: EntityId;
  /** Es gibt gezeichnete Anschlüsse, zu denen ein Artikel passen kann. */
  readonly canSuggest: boolean;
  /** Es ist ein Artikel zugeordnet, der getauscht werden kann. */
  readonly canSwap: boolean;
}

/**
 * Gerät für „Artikel vorschlagen“ und „Artikel tauschen“: genau eines in der Auswahl. Leisten, Kabel und
 * SPS-Baugruppen bekommen ihre Anschlüsse aus dem Modell und zählen nicht.
 */
export function articleTarget(
  state: DocumentState | null,
  objectIds: readonly EntityId[],
): ArticleTarget | null {
  if (state === null) return null;
  let deviceId: EntityId | null = null;
  for (const id of objectIds) {
    const object = state.pageObjects.get(id);
    if (object?.kind !== 'symbol' || object.deviceId === null) continue;
    if (deviceId !== null && deviceId !== object.deviceId) return null;
    deviceId = object.deviceId;
  }
  if (
    deviceId === null ||
    state.getStripByDevice(deviceId) !== undefined ||
    state.getCableByDevice(deviceId) !== undefined ||
    state.getPlcModuleByDevice(deviceId) !== undefined
  ) {
    return null;
  }
  return {
    deviceId,
    canSuggest: drawnPolesOfDevice(state, deviceId).length > 0,
    canSwap: state.getAssignmentIds({ kind: 'device', id: deviceId }).length > 0,
  };
}
