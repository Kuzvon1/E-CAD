import type { ChangeSet, EntityChange, EntityKind, EntityTypeMap } from '../contracts/changes';
import { ChangeSetLimits, EntityKinds } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { EntityId, Layer, Page, PageObject, StructureNode } from '../contracts/document';
import {
  LayerLimits,
  PageObjectLimits,
  ProjectSettingsId,
  PropertyLimits,
} from '../contracts/document';
import type { EcadError, EcadResult } from '../contracts/errors';
import { err, ok } from '../result';
import { checkNodeAncestry, pageNumberKey, siblingCodeKey } from './integrity';
import {
  ValidationFailure,
  checkLayer,
  checkPage,
  checkPageObject,
  checkProperty,
  checkSettings,
  checkStructureNode,
  checkTitleBlockTemplate,
  invalidChange,
} from './validate';

function checkEntity(kind: EntityKind, value: unknown, field: string): void {
  switch (kind) {
    case 'settings':
      checkSettings(value, field);
      break;
    case 'property':
      checkProperty(value, field);
      break;
    case 'structureNode':
      checkStructureNode(value, field);
      break;
    case 'layer':
      checkLayer(value, field);
      break;
    case 'titleBlockTemplate':
      checkTitleBlockTemplate(value, field);
      break;
    case 'page':
      checkPage(value, field);
      break;
    case 'pageObject':
      checkPageObject(value, field);
      break;
  }
}

function entityId(kind: EntityKind, value: unknown): unknown {
  if (kind === 'settings') return ProjectSettingsId;
  if (typeof value !== 'object' || value === null) return undefined;
  const rec = value as Record<string, unknown>;
  return kind === 'property' ? rec['key'] : rec['id'];
}

/** Zugriff auf den Zustand eines Kinds anhand der ID (für `before`-Prüfung und Referenzen). */
export function getEntity(state: DocumentState, kind: EntityKind, id: string): unknown {
  switch (kind) {
    case 'settings':
      return id === ProjectSettingsId ? state.settings : undefined;
    case 'property':
      return state.properties.get(id);
    case 'structureNode':
      return state.structureNodes.get(id);
    case 'layer':
      return state.layers.get(id);
    case 'titleBlockTemplate':
      return state.titleBlockTemplates.get(id);
    case 'page':
      return state.pages.get(id);
    case 'pageObject':
      return state.pageObjects.get(id);
  }
}

const KIND_SET: ReadonlySet<string> = new Set(EntityKinds);

/** Strukturprüfung eines einzelnen Eintrags (ohne Zustand). */
function checkChangeShape(change: unknown, i: number): EntityChange {
  const at = `changes[${String(i)}]`;
  if (typeof change !== 'object' || change === null) throw new ValidationFailure('notObject', at);
  const c = change as Record<string, unknown>;
  const kind = c['kind'];
  if (typeof kind !== 'string' || !KIND_SET.has(kind))
    throw new ValidationFailure('invalidEnum', `${at}.kind`);
  const k = kind as EntityKind;
  if (typeof c['id'] !== 'string') throw new ValidationFailure('invalidId', `${at}.id`);
  const before = c['before'];
  const after = c['after'];
  if (before === undefined || after === undefined) throw new ValidationFailure('missingField', at);
  if (before === null && after === null) throw new ValidationFailure('emptyChange', at);
  if (before !== null) {
    checkEntity(k, before, `${at}.before`);
    if (entityId(k, before) !== c['id']) throw new ValidationFailure('idMismatch', `${at}.before`);
  }
  if (after !== null) {
    checkEntity(k, after, `${at}.after`);
    if (entityId(k, after) !== c['id']) throw new ValidationFailure('idMismatch', `${at}.after`);
  }
  if (k === 'settings' && (before === null || after === null)) {
    throw new ValidationFailure('settingsNotDeletable', at);
  }
  if (k === 'layer') {
    const b = before as Layer | null;
    const a = after as Layer | null;
    if (b !== null && a === null && b.builtinKey !== null)
      throw new ValidationFailure('builtinDelete', at);
    if (b !== null && a !== null && b.builtinKey !== a.builtinKey) {
      throw new ValidationFailure('builtinKeyChange', at);
    }
  }
  if (k === 'titleBlockTemplate') {
    const b = before as EntityTypeMap['titleBlockTemplate'] | null;
    const a = after as EntityTypeMap['titleBlockTemplate'] | null;
    // Mitgelieferte Vorlagen entstehen nur per Migration (SQL), nie per ChangeSet; sonst wären
    // sie danach weder änderbar noch löschbar.
    if (b === null && a !== null && a.builtinKey !== null) {
      throw new ValidationFailure('builtinCreate', at);
    }
    if (b !== null && b.builtinKey !== null) {
      throw new ValidationFailure(after === null ? 'builtinDelete' : 'builtinModify', at);
    }
  }
  return change as EntityChange;
}

