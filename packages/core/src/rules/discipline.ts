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
