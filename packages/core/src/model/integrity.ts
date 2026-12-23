import {
  BuiltinIds,
  BuiltinLayerKeys,
  LayerLimits,
  PageObjectLimits,
  PropertyLimits,
  StructureLimits,
} from '../contracts/document';
import type {
  DocumentSnapshot,
  EntityId,
  StructureAspect,
  StructureNode,
} from '../contracts/document';
import { DeviceLimits } from '../contracts/device';
import type { EcadResult } from '../contracts/errors';
import { err, ok } from '../result';
import { designationKey } from '../rules/deviceDesignation';
import { disciplineOfKind } from '../rules/discipline';
import { checkObjectDiscipline } from './disciplineChecks';
import { functionRequiresDevice } from './functionKinds';
import { symbolSourceKey } from './state';
import { checkProjectSymbol } from './symbolValidate';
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
import type { StateParts } from './state';
import { JunctionLimits, PotentialLimits, WireLimits } from '../contracts/wiring';
import { checkAllQuality } from './qualityReferences';
import {
  checkCustomRule,
  checkRuleException,
  checkRevision,
  checkTranslation,
} from './qualityValidate';
import { checkPotential } from './wiringValidate';
import { checkWireReferences } from './wiringReferences';
import { wireTargets } from './wiringIndex';
import type { TerminalCableIndex } from './terminalCableIndex';
import type { ArticleIndex } from './articleIndex';
import { checkAllArticles } from './articleReferences';
import type { PlcIndex } from './plcIndex';
import { checkAllPlc } from './plcReferences';
import type { CabinetIndex } from './cabinetIndex';
import { checkAllCabinet } from './cabinetReferences';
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
import {
  checkArticle,
  checkArticleAssignment,
  checkReportDefinition,
  checkReportTemplate,
} from './articleValidate';
import { checkAllTerminalCable } from './terminalCableReferences';
import {
  checkCable,
  checkCableCore,
  checkCableType,
  checkStripEntry,
  checkTerminalBridge,
  checkTerminalStrip,
  checkTerminalType,
} from './terminalCableValidate';

/** Schlüssel für Seitennummer-Eindeutigkeit je (Funktion, Ort). */
export function pageNumberKey(page: {
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
  readonly number: number;
}): string {
  return `${page.functionNodeId ?? ''}|${page.locationNodeId ?? ''}|${String(page.number)}`;
}

export function siblingCodeKey(node: Pick<StructureNode, 'aspect' | 'parentId' | 'code'>): string {
  return `${node.aspect}|${node.parentId ?? ''}|${node.code}`;
}

/** Prüft Tiefe/Zyklus eines Knotens über Elternverweise. `get` liefert den Zielzustand. */
export function checkNodeAncestry(
  node: StructureNode,
  get: (id: EntityId) => StructureNode | undefined,
): void {
  let depth = 1;
  let current = node;
  const aspect: StructureAspect = node.aspect;
  while (current.parentId !== null) {
    const parent = get(current.parentId);
    if (parent === undefined)
      throw new ValidationFailure('unknownReference', 'structureNode.parentId');
    if (parent.aspect !== aspect)
      throw new ValidationFailure('aspectMismatch', 'structureNode.parentId');
    if (parent.id === node.id) throw new ValidationFailure('cycle', 'structureNode.parentId');
    depth++;
    if (depth > StructureLimits.maxDepth)
      throw new ValidationFailure('maxDepth', 'structureNode.parentId');
    current = parent;
  }
}