/**
 * Prüft ein ChangeSet: Struktur, Wertebereiche, Limits, passende IDs, keine Doppel-(kind,id), Schutz
 * mitgelieferter Objekte. Mit `state` zusätzlich Referenzen am ENDE des Sets, Eindeutigkeit von
 * Strukturcode und Seitennummer sowie Mengenlimits. Die `before`-Werte werden hier NICHT gegen den
 * Zustand verglichen (das macht `applyChangeSet`).
 *
 * Fehler: `INVALID_DOCUMENT_CHANGE` mit `params.reason`, `params.field`, `params.index`, `params.kind`.
 */
export function validateChangeSet(cs: ChangeSet, state?: DocumentState): EcadResult<void> {
  let index = -1;
  let kindForError: string | undefined;
  const fail = (e: ValidationFailure): EcadError =>
    invalidChange(e.reason, e.field, {
      ...(index >= 0 ? { index } : {}),
      ...(kindForError === undefined ? {} : { kind: kindForError }),
    });
  try {
    if (!Array.isArray(cs.changes)) throw new ValidationFailure('notArray', 'changes');
    if (cs.changes.length > ChangeSetLimits.maxChanges)
      throw new ValidationFailure('tooMany', 'changes');
    const seen = new Set<string>();
    const changes: EntityChange[] = [];
    for (let i = 0; i < cs.changes.length; i++) {
      index = i;
      const ch = checkChangeShape(cs.changes[i], i);
      kindForError = ch.kind;
      const key = `${ch.kind}\u0000${ch.id}`;
      if (seen.has(key)) throw new ValidationFailure('duplicateChange', `changes[${String(i)}]`);
      seen.add(key);
      changes.push(ch);
    }
    index = -1;
    kindForError = undefined;
    if (state !== undefined)
      checkReferences(changes, state, (i, k) => {
        index = i;
        kindForError = k;
      });
    return ok(undefined);
  } catch (e) {
    if (e instanceof ValidationFailure) return err(fail(e));
    throw e;
  }
}

