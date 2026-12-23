/** Sprung von einer Fundstelle zum Objekt; die App setzt das Ziel um. */
import type { DocumentState, EntityId, TranslatableTextKind } from '@ecad/core/contracts';

export type TranslationJump =
  | { readonly type: 'object'; readonly pageId: EntityId; readonly objectId: EntityId }
  | { readonly type: 'page'; readonly pageId: EntityId }
  | { readonly type: 'potential'; readonly potentialId: EntityId }
  | { readonly type: 'article'; readonly articleId: EntityId }
  | { readonly type: 'cableTypes' }
  | { readonly type: 'terminalTypes' }
  | { readonly type: 'terminalStrip'; readonly stripId: EntityId }
  | { readonly type: 'plcModule'; readonly moduleId: EntityId }
  | { readonly type: 'cabinet'; readonly cabinetId: EntityId }
  | { readonly type: 'reports' }
  | { readonly type: 'projectProperties' }
  | { readonly type: 'revisions' };

function deviceJump(state: DocumentState, deviceId: EntityId): TranslationJump | null {
  for (const id of state.getDeviceObjectIds(deviceId)) {
    const o = state.pageObjects.get(id);
    if (o !== undefined) return { type: 'object', pageId: o.pageId, objectId: o.id };
  }
  return null;
}

const firstPage = (
  state: DocumentState,
  matches: (page: {
    functionNodeId: EntityId | null;
    locationNodeId: EntityId | null;
    templateId: EntityId | null;
  }) => boolean,
): TranslationJump | null => {
  for (const page of state.pages.values()) {
    if (matches(page)) return { type: 'page', pageId: page.id };
  }
  return null;
};

/** `null`, wenn es keine Stelle zum Anzeigen gibt (z. B. Struktur ohne Seite). */
export function resolveTranslationJump(
  state: DocumentState,
  kind: TranslatableTextKind,
  id: EntityId,
): TranslationJump | null {
  switch (kind) {
    case 'device':
      return deviceJump(state, id);
    case 'page':
      return state.pages.has(id) ? { type: 'page', pageId: id } : null;
    case 'graphicText': {
      const o = state.pageObjects.get(id);
      return o === undefined ? null : { type: 'object', pageId: o.pageId, objectId: o.id };
    }
    case 'structure':
      return firstPage(state, (p) => p.functionNodeId === id || p.locationNodeId === id);
    case 'templateText':
      return firstPage(state, (p) => p.templateId === id);
    case 'terminal':
    case 'groupMarker': {
      const entry = state.stripEntries.get(id);
      return entry === undefined ? null : { type: 'terminalStrip', stripId: entry.stripId };
    }
    case 'plcChannel': {
      const channel = state.plcChannels.get(id);
      return channel === undefined ? null : { type: 'plcModule', moduleId: channel.moduleId };
    }
    case 'plcModule':
      return state.plcModules.has(id) ? { type: 'plcModule', moduleId: id } : null;
    case 'potential':
      return state.potentials.has(id) ? { type: 'potential', potentialId: id } : null;
    case 'article':
      return state.articles.has(id) ? { type: 'article', articleId: id } : null;
    case 'cableType':
      return { type: 'cableTypes' };
    case 'terminalType':
      return { type: 'terminalTypes' };
    case 'cabinet':
      return state.cabinets.has(id) ? { type: 'cabinet', cabinetId: id } : null;
    case 'reportTitle':
      return { type: 'reports' };
    case 'project':
    case 'projectProperty':
      return { type: 'projectProperties' };
    case 'revision':
      return { type: 'revisions' };
  }
}
