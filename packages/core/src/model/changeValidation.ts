import type { ChangeSet, EntityChange, EntityKind, EntityTypeMap } from '../contracts/changes';
import { ChangeSetLimits, EntityKinds } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import { DeviceLimits, type Device, type SymbolInstanceObject } from '../contracts/device';
import type { EntityId, Layer, Page, PageObject, StructureNode } from '../contracts/document';
import {
  LayerLimits,
  PageObjectLimits,
  ProjectSettingsId,
  PropertyLimits,
} from '../contracts/document';
import type { EcadError, EcadResult } from '../contracts/errors';
import { err, ok } from '../result';
import { designationKey } from '../rules/deviceDesignation';
import { functionRequiresDevice } from './functionKinds';
import { checkNodeAncestry, pageNumberKey, siblingCodeKey } from './integrity';
import { symbolSourceKey } from './state';
import { checkProjectSymbol } from './symbolValidate';
import { JunctionLimits, PotentialLimits, WireLimits } from '../contracts/wiring';
import { getArticleIndex, getPlcIndex, getTerminalCableIndex, getWiringIndex } from './state';
import { checkPlcChanges } from './plcReferences';
import { getCabinetIndex } from './state';
import { checkCabinetChanges } from './cabinetReferences';
import {
  checkCabinet,
  checkCabinetDuct,
  checkCabinetPlacement,
  checkCabinetRail,
  checkCabinetSurface,
} from './cabinetValidate';
import {
  checkBusNetwork,
  checkBusNode,
  checkPlcChannel,
  checkPlcModule,
  checkPlcStation,
} from './plcValidate';
import { checkArticleChanges } from './articleReferences';
import {
  checkArticle,
  checkArticleAssignment,
  checkReportDefinition,
  checkReportTemplate,
} from './articleValidate';
import { checkTerminalCableChanges } from './terminalCableReferences';
import {
  checkCable,
  checkCableCore,
  checkCableType,
  checkStripEntry,
  checkTerminalBridge,
  checkTerminalStrip,
  checkTerminalType,
} from './terminalCableValidate';
import { checkQualityChanges } from './qualityReferences';
import {
  checkCustomRule,
  checkRuleException,
  checkRevision,
  checkTranslation,
} from './qualityValidate';
import { checkPotential } from './wiringValidate';
import { checkWireReferences } from './wiringReferences';
import { wireTargets } from './wiringIndex';
import { disciplineOfKind } from '../rules/discipline';
import { DisciplineBoundObjectKinds, checkObjectDiscipline } from './disciplineChecks';
import {
  ValidationFailure,
  checkDevice,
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
    case 'device':
      checkDevice(value, field);
      break;
    case 'projectSymbol':
      checkProjectSymbol(value, field);
      break;
    case 'potential':
      checkPotential(value, field);
      break;
    case 'terminalType':
      checkTerminalType(value, field);
      break;
    case 'terminalStrip':
      checkTerminalStrip(value, field);
      break;
    case 'stripEntry':
      checkStripEntry(value, field);
      break;
    case 'terminalBridge':
      checkTerminalBridge(value, field);
      break;
    case 'cableType':
      checkCableType(value, field);
      break;
    case 'cable':
      checkCable(value, field);
      break;
    case 'cableCore':
      checkCableCore(value, field);
      break;
    case 'article':
      checkArticle(value, field);
      break;
    case 'articleAssignment':
      checkArticleAssignment(value, field);
      break;
    case 'reportTemplate':
      checkReportTemplate(value, field);
      break;
    case 'reportDefinition':
      checkReportDefinition(value, field);
      break;
    case 'plcStation':
      checkPlcStation(value, field);
      break;
    case 'plcModule':
      checkPlcModule(value, field);
      break;
    case 'plcChannel':
      checkPlcChannel(value, field);
      break;
    case 'busNetwork':
      checkBusNetwork(value, field);
      break;
    case 'busNode':
      checkBusNode(value, field);
      break;
    case 'cabinet':
      checkCabinet(value, field);
      break;
    case 'cabinetSurface':
      checkCabinetSurface(value, field);
      break;
    case 'cabinetRail':
      checkCabinetRail(value, field);
      break;
    case 'cabinetDuct':
      checkCabinetDuct(value, field);
      break;
    case 'cabinetPlacement':
      checkCabinetPlacement(value, field);
      break;
    case 'customRule':
      checkCustomRule(value, field);
      break;
    case 'ruleException':
      checkRuleException(value, field);
      break;
    case 'revision':
      checkRevision(value, field);
      break;
    case 'translation':
      checkTranslation(value, field);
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
    case 'device':
      return state.devices.get(id);
    case 'projectSymbol':
      return state.projectSymbols.get(id);
    case 'potential':
      return state.potentials.get(id);
    case 'terminalType':
      return state.terminalTypes.get(id);
    case 'terminalStrip':
      return state.terminalStrips.get(id);
    case 'stripEntry':
      return state.stripEntries.get(id);
    case 'terminalBridge':
      return state.terminalBridges.get(id);
    case 'cableType':
      return state.cableTypes.get(id);
    case 'cable':
      return state.cables.get(id);
    case 'cableCore':
      return state.cableCores.get(id);
    case 'article':
      return state.articles.get(id);
    case 'articleAssignment':
      return state.articleAssignments.get(id);
    case 'reportTemplate':
      return state.reportTemplates.get(id);
    case 'reportDefinition':
      return state.reportDefinitions.get(id);
    case 'plcStation':
      return state.plcStations.get(id);
    case 'plcModule':
      return state.plcModules.get(id);
    case 'plcChannel':
      return state.plcChannels.get(id);
    case 'busNetwork':
      return state.busNetworks.get(id);
    case 'busNode':
      return state.busNodes.get(id);
    case 'cabinet':
      return state.cabinets.get(id);
    case 'cabinetSurface':
      return state.cabinetSurfaces.get(id);
    case 'cabinetRail':
      return state.cabinetRails.get(id);
    case 'cabinetDuct':
      return state.cabinetDucts.get(id);
    case 'cabinetPlacement':
      return state.cabinetPlacements.get(id);
    case 'customRule':
      return state.customRules.get(id);
    case 'ruleException':
      return state.ruleExceptions.get(id);
    case 'revision':
      return state.revisions.get(id);
    case 'translation':
      return state.translations.get(id);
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
    device: new Map(),
    projectSymbol: new Map(),
    potential: new Map(),
    terminalType: new Map(),
    terminalStrip: new Map(),
    stripEntry: new Map(),
    terminalBridge: new Map(),
    cableType: new Map(),
    cable: new Map(),
    cableCore: new Map(),
    article: new Map(),
    articleAssignment: new Map(),
    reportTemplate: new Map(),
    reportDefinition: new Map(),
    plcStation: new Map(),
    plcModule: new Map(),
    plcChannel: new Map(),
    busNetwork: new Map(),
    busNode: new Map(),
    cabinet: new Map(),
    cabinetSurface: new Map(),
    cabinetRail: new Map(),
    cabinetDuct: new Map(),
    cabinetPlacement: new Map(),
    customRule: new Map(),
    ruleException: new Map(),
    revision: new Map(),
    translation: new Map(),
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

  let devices: Device[] | undefined;
  const finalDevices = (): Device[] => {
    if (devices !== undefined) return devices;
    const out: Device[] = [];
    for (const d of state.devices.values()) {
      const c = byKind.device.get(d.id);
      if (c === undefined) out.push(d);
      else if (c.after !== null) out.push(c.after as Device);
    }
    for (const c of byKind.device.values()) {
      if (c.before === null && c.after !== null) out.push(c.after as Device);
    }
    devices = out;
    return out;
  };

  /** Symbolinstanzen aus dem ChangeSet (Nachher-Zustand), je Betriebsmittel bzw. Projektsymbol. */
  const changed = {
    byDevice: new Map<EntityId, EntityId[]>(),
    bySymbol: new Map<EntityId, EntityId[]>(),
    built: false,
  };
  const indexChangedInstances = (): void => {
    if (changed.built) return;
    changed.built = true;
    const push = (m: Map<EntityId, EntityId[]>, key: EntityId, oid: EntityId): void => {
      const list = m.get(key);
      if (list === undefined) m.set(key, [oid]);
      else list.push(oid);
    };
    for (const c of byKind.pageObject.values()) {
      const a = c.after as PageObject | null;
      if (a?.kind !== 'symbol') continue;
      if (a.deviceId !== null) push(changed.byDevice, a.deviceId, c.id);
      push(changed.bySymbol, a.symbolId, c.id);
    }
  };
  const finalInstance = (oid: EntityId): SymbolInstanceObject | undefined => {
    const o = finalOf('pageObject', oid);
    return o?.kind === 'symbol' ? o : undefined;
  };
  /** Endzustand der Instanzen eines Betriebsmittels (bestehende + im Set hinzugefügte). */
  const deviceInstances = (deviceId: EntityId): SymbolInstanceObject[] => {
    indexChangedInstances();
    const ids = new Set<EntityId>(state.getDeviceObjectIds(deviceId));
    for (const oid of changed.byDevice.get(deviceId) ?? []) ids.add(oid);
    const out: SymbolInstanceObject[] = [];
    for (const oid of ids) {
      const inst = finalInstance(oid);
      if (inst?.deviceId === deviceId) out.push(inst);
    }
    return out;
  };
  const symbolInstances = (symbolId: EntityId): SymbolInstanceObject[] => {
    indexChangedInstances();
    const ids = new Set<EntityId>(state.getSymbolUsage(symbolId));
    for (const oid of changed.bySymbol.get(symbolId) ?? []) ids.add(oid);
    const out: SymbolInstanceObject[] = [];
    for (const oid of ids) {
      const inst = finalInstance(oid);
      if (inst?.symbolId === symbolId) out.push(inst);
    }
    return out;
  };

  let designationKeys: Map<string, string> | undefined;
  let sourceKeys: Map<string, string> | undefined;
  const mainCandidates = new Set<EntityId>();
  let deviceDelta = 0;

  let codeKeys: Map<string, string> | undefined;
  let numberKeys: Map<string, string> | undefined;

  const perPageDelta = new Map<EntityId, number>();
  /** Leitungen, deren Anker gegen den Endzustand geprüft werden müssen. */
  const wiresToCheck = new Set<EntityId>();
  /** Knoten, deren Belegung (≤ 4 Leitungen) geprüft werden muss. */
  const junctionsToCheck = new Set<EntityId>();
  const wirePageDelta = new Map<EntityId, number>();
  let potentialDelta = 0;
  let potentialNames: Map<string, string> | undefined;
  const addAttached = (objectId: EntityId): void => {
    for (const wid of state.getAttachedWireIds(objectId)) wiresToCheck.add(wid);
  };
  let layerDelta = 0;
  let propertyDelta = 0;

  /** Fachrichtung einer Instanz bzw. eines Objekts gegen die Seite im Endzustand prüfen. */
  const checkDiscipline = (object: PageObject): void => {
    const page = finalOf('page', object.pageId);
    if (page === undefined) return;
    checkObjectDiscipline(
      object,
      disciplineOfKind(page.kind),
      object.kind === 'symbol' ? finalOf('projectSymbol', object.symbolId)?.definition : undefined,
    );
  };
  /** Die Fachrichtung ändert sich nur auf einer Seite, die am Ende frei von gebundenen Objekten ist. */
  const checkDisciplineChange = (pageId: EntityId): void => {
    const ids = new Set<EntityId>(state.getPageObjectIds(pageId));
    for (const oc of byKind.pageObject.values()) ids.add(oc.id);
    for (const oid of ids) {
      const o = finalOf('pageObject', oid);
      if (o?.pageId === pageId && DisciplineBoundObjectKinds.has(o.kind)) {
        throw new ValidationFailure('pageDisciplineInUse', 'page.kind');
      }
    }
  };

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
        if (
          s !== null &&
          s.reports.templateId !== null &&
          finalOf('titleBlockTemplate', s.reports.templateId) === undefined
        ) {
          throw new ValidationFailure('unknownReference', 'settings.reports.templateId');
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
          if (finalDevices().some((d) => d.functionNodeId === c.id || d.locationNodeId === c.id)) {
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
          if (finalOf('settings', 'settings')?.reports.templateId === c.id) {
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
            c.before !== null &&
            disciplineOfKind(c.before.kind) !== disciplineOfKind(after.kind)
          ) {
            checkDisciplineChange(c.id);
          }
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
        for (const o of [b, after]) {
          if (o === null) continue;
          if (o.kind === 'wire') {
            for (const t of wireTargets(o)) junctionsToCheck.add(t);
            wirePageDelta.set(o.pageId, (wirePageDelta.get(o.pageId) ?? 0) + (o === b ? -1 : 1));
          } else {
            // Anker an diesem Objekt (Lage, Seite, Art, Löschen) gegen den Endzustand prüfen
            addAttached(c.id);
          }
        }
        if (after?.kind === 'wire') wiresToCheck.add(c.id);
        if (after !== null) {
          perPageDelta.set(after.pageId, (perPageDelta.get(after.pageId) ?? 0) + 1);
          if (finalOf('page', after.pageId) === undefined)
            throw new ValidationFailure('unknownReference', 'pageObject.pageId');
          if (finalOf('layer', after.layerId) === undefined)
            throw new ValidationFailure('unknownReference', 'pageObject.layerId');
          if (after.kind === 'symbol') {
            const sym = finalOf('projectSymbol', after.symbolId);
            if (sym === undefined)
              throw new ValidationFailure('unknownReference', 'pageObject.symbolId');
            if (after.deviceId === null) {
              if (functionRequiresDevice(sym.definition.functionKind)) {
                throw new ValidationFailure('deviceRequired', 'pageObject.deviceId');
              }
            } else {
              if (finalOf('device', after.deviceId) === undefined) {
                throw new ValidationFailure('unknownReference', 'pageObject.deviceId');
              }
              if (after.role === 'main') mainCandidates.add(after.deviceId);
            }
          }
          if (
            after.kind === 'potentialConnector' &&
            finalOf('potential', after.potentialId) === undefined
          ) {
            throw new ValidationFailure('unknownReference', 'pageObject.potentialId');
          }
          checkDiscipline(after);
        }
        break;
      }
      case 'potential': {
        potentialDelta += (c.after === null ? 0 : 1) - (c.before === null ? 0 : 1);
        const after = c.after;
        if (after === null) {
          const users = new Set<EntityId>(state.getPotentialConnectorIds(c.id));
          for (const pc of byKind.pageObject.values()) {
            const a = pc.after as PageObject | null;
            if (a?.kind === 'potentialConnector' && a.potentialId === c.id) users.add(pc.id);
          }
          for (const uid of users) {
            const u = finalOf('pageObject', uid);
            if (u?.kind === 'potentialConnector' && u.potentialId === c.id) {
              throw new ValidationFailure('potentialInUse', 'potential');
            }
          }
        } else if (potentialNames === undefined) {
          const names = new Map<string, string>();
          potentialNames = names;
          const consider = (p: EntityTypeMap['potential']): void => {
            const prev = names.get(p.name);
            if (prev !== undefined && (byKind.potential.has(prev) || byKind.potential.has(p.id))) {
              throw new ValidationFailure('duplicatePotentialName', 'potential.name');
            }
            names.set(p.name, p.id);
          };
          for (const p of state.potentials.values()) {
            const ch = byKind.potential.get(p.id);
            if (ch === undefined) consider(p);
            else if (ch.after !== null) consider(ch.after as EntityTypeMap['potential']);
          }
          for (const ch of byKind.potential.values()) {
            if (ch.before === null && ch.after !== null) {
              consider(ch.after as EntityTypeMap['potential']);
            }
          }
        }
        break;
      }
      case 'device': {
        deviceDelta += (c.after === null ? 0 : 1) - (c.before === null ? 0 : 1);
        const after = c.after;
        if (after === null) {
          if (deviceInstances(c.id).length > 0) throw new ValidationFailure('inUse', 'device');
        } else {
          if (
            after.functionNodeId !== null &&
            finalOf('structureNode', after.functionNodeId)?.aspect !== 'function'
          ) {
            throw new ValidationFailure('unknownReference', 'device.functionNodeId');
          }
          if (
            after.locationNodeId !== null &&
            finalOf('structureNode', after.locationNodeId)?.aspect !== 'location'
          ) {
            throw new ValidationFailure('unknownReference', 'device.locationNodeId');
          }
          if (designationKeys === undefined) {
            const keys = new Map<string, string>();
            designationKeys = keys;
            for (const d of finalDevices()) {
              if (d.productCode === '') continue;
              const k = designationKey(d.functionNodeId, d.locationNodeId, d.productCode);
              const prev = keys.get(k);
              if (prev !== undefined && (byKind.device.has(prev) || byKind.device.has(d.id))) {
                throw new ValidationFailure('duplicateDesignation', 'device.productCode');
              }
              keys.set(k, d.id);
            }
          }
        }
        break;
      }
      case 'projectSymbol': {
        const after = c.after;
        // Anschlüsse können sich geändert haben: Leitungen an allen Instanzen prüfen
        for (const oid of state.getSymbolUsage(c.id)) addAttached(oid);
        if (after === null) {
          if (symbolInstances(c.id).length > 0)
            throw new ValidationFailure('inUse', 'projectSymbol');
        } else {
          if (sourceKeys === undefined) {
            const keys = new Map<string, string>();
            sourceKeys = keys;
            const consider = (s: EntityTypeMap['projectSymbol']): void => {
              const k = symbolSourceKey(s.libraryId, s.definition.key);
              const prev = keys.get(k);
              if (
                prev !== undefined &&
                (byKind.projectSymbol.has(prev) || byKind.projectSymbol.has(s.id))
              ) {
                throw new ValidationFailure(
                  'duplicateSymbolSource',
                  'projectSymbol.definition.key',
                );
              }
              keys.set(k, s.id);
            };
            for (const s of state.projectSymbols.values()) {
              const ch = byKind.projectSymbol.get(s.id);
              if (ch === undefined) consider(s);
              else if (ch.after !== null) consider(ch.after as EntityTypeMap['projectSymbol']);
            }
            for (const ch of byKind.projectSymbol.values()) {
              if (ch.before === null && ch.after !== null) {
                consider(ch.after as EntityTypeMap['projectSymbol']);
              }
            }
          }
          if (
            c.before !== null &&
            c.before.definition.representation !== after.definition.representation
          ) {
            for (const inst of symbolInstances(c.id)) checkDiscipline(inst);
          }
          const wasDeviceFree =
            c.before === null || !functionRequiresDevice(c.before.definition.functionKind);
          if (wasDeviceFree && functionRequiresDevice(after.definition.functionKind)) {
            if (symbolInstances(c.id).some((inst) => inst.deviceId === null)) {
              throw new ValidationFailure(
                'deviceRequired',
                'projectSymbol.definition.functionKind',
              );
            }
          }
        }
        break;
      }
    }
  });

  mark(-1, '');
  // Klemmen, Stecker, Kabel (M5): Referenzen und Zuordnungs-Invarianten der betroffenen Entitäten
  const positions = new Map<string, number>();
  changes.forEach((c, i) => positions.set(`${c.kind}\u0000${c.id}`, i));
  checkTerminalCableChanges(
    state,
    getTerminalCableIndex(state),
    byKind,
    finalOf,
    (kind, id) => positions.get(`${kind}\u0000${id}`) ?? -1,
    mark,
  );
  // Artikel, Zuordnungen, Berichtsvorlagen und -definitionen (M6)
  checkArticleChanges(
    state,
    getArticleIndex(state),
    byKind,
    finalOf,
    (kind, id) => positions.get(`${kind}\u0000${id}`) ?? -1,
    mark,
  );
  // SPS und Bus (M7): Referenzen, Eindeutigkeiten und Kanalzuordnungen
  checkPlcChanges(
    state,
    getPlcIndex(state),
    getTerminalCableIndex(state),
    byKind,
    finalOf,
    (kind, id) => positions.get(`${kind}\u0000${id}`) ?? -1,
    mark,
  );
  // Schaltschrankaufbau (M8): Referenzen, Eindeutigkeiten, Ansichten, Ort und Device
  checkCabinetChanges(
    state,
    getCabinetIndex(state),
    getTerminalCableIndex(state),
    byKind,
    finalOf,
    (kind, id) => positions.get(`${kind}\u0000${id}`) ?? -1,
    mark,
  );
  // Qualität und Zusammenarbeit (M10): Eindeutigkeiten und Revisionsablauf
  checkQualityChanges(state, byKind, (kind, id) => positions.get(`${kind}\u0000${id}`) ?? -1, mark);
  const lookup = {
    object: (oid: EntityId) => finalOf('pageObject', oid),
    projectSymbol: (sid: EntityId) => finalOf('projectSymbol', sid),
  };
  for (const wid of wiresToCheck) {
    const w = finalOf('pageObject', wid);
    if (w?.kind !== 'wire') continue;
    checkWireReferences(w, lookup);
    for (const t of wireTargets(w)) junctionsToCheck.add(t);
  }
  if (junctionsToCheck.size > 0) {
    // Leitungen im ChangeSet je Ziel (Nachher-Zustand)
    const changedByTarget = new Map<EntityId, EntityId[]>();
    for (const pc of byKind.pageObject.values()) {
      const a = pc.after as PageObject | null;
      if (a?.kind !== 'wire') continue;
      for (const t of wireTargets(a)) {
        const list = changedByTarget.get(t);
        if (list === undefined) changedByTarget.set(t, [pc.id]);
        else list.push(pc.id);
      }
    }
    for (const jid of junctionsToCheck) {
      if (finalOf('pageObject', jid)?.kind !== 'junction') continue;
      const ids = new Set<EntityId>(state.getAttachedWireIds(jid));
      for (const wid of changedByTarget.get(jid) ?? []) ids.add(wid);
      let n = 0;
      for (const wid of ids) {
        const w = finalOf('pageObject', wid);
        if (w?.kind === 'wire' && wireTargets(w).includes(jid)) n++;
      }
      if (n > JunctionLimits.maxWires)
        throw new ValidationFailure('junctionFull', 'pageObject.junction');
    }
  }
  if (state.potentials.size + potentialDelta > PotentialLimits.maxPotentials) {
    throw new ValidationFailure('tooMany', 'potentials');
  }
  const wiresPerPage = getWiringIndex(state).wiresPerPage;
  for (const [pageId, delta] of wirePageDelta) {
    if (delta > 0 && (wiresPerPage.get(pageId) ?? 0) + delta > WireLimits.maxWiresPerPage) {
      throw new ValidationFailure('tooMany', 'pageObject');
    }
  }
  for (const deviceId of mainCandidates) {
    let mains = 0;
    for (const inst of deviceInstances(deviceId)) if (inst.role === 'main') mains++;
    if (mains > 1) throw new ValidationFailure('duplicateMain', 'pageObject.role');
  }
  if (state.devices.size + deviceDelta > DeviceLimits.maxDevices) {
    throw new ValidationFailure('tooMany', 'devices');
  }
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