/** Vollständige Prüfung eines Schnappschusses (alle Entitäten, Referenzen, Eindeutigkeit). */
export function checkSnapshotIntegrity(
  parts: StateParts,
  snapshot: DocumentSnapshot,
  terminalIndex: TerminalCableIndex,
  articleIndex: ArticleIndex,
  plcIndex: PlcIndex,
  cabinetIndex: CabinetIndex,
): EcadResult<void> {
  try {
    checkSettings(parts.settings);
    if (
      parts.settings.defaultTemplateId !== null &&
      !parts.titleBlockTemplates.has(parts.settings.defaultTemplateId)
    ) {
      throw new ValidationFailure('unknownReference', 'settings.defaultTemplateId');
    }
    if (
      parts.settings.reports.templateId !== null &&
      !parts.titleBlockTemplates.has(parts.settings.reports.templateId)
    ) {
      throw new ValidationFailure('unknownReference', 'settings.reports.templateId');
    }
    if (snapshot.properties.length > PropertyLimits.maxProperties)
      throw new ValidationFailure('tooMany', 'properties');
    for (const p of parts.properties.values()) checkProperty(p);
    for (const t of parts.titleBlockTemplates.values()) checkTitleBlockTemplate(t);
    if (parts.layers.size > LayerLimits.maxLayers) throw new ValidationFailure('tooMany', 'layers');
    for (const l of parts.layers.values()) checkLayer(l);
    for (const key of BuiltinLayerKeys) {
      if (parts.layers.get(BuiltinIds.layers[key])?.builtinKey !== key) {
        throw new ValidationFailure('missingBuiltinLayer', `layers.${key}`);
      }
    }

    const codes = new Set<string>();
    for (const n of parts.structureNodes.values()) {
      checkStructureNode(n);
      const k = siblingCodeKey(n);
      if (codes.has(k)) throw new ValidationFailure('duplicateCode', 'structureNode.code');
      codes.add(k);
      checkNodeAncestry(n, (id) => parts.structureNodes.get(id));
    }

    const numbers = new Set<string>();
    for (const p of parts.pages.values()) {
      checkPage(p);
      const fn = p.functionNodeId === null ? undefined : parts.structureNodes.get(p.functionNodeId);
      if (p.functionNodeId !== null && fn?.aspect !== 'function') {
        throw new ValidationFailure('unknownReference', 'page.functionNodeId');
      }
      const loc =
        p.locationNodeId === null ? undefined : parts.structureNodes.get(p.locationNodeId);
      if (p.locationNodeId !== null && loc?.aspect !== 'location') {
        throw new ValidationFailure('unknownReference', 'page.locationNodeId');
      }
      if (p.templateId !== null && !parts.titleBlockTemplates.has(p.templateId)) {
        throw new ValidationFailure('unknownReference', 'page.templateId');
      }
      const k = pageNumberKey(p);
      if (numbers.has(k)) throw new ValidationFailure('duplicatePageNumber', 'page.number');
      numbers.add(k);
    }

    if (parts.devices.size > DeviceLimits.maxDevices)
      throw new ValidationFailure('tooMany', 'devices');
    const designations = new Set<string>();
    for (const d of parts.devices.values()) {
      checkDevice(d);
      if (
        d.functionNodeId !== null &&
        parts.structureNodes.get(d.functionNodeId)?.aspect !== 'function'
      ) {
        throw new ValidationFailure('unknownReference', 'device.functionNodeId');
      }
      if (
        d.locationNodeId !== null &&
        parts.structureNodes.get(d.locationNodeId)?.aspect !== 'location'
      ) {
        throw new ValidationFailure('unknownReference', 'device.locationNodeId');
      }
      if (d.productCode !== '') {
        const k = designationKey(d.functionNodeId, d.locationNodeId, d.productCode);
        if (designations.has(k))
          throw new ValidationFailure('duplicateDesignation', 'device.productCode');
        designations.add(k);
      }
    }
    const sources = new Set<string>();
    for (const s of parts.projectSymbols.values()) {
      checkProjectSymbol(s);
      const k = symbolSourceKey(s.libraryId, s.definition.key);
      if (sources.has(k)) throw new ValidationFailure('duplicateSymbolSource', 'projectSymbol');
      sources.add(k);
    }

    if (parts.potentials.size > PotentialLimits.maxPotentials)
      throw new ValidationFailure('tooMany', 'potentials');
    const potentialNames = new Set<string>();
    for (const p of parts.potentials.values()) {
      checkPotential(p);
      if (potentialNames.has(p.name))
        throw new ValidationFailure('duplicatePotentialName', 'potential.name');
      potentialNames.add(p.name);
    }

    const mains = new Set<EntityId>();
    const perPage = new Map<EntityId, number>();
    const wiresPerPage = new Map<EntityId, number>();
    const junctionWires = new Map<EntityId, number>();
    const lookup = {
      object: (oid: EntityId) => parts.pageObjects.get(oid),
      projectSymbol: (sid: EntityId) => parts.projectSymbols.get(sid),
    };
    for (const o of parts.pageObjects.values()) {
      checkPageObject(o);
      if (!parts.pages.has(o.pageId))
        throw new ValidationFailure('unknownReference', 'pageObject.pageId');
      if (!parts.layers.has(o.layerId))
        throw new ValidationFailure('unknownReference', 'pageObject.layerId');
      const c = (perPage.get(o.pageId) ?? 0) + 1;
      if (c > PageObjectLimits.maxObjectsPerPage)
        throw new ValidationFailure('tooMany', 'pageObject');
      perPage.set(o.pageId, c);
      checkObjectDiscipline(
        o,
        disciplineOfKind(parts.pages.get(o.pageId)?.kind ?? 'schematic'),
        o.kind === 'symbol' ? parts.projectSymbols.get(o.symbolId)?.definition : undefined,
      );
      if (o.kind === 'symbol') {
        const sym = parts.projectSymbols.get(o.symbolId);
        if (sym === undefined)
          throw new ValidationFailure('unknownReference', 'pageObject.symbolId');
        if (o.deviceId === null) {
          if (functionRequiresDevice(sym.definition.functionKind)) {
            throw new ValidationFailure('deviceRequired', 'pageObject.deviceId');
          }
        } else {
          if (!parts.devices.has(o.deviceId)) {
            throw new ValidationFailure('unknownReference', 'pageObject.deviceId');
          }
          if (o.role === 'main') {
            if (mains.has(o.deviceId))
              throw new ValidationFailure('duplicateMain', 'pageObject.role');
            mains.add(o.deviceId);
          }
        }
      } else if (o.kind === 'wire') {
        checkWireReferences(o, lookup);
        const w = (wiresPerPage.get(o.pageId) ?? 0) + 1;
        if (w > WireLimits.maxWiresPerPage) throw new ValidationFailure('tooMany', 'pageObject');
        wiresPerPage.set(o.pageId, w);
        for (const t of wireTargets(o)) {
          if (parts.pageObjects.get(t)?.kind !== 'junction') continue;
          const n = (junctionWires.get(t) ?? 0) + 1;
          if (n > JunctionLimits.maxWires)
            throw new ValidationFailure('junctionFull', 'pageObject.junction');
          junctionWires.set(t, n);
        }
      } else if (o.kind === 'potentialConnector') {
        if (!parts.potentials.has(o.potentialId))
          throw new ValidationFailure('unknownReference', 'pageObject.potentialId');
      }
    }
    // Klemmen, Stecker, Kabel (M5): Entitäten, dann Referenzen und Zuordnungen
    for (const t of parts.terminalTypes.values()) checkTerminalType(t);
    for (const s of parts.terminalStrips.values()) checkTerminalStrip(s);
    for (const e of parts.stripEntries.values()) checkStripEntry(e);
    for (const b of parts.terminalBridges.values()) checkTerminalBridge(b);
    for (const t of parts.cableTypes.values()) checkCableType(t);
    for (const c of parts.cables.values()) checkCable(c);
    for (const c of parts.cableCores.values()) checkCableCore(c);
    checkAllTerminalCable(parts, terminalIndex);
    // SPS und Bus (M7): Entitäten, dann Referenzen und Kanalzuordnungen
    for (const s of parts.plcStations.values()) checkPlcStation(s);
    for (const m of parts.plcModules.values()) checkPlcModule(m);
    for (const c of parts.plcChannels.values()) checkPlcChannel(c);
    for (const n of parts.busNetworks.values()) checkBusNetwork(n);
    for (const n of parts.busNodes.values()) checkBusNode(n);
    checkAllPlc(parts, plcIndex);
    // Schaltschrankaufbau (M8): Entitäten, dann Referenzen (auch der Ansichten)
    for (const c of parts.cabinets.values()) checkCabinet(c);
    for (const s of parts.cabinetSurfaces.values()) checkCabinetSurface(s);
    for (const x of parts.cabinetRails.values()) checkCabinetRail(x);
    for (const d of parts.cabinetDucts.values()) checkCabinetDuct(d);
    for (const p of parts.cabinetPlacements.values()) checkCabinetPlacement(p);
    checkAllCabinet(parts, cabinetIndex);
    // Artikel, Zuordnungen, Berichtsvorlagen und -definitionen (M6)
    for (const a of parts.articles.values()) checkArticle(a);
    for (const a of parts.articleAssignments.values()) checkArticleAssignment(a);
    for (const t of parts.reportTemplates.values()) checkReportTemplate(t);
    for (const d of parts.reportDefinitions.values()) checkReportDefinition(d);
    checkAllArticles(parts, articleIndex);
    // Qualität und Zusammenarbeit (M10)
    for (const x of parts.customRules.values()) checkCustomRule(x);
    for (const x of parts.ruleExceptions.values()) checkRuleException(x);
    for (const x of parts.revisions.values()) checkRevision(x);
    for (const x of parts.translations.values()) checkTranslation(x);
    checkAllQuality(parts);
    return ok(undefined);
  } catch (e) {
    if (e instanceof ValidationFailure) return err(invalidChange(e.reason, e.field));
    throw e;
  }
}
