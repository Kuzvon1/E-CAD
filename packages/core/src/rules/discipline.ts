import type { DocumentState } from '../contracts/commands';
import { PageDisciplines } from '../contracts/disciplines';
import type {
  GetElectricalObjectIds,
  GetPageDiscipline,
  PageDiscipline,
} from '../contracts/disciplines';
import type { EntityId, PageKind } from '../contracts/document';

/**
 * Fachrichtung einer Seite (M11, ADR 0066). Einzige Stelle, die Seitenarten einer Fachrichtung zuordnet; alle
 * anderen fragen hier nach, statt `page.kind` selbst zu vergleichen.
 */

export const disciplineOfKind = (kind: PageKind): PageDiscipline => PageDisciplines[kind];

/** Unbekannte Seite → `electrical`. */
export const getPageDiscipline: GetPageDiscipline = (state: DocumentState, pageId: EntityId) => {
  const page = state.pages.get(pageId);
  return page === undefined ? 'electrical' : disciplineOfKind(page.kind);
};

export const isElectricalPage = (state: DocumentState, pageId: EntityId): boolean =>
  getPageDiscipline(state, pageId) === 'electrical';

export const getElectricalObjectIds: GetElectricalObjectIds = (state, deviceId) =>
  state.getDeviceObjectIds(deviceId).filter((id) => {
    const o = state.pageObjects.get(id);
    return o !== undefined && isElectricalPage(state, o.pageId);
  });

/**
 * Stehen Linienbeschriftungen dieser Seite auf dem Blatt? „Leitungsnummern anzeigen“ gilt nur für elektrische
 * Seiten; auf den anderen sind es Beschriftungen, keine Leitungsnummern. Der Layer bleibt davon unberührt.
 */
export const wireLabelsEnabled = (state: DocumentState, pageId: EntityId): boolean =>
  state.settings.wires.showWireNumbers || !isElectricalPage(state, pageId);

/**
 * Betriebsmittel, das nur auf nicht elektrischen Seiten dargestellt ist und keine Aufgabe in der Verdrahtung hat
 * (keine Platzierung, Leiste, Kabel, SPS-Baugruppe oder Busteilnehmer), z. B. ein rein pneumatisches Teil. Regelprüfung,
 * Schrankaufbau und Berichte fragen hier. Ohne jede Darstellung zählt ein Betriebsmittel nicht dazu.
 */
export function isOutsideCircuit(state: DocumentState, deviceId: EntityId): boolean {
  return (
    state.getDeviceObjectIds(deviceId).length > 0 &&
    getElectricalObjectIds(state, deviceId).length === 0 &&
    state.getPlacementByDevice(deviceId) === undefined &&
    state.getStripByDevice(deviceId) === undefined &&
    state.getCableByDevice(deviceId) === undefined &&
    state.getPlcModuleByDevice(deviceId) === undefined &&
    ![...state.busNodes.values()].some((n) => n.deviceId === deviceId)
  );
}
