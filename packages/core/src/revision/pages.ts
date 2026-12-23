/** Seitenliste einer Revision: hinzugefügt, geändert, entfernt und abgeleitet (ADR 0060). */
import type { EntityChange } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { EntityId, Page, PageObject } from '../contracts/document';
import type { RevisionPage, RevisionPageChange } from '../contracts/revision';
import { computeCrossReferences, sameObjectReferences } from '../crossReference/model';
import { canonicalEquals } from '../model/canonical';
import { getOrderedPages, structureChain } from '../titleblock/pageOrder';
import { pageLabel, type States } from './describe';

/** Blattreihenfolge des neueren Stands, gelöschte Seiten danach; ohne Doppelte. */
export function orderPageIds([after, before]: States): (ids: readonly EntityId[]) => EntityId[] {
  const rank = new Map<EntityId, number>();
  for (const page of [...getOrderedPages(after), ...getOrderedPages(before)]) {
    if (!rank.has(page.id)) rank.set(page.id, rank.size);
  }
  return (ids) =>
    [...new Set(ids)]
      .filter((id) => rank.has(id))
      .sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
}

function entry(state: DocumentState, page: Page, change: RevisionPageChange): RevisionPage {
  return {
    pageId: page.id,
    designation: pageLabel(state, page),
    title: page.title,
    change,
    note: '',
  };
}

/** Einstellungen, die das Bild vieler Seiten bestimmen, ohne dass an ihnen etwas geändert wurde. */
const DrawingSettings = [
  'designationStyle',
  'designation',
  'wires',
  'terminals',
  'plc',
  'cabinet',
  'crossReferences',
] as const;

const DrawnKinds: ReadonlySet<PageObject['kind']> = new Set<PageObject['kind']>([
  'symbol',
  'wire',
  'potentialConnector',
  'continuation',
  'cableDefinition',
  'cabinetView',
]);

/** Seiten, deren Bild sich durch projektweite Angaben ändert (Schriftfeld, Layer, Struktur, Schreibweise). */
function globallyAffected(
  after: DocumentState,
  changes: readonly EntityChange[],
): (page: Page) => boolean {
  let allTitleBlocks = false;
  let drawingSettings = false;
  const templates = new Set<EntityId>();
  const layers = new Set<EntityId>();
  const nodes = new Set<EntityId>();
  for (const c of changes) {
    if (c.kind === 'property') allTitleBlocks = true;
    else if (c.kind === 'titleBlockTemplate') templates.add(c.id);
    else if (c.kind === 'layer') layers.add(c.id);
    else if (c.kind === 'structureNode') nodes.add(c.id);
    else if (c.kind === 'settings') {
      drawingSettings ||= DrawingSettings.some(
        (k) => !canonicalEquals(c.before?.[k], c.after?.[k]),
      );
    }
  }
  const underNode = (nodeId: EntityId | null): boolean =>
    structureChain(after, nodeId).some((n) => nodes.has(n.id));
  return (page) => {
    if (page.templateId !== null && (allTitleBlocks || templates.has(page.templateId))) return true;
    if (underNode(page.functionNodeId) || underNode(page.locationNodeId)) return true;
    if (!drawingSettings && layers.size === 0 && nodes.size === 0) return false;
    return after.getPageObjectIds(page.id).some((id) => {
      const o = after.pageObjects.get(id);
      if (o === undefined) return false;
      if (layers.has(o.layerId)) return true;
      if (drawingSettings && DrawnKinds.has(o.kind)) return true;
      if (o.kind !== 'symbol' && o.kind !== 'cableDefinition') return false;
      const device = o.deviceId === null ? undefined : after.devices.get(o.deviceId);
      return (
        device !== undefined &&
        (underNode(device.functionNodeId) || underNode(device.locationNodeId))
      );
    });
  };
}

/**
 * `marked`: Seiten, an denen selbst etwas geändert wurde. Für die übrigen entscheiden die Querverweise beider
 * Stände und projektweite Angaben, ob das Blatt trotzdem getauscht werden muss (`derived`).
 */
export function buildPageList(
  states: States,
  marked: ReadonlySet<EntityId>,
  changes: readonly EntityChange[],
): RevisionPage[] {
  const [after, before] = states;
  if (changes.length === 0) return [];
  const global = globallyAffected(after, changes);
  const oldRefs = computeCrossReferences(before);
  const newRefs = computeCrossReferences(after);
  const out: RevisionPage[] = [];
  for (const page of getOrderedPages(after)) {
    if (!before.pages.has(page.id)) out.push(entry(after, page, 'added'));
    else if (marked.has(page.id)) out.push(entry(after, page, 'changed'));
    else if (
      global(page) ||
      after
        .getPageObjectIds(page.id)
        .some(
          (id) =>
            !sameObjectReferences(oldRefs.getObjectReferences(id), newRefs.getObjectReferences(id)),
        )
    ) {
      out.push(entry(after, page, 'derived'));
    }
  }
  for (const page of getOrderedPages(before)) {
    if (!after.pages.has(page.id)) out.push(entry(before, page, 'removed'));
  }
  return out;
}

/** Alle Seiten eines Stands als Erstausgabe. */
export function initialRevisionPages(state: DocumentState): RevisionPage[] {
  return getOrderedPages(state).map((page) => entry(state, page, 'initial'));
}

/** Übernimmt die Änderungstexte des Anwenders aus einer früher ermittelten Liste (je Seite). */
export function mergePageNotes(
  pages: readonly RevisionPage[],
  earlier: readonly RevisionPage[],
): RevisionPage[] {
  const notes = new Map(earlier.map((p) => [p.pageId, p.note]));
  return pages.map((p) => ({ ...p, note: notes.get(p.pageId) ?? p.note }));
}