function checkReferences(
  changes: readonly EntityChange[],
  state: DocumentState,
  mark: (index: number, kind: string) => void,
): void {
  // Zielzustand: Änderungen je Art indexieren
  const byKind: Record<EntityKind, Map<string, EntityChange>> = {
    settings: new Map(),
    property: new Map(),
    structureNode: new Map(),
    layer: new Map(),
    titleBlockTemplate: new Map(),
    page: new Map(),
    pageObject: new Map(),
  };
  changes.forEach((c) => byKind[c.kind].set(c.id, c));

  function finalOf<K extends EntityKind>(kind: K, id: string): EntityTypeMap[K] | undefined {
    const c = byKind[kind].get(id);
    if (c !== undefined) return (c.after ?? undefined) as EntityTypeMap[K] | undefined;
    return getEntity(state, kind, id) as EntityTypeMap[K] | undefined;
  }

  // Lazy: Endzustand aller Strukturknoten und Seiten
  let nodes: StructureNode[] | undefined;
  const finalNodes = (): StructureNode[] => {
    if (nodes !== undefined) return nodes;
    const out: StructureNode[] = [];
    for (const n of state.structureNodes.values()) {
      const c = byKind.structureNode.get(n.id);
      if (c === undefined) out.push(n);
      else if (c.after !== null) out.push(c.after as StructureNode);
    }
    for (const c of byKind.structureNode.values()) {
      if (c.before === null && c.after !== null) out.push(c.after as StructureNode);
    }
    nodes = out;
    return out;
  };
  let pages: Page[] | undefined;
  const finalPages = (): Page[] => {
    if (pages !== undefined) return pages;
    const out: Page[] = [];
    for (const p of state.pages.values()) {
      const c = byKind.page.get(p.id);
      if (c === undefined) out.push(p);
      else if (c.after !== null) out.push(c.after as Page);
    }
    for (const c of byKind.page.values()) {
      if (c.before === null && c.after !== null) out.push(c.after as Page);
    }
    pages = out;
    return out;
  };

  let codeKeys: Map<string, string> | undefined;
  let numberKeys: Map<string, string> | undefined;

  const perPageDelta = new Map<EntityId, number>();
  let layerDelta = 0;
  let propertyDelta = 0;

  changes.forEach((c, i) => {
    mark(i, c.kind);
    switch (c.kind) {
      case 'settings': {
        const s = c.after;
        if (
          s !== null &&
          s.defaultTemplateId !== null &&
          finalOf('titleBlockTemplate', s.defaultTemplateId) === undefined
        ) {
          throw new ValidationFailure('unknownReference', 'settings.defaultTemplateId');
        }
        break;
      }
      case 'property':
        propertyDelta += (c.after === null ? 0 : 1) - (c.before === null ? 0 : 1);
        break;
      case 'layer':
        layerDelta += (c.after === null ? 0 : 1) - (c.before === null ? 0 : 1);
        if (c.after === null) {
          // kein Objekt darf auf den gelöschten Layer zeigen
          for (const o of state.pageObjects.values()) {
            const f = finalOf('pageObject', o.id);
            if (f?.layerId === c.id) throw new ValidationFailure('inUse', 'layer');
          }
        }
        break;
      case 'structureNode': {
        const after = c.after;
        if (after === null) {
          if (finalNodes().some((n) => n.parentId === c.id))
            throw new ValidationFailure('inUse', 'structureNode');
          if (finalPages().some((p) => p.functionNodeId === c.id || p.locationNodeId === c.id)) {
            throw new ValidationFailure('inUse', 'structureNode');
          }
        } else {
          checkNodeAncestry(after, (id) => finalOf('structureNode', id));
          if (codeKeys === undefined) {
            codeKeys = new Map();
            for (const n of finalNodes()) {
              const k = siblingCodeKey(n);
              const prev = codeKeys.get(k);
              if (
                prev !== undefined &&
                (byKind.structureNode.has(prev) || byKind.structureNode.has(n.id))
              ) {
                throw new ValidationFailure('duplicateCode', 'structureNode.code');
              }
              codeKeys.set(k, n.id);
            }
          }
        }
        break;
      }
      case 'titleBlockTemplate':
        if (c.after === null) {
          if (finalPages().some((p) => p.templateId === c.id))
            throw new ValidationFailure('inUse', 'titleBlockTemplate');
          if (finalOf('settings', 'settings')?.defaultTemplateId === c.id) {
            throw new ValidationFailure('inUse', 'titleBlockTemplate');
          }
        }
        break;
      case 'page': {
        const after = c.after;
        if (after === null) {
          for (const oid of state.getPageObjectIds(c.id)) {
            if (finalOf('pageObject', oid)?.pageId === c.id)
              throw new ValidationFailure('inUse', 'page');
          }
        } else {
          if (
            after.functionNodeId !== null &&
            finalOf('structureNode', after.functionNodeId)?.aspect !== 'function'
          ) {
            throw new ValidationFailure('unknownReference', 'page.functionNodeId');
          }
          if (
            after.locationNodeId !== null &&
            finalOf('structureNode', after.locationNodeId)?.aspect !== 'location'
          ) {
            throw new ValidationFailure('unknownReference', 'page.locationNodeId');
          }
          if (
            after.templateId !== null &&
            finalOf('titleBlockTemplate', after.templateId) === undefined
          ) {
            throw new ValidationFailure('unknownReference', 'page.templateId');
          }
          if (numberKeys === undefined) {
            numberKeys = new Map();
            for (const p of finalPages()) {
              const k = pageNumberKey(p);
              const prev = numberKeys.get(k);
              if (prev !== undefined && (byKind.page.has(prev) || byKind.page.has(p.id))) {
                throw new ValidationFailure('duplicatePageNumber', 'page.number');
              }
              numberKeys.set(k, p.id);
            }
          }
        }
        break;
      }
      case 'pageObject': {
        const b: PageObject | null = c.before;
        const after = c.after;
        if (b !== null) perPageDelta.set(b.pageId, (perPageDelta.get(b.pageId) ?? 0) - 1);
        if (after !== null) {
          perPageDelta.set(after.pageId, (perPageDelta.get(after.pageId) ?? 0) + 1);
          if (finalOf('page', after.pageId) === undefined)
            throw new ValidationFailure('unknownReference', 'pageObject.pageId');
          if (finalOf('layer', after.layerId) === undefined)
            throw new ValidationFailure('unknownReference', 'pageObject.layerId');
        }
        break;
      }
    }
  });

  mark(-1, '');
  if (state.layers.size + layerDelta > LayerLimits.maxLayers)
    throw new ValidationFailure('tooMany', 'layers');
  if (state.properties.size + propertyDelta > PropertyLimits.maxProperties) {
    throw new ValidationFailure('tooMany', 'properties');
  }
  for (const [pageId, delta] of perPageDelta) {
    if (
      delta > 0 &&
      state.getPageObjectIds(pageId).length + delta > PageObjectLimits.maxObjectsPerPage
    ) {
      throw new ValidationFailure('tooMany', 'pageObject');
    }
  }
}
