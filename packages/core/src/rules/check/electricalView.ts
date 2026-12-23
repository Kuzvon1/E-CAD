import type { DocumentState } from '../../contracts/commands';
import type { Device } from '../../contracts/device';
import type { EntityId, PageObject } from '../../contracts/document';
import { getElectricalObjectIds, isElectricalPage, isOutsideCircuit } from '../discipline';

/**
 * Zustand, wie ihn die elektrischen Regeln sehen (M11, ADR 0066): ohne Seitenobjekte nicht elektrischer
 * Seiten und ohne Betriebsmittel, die nur dort dargestellt sind. Ein Betriebsmittel bleibt trotzdem, wenn es
 * eine Leiste, ein Kabel, eine SPS-Baugruppe, ein Busteilnehmer oder im Schrankaufbau platziert ist.
 * Ohne nicht elektrische Seiten ist das Ergebnis der Zustand selbst (keine Kopie, keine Zusatzlaufzeit).
 */
export function electricalState(state: DocumentState): DocumentState {
  const hidden = new Set<EntityId>();
  for (const page of state.pages.values()) {
    if (!isElectricalPage(state, page.id)) hidden.add(page.id);
  }
  if (hidden.size === 0) return state;

  const pageObjects = new Map<EntityId, PageObject>();
  for (const o of state.pageObjects.values()) {
    if (!hidden.has(o.pageId)) pageObjects.set(o.id, o);
  }

  const devices = new Map<EntityId, Device>();
  for (const d of state.devices.values()) {
    if (!isOutsideCircuit(state, d.id)) devices.set(d.id, d);
  }

  const deviceObjects = new Map<EntityId, readonly EntityId[]>();
  return {
    ...state,
    pageObjects,
    devices,
    getPageObjectIds: (pageId) => (hidden.has(pageId) ? [] : state.getPageObjectIds(pageId)),
    getDeviceObjectIds(deviceId) {
      let ids = deviceObjects.get(deviceId);
      if (ids === undefined) {
        ids = getElectricalObjectIds(state, deviceId);
        deviceObjects.set(deviceId, ids);
      }
      return ids;
    },
  };
}
