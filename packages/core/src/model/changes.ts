import type { ChangeSet, EntityChange, EntityKind } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import type {
  EntityId,
  Layer,
  Page,
  PageObject,
  ProjectProperty,
  ProjectSettings,
  StructureNode,
} from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { ProjectSymbol } from '../contracts/symbol';
import type { TitleBlockTemplate } from '../contracts/titleBlock';
import type { PotentialDefinition } from '../contracts/wiring';
import { ecadError, err, ok } from '../result';
import { canonicalEquals } from './canonical';
import { getEntity, validateChangeSet } from './changeValidation';
import {
  buildPageIndex,
  createObjectComparator,
  getModelIndex,
  getPageIndex,
  getWiringIndex,
  makeState,
  updateModelIndex,
  type PageIndex,
} from './state';
import { isPatched, patchExisting } from './patchedMap';
import { updateWiringIndex } from './wiringIndex';
import { updateTerminalCableIndex } from './terminalCableIndex';
import { getArticleIndex, getTerminalCableIndex, getPlcIndex } from './state';
import { updatePlcIndex } from './plcIndex';
import { getCabinetIndex } from './state';
import { updateCabinetIndex } from './cabinetIndex';
import { updateArticleIndex } from './articleIndex';

/** Kehrt ein ChangeSet um: Vorher/Nachher tauschen, Reihenfolge umkehren. */
export function invertChangeSet(cs: ChangeSet): ChangeSet {
  const changes: EntityChange[] = [];
  for (let i = cs.changes.length - 1; i >= 0; i--) {
    const c = cs.changes[i];
    if (c === undefined) continue;
    changes.push({ kind: c.kind, id: c.id, before: c.after, after: c.before } as EntityChange);
  }
  return { changes };
}

/**
 * Fasst `a` (zuerst) und `b` (danach) zusammen: je (kind, id) Vorher aus `a`, Nachher aus `b`.
 * Anlegen+Löschen hebt sich auf; Änderungen, die den Ausgangswert wiederherstellen, entfallen.
 * Reihenfolge: Einträge von `a` in ihrer Reihenfolge, dann neue Einträge von `b`.
 */
export function composeChangeSets(a: ChangeSet, b: ChangeSet): ChangeSet {
  const bByKey = new Map<string, EntityChange>();
  for (const c of b.changes) bByKey.set(`${c.kind}\u0000${c.id}`, c);
  const used = new Set<string>();
  const out: EntityChange[] = [];
  for (const ca of a.changes) {
    const key = `${ca.kind}\u0000${ca.id}`;
    const cb = bByKey.get(key);
    if (cb === undefined) {
      out.push(ca);
      continue;
    }
    used.add(key);
    const before = ca.before;
    const after = cb.after;
    if (before === null && after === null) continue;
    if (before !== null && after !== null && canonicalEquals(before, after)) continue;
    out.push({ kind: ca.kind, id: ca.id, before, after } as EntityChange);
  }
  for (const cb of b.changes) {
    if (!used.has(`${cb.kind}\u0000${cb.id}`)) out.push(cb);
  }
  return { changes: out };
}

type Mutable<K extends EntityKind> = K extends 'property'
  ? Map<string, ProjectProperty>
  : K extends 'structureNode'
    ? Map<EntityId, StructureNode>
    : K extends 'layer'
      ? Map<EntityId, Layer>
      : K extends 'titleBlockTemplate'
        ? Map<EntityId, TitleBlockTemplate>
        : K extends 'page'
          ? Map<EntityId, Page>
          : K extends 'pageObject'
            ? Map<EntityId, PageObject>
            : K extends 'device'
              ? Map<EntityId, Device>
              : K extends 'projectSymbol'
                ? Map<EntityId, ProjectSymbol>
                : K extends 'potential'
                  ? Map<EntityId, PotentialDefinition>
                  : never;

function mismatch(index: number, c: EntityChange): EcadResult<never> {
  return err(
    ecadError(
      'INVALID_DOCUMENT_CHANGE',
      { reason: 'beforeMismatch', index, kind: c.kind },
      `before value of change ${String(index)} (${c.kind}) does not match the current state`,
    ),
  );
}

/**
 * Stand mit echter Seitenobjekt-Tabelle: Nach einer Transaktion mit `patch` arbeiten Prüfung, Berichte und
 * Export wieder auf einer gewöhnlichen `Map`. Ohne Ersetzungen derselbe Zustand.
 */
export function materializeState(state: DocumentState): DocumentState {
  if (!isPatched(state.pageObjects)) return state;
  return makeState(
    { ...state, pageObjects: new Map(state.pageObjects) },
    getPageIndex(state),
    getModelIndex(state),
    getWiringIndex(state),
    getTerminalCableIndex(state),
    getArticleIndex(state),
    getPlcIndex(state),
    getCabinetIndex(state),
  );
}

export interface ApplyOptions {
  /**
   * Nur für Zwischenschritte einer Transaktion (Ziehen): ersetzte Seitenobjekte großer Projekte merken statt
   * alle zu kopieren. Den Stand vor dem Abschluss mit `materializeState` wieder zu einer echten Kopie machen.
   */
  readonly patch?: boolean;
}

/**
 * Wendet ein ChangeSet auf einen Zustand an und liefert einen NEUEN Zustand (Strukturteilung:
 * unveränderte Entitäten und unberührte Maps bleiben referenzgleich). Prüft zuerst `before` gegen den
 * aktuellen Zustand (kanonisch), dann `validateChangeSet(cs, state)`. Fehler ändern nichts.
 * Ein leeres ChangeSet liefert denselben Zustand zurück. Sonst steigt `revision` um 1.
 */
export function applyChangeSet(
  state: DocumentState,
  cs: ChangeSet,
  options: ApplyOptions = {},
): EcadResult<DocumentState> {
  if (cs.changes.length === 0) return ok(state);

  for (let i = 0; i < cs.changes.length; i++) {
    const c = cs.changes[i];
    if (c === undefined) continue;
    const current = getEntity(state, c.kind, c.id) ?? null;
    if (c.before !== current && !canonicalEquals(c.before, current)) return mismatch(i, c);
  }
  const valid = validateChangeSet(cs, state);
  if (!valid.ok) return valid;

  let settings: ProjectSettings = state.settings;
  let properties: Map<string, ProjectProperty> | null = null;
  let structureNodes: Map<EntityId, StructureNode> | null = null;
  let layers: Map<EntityId, Layer> | null = null;
  let templates: Map<EntityId, TitleBlockTemplate> | null = null;
  let pages: Map<EntityId, Page> | null = null;
  let objects: Map<EntityId, PageObject> | null = null;
  let devices: Map<EntityId, Device> | null = null;
  let projectSymbols: Map<EntityId, ProjectSymbol> | null = null;
  let potentials: Map<EntityId, PotentialDefinition> | null = null;
  let layerOrderChanged = false;
  /** M5- bis M10-Entitäten: generisch (gleiche Form Map<ID, Entität>), copy-on-write. */
  const TerminalCableStateKeys = {
    terminalType: 'terminalTypes',
    terminalStrip: 'terminalStrips',
    stripEntry: 'stripEntries',
    terminalBridge: 'terminalBridges',
    cableType: 'cableTypes',
    cable: 'cables',
    cableCore: 'cableCores',
    article: 'articles',
    articleAssignment: 'articleAssignments',
    reportTemplate: 'reportTemplates',
    reportDefinition: 'reportDefinitions',
    plcStation: 'plcStations',
    plcModule: 'plcModules',
    plcChannel: 'plcChannels',
    busNetwork: 'busNetworks',
    busNode: 'busNodes',
    cabinet: 'cabinets',
    cabinetSurface: 'cabinetSurfaces',
    cabinetRail: 'cabinetRails',
    cabinetDuct: 'cabinetDucts',
    cabinetPlacement: 'cabinetPlacements',
    customRule: 'customRules',
    ruleException: 'ruleExceptions',
    revision: 'revisions',
    translation: 'translations',
  } as const;
  type TerminalCableKind = keyof typeof TerminalCableStateKeys;
  const terminalMaps: Partial<Record<TerminalCableKind, Map<EntityId, unknown>>> = {};

  const edit = <K extends EntityKind>(
    current: Mutable<K> | null,
    source: ReadonlyMap<string, unknown>,
  ): Mutable<K> => (current ?? new Map(source)) as Mutable<K>;

  // Große Projekte beim Verschieben: nur die ersetzten Seitenobjekte merken statt alle zu kopieren.
  const objectChanges = new Map<EntityId, PageObject | null>();
  for (const c of cs.changes) {
    if (c.kind === 'pageObject') objectChanges.set(c.id, c.after);
  }
  const patchedObjects =
    options.patch !== true || objectChanges.size === 0
      ? null
      : patchExisting(state.pageObjects, objectChanges);

  for (const c of cs.changes) {
    switch (c.kind) {
      case 'settings':
        if (c.after !== null) settings = c.after;
        break;
      case 'property':
        properties = edit<'property'>(properties, state.properties);
        if (c.after === null) properties.delete(c.id);
        else properties.set(c.id, c.after);
        break;
      case 'structureNode':
        structureNodes = edit<'structureNode'>(structureNodes, state.structureNodes);
        if (c.after === null) structureNodes.delete(c.id);
        else structureNodes.set(c.id, c.after);
        break;
      case 'layer':
        layers = edit<'layer'>(layers, state.layers);
        if (c.before?.sortOrder !== c.after?.sortOrder) {
          layerOrderChanged = true;
        }
        if (c.after === null) layers.delete(c.id);
        else layers.set(c.id, c.after);
        break;
      case 'titleBlockTemplate':
        templates = edit<'titleBlockTemplate'>(templates, state.titleBlockTemplates);
        if (c.after === null) templates.delete(c.id);
        else templates.set(c.id, c.after);
        break;
      case 'page':
        pages = edit<'page'>(pages, state.pages);
        if (c.after === null) pages.delete(c.id);
        else pages.set(c.id, c.after);
        break;
      case 'pageObject':
        if (patchedObjects !== null) break;
        objects = edit<'pageObject'>(objects, state.pageObjects);
        if (c.after === null) objects.delete(c.id);
        else objects.set(c.id, c.after);
        break;
      case 'device':
        devices = edit<'device'>(devices, state.devices);
        if (c.after === null) devices.delete(c.id);
        else devices.set(c.id, c.after);
        break;
      case 'projectSymbol':
        projectSymbols = edit<'projectSymbol'>(projectSymbols, state.projectSymbols);
        if (c.after === null) projectSymbols.delete(c.id);
        else projectSymbols.set(c.id, c.after);
        break;
      case 'potential':
        potentials = edit<'potential'>(potentials, state.potentials);
        if (c.after === null) potentials.delete(c.id);
        else potentials.set(c.id, c.after);
        break;
      default: {
        const kind: TerminalCableKind = c.kind;
        const m = (terminalMaps[kind] ??= new Map<EntityId, unknown>(
          state[TerminalCableStateKeys[kind]],
        ));
        if (c.after === null) m.delete(c.id);
        else m.set(c.id, c.after);
      }
    }
  }
  const terminalPart = <K extends TerminalCableKind>(
    kind: K,
  ): DocumentState[(typeof TerminalCableStateKeys)[K]] =>
    (terminalMaps[kind] ??
      state[TerminalCableStateKeys[kind]]) as DocumentState[(typeof TerminalCableStateKeys)[K]];
  const stripEntries = terminalPart('stripEntry');
  const cableCores = terminalPart('cableCore');
  const articleAssignments = terminalPart('articleAssignment');
  const reportDefinitions = terminalPart('reportDefinition');
  const plcModules = terminalPart('plcModule');
  const plcChannels = terminalPart('plcChannel');
  const cabinetSurfaces = terminalPart('cabinetSurface');
  const cabinetPlacements = terminalPart('cabinetPlacement');

  const newLayers = layers ?? state.layers;
  const newObjects = patchedObjects ?? objects ?? state.pageObjects;
  const oldIndex = getPageIndex(state);
  let index: PageIndex;
  if (layerOrderChanged) index = buildPageIndex(newLayers, newObjects);
  else if (newObjects === state.pageObjects) index = oldIndex;
  else index = updatePageIndex(oldIndex, newLayers, newObjects, cs.changes);

  return ok(
    makeState(
      {
        revision: state.revision + 1,
        settings,
        properties: properties ?? state.properties,
        structureNodes: structureNodes ?? state.structureNodes,
        layers: newLayers,
        titleBlockTemplates: templates ?? state.titleBlockTemplates,
        pages: pages ?? state.pages,
        pageObjects: newObjects,
        devices: devices ?? state.devices,
        projectSymbols: projectSymbols ?? state.projectSymbols,
        potentials: potentials ?? state.potentials,
        terminalTypes: terminalPart('terminalType'),
        terminalStrips: terminalPart('terminalStrip'),
        stripEntries,
        terminalBridges: terminalPart('terminalBridge'),
        cableTypes: terminalPart('cableType'),
        cables: terminalPart('cable'),
        cableCores,
        articles: terminalPart('article'),
        articleAssignments,
        reportTemplates: terminalPart('reportTemplate'),
        reportDefinitions,
        plcStations: terminalPart('plcStation'),
        plcModules,
        plcChannels,
        busNetworks: terminalPart('busNetwork'),
        busNodes: terminalPart('busNode'),
        cabinets: terminalPart('cabinet'),
        cabinetSurfaces,
        cabinetRails: terminalPart('cabinetRail'),
        cabinetDucts: terminalPart('cabinetDuct'),
        cabinetPlacements,
        customRules: terminalPart('customRule'),
        ruleExceptions: terminalPart('ruleException'),
        revisions: terminalPart('revision'),
        translations: terminalPart('translation'),
      },
      index,
      updateModelIndex(getModelIndex(state), cs.changes),
      updateWiringIndex(getWiringIndex(state), cs.changes),
      updateTerminalCableIndex(getTerminalCableIndex(state), cs.changes, {
        stripEntries,
        cableCores,
      }),
      updateArticleIndex(getArticleIndex(state), cs.changes, {
        articleAssignments,
        reportDefinitions,
      }),
      updatePlcIndex(getPlcIndex(state), cs.changes, { plcModules, plcChannels }),
      updateCabinetIndex(getCabinetIndex(state), cs.changes, {
        cabinetSurfaces,
        cabinetPlacements,
      }),
    ),
  );
}

/** Pflegt den Seitenindex inkrementell; Seiten ohne Objektänderung bleiben referenzgleich. */
function updatePageIndex(
  old: PageIndex,
  layers: ReadonlyMap<EntityId, Layer>,
  objects: ReadonlyMap<EntityId, PageObject>,
  changes: readonly EntityChange[],
): PageIndex {
  const removals = new Map<EntityId, Set<EntityId>>();
  const insertions = new Map<EntityId, EntityId[]>();
  const touch = <T>(m: Map<EntityId, T>, page: EntityId, make: () => T): T => {
    let v = m.get(page);
    if (v === undefined) {
      v = make();
      m.set(page, v);
    }
    return v;
  };

  for (const c of changes) {
    if (c.kind !== 'pageObject') continue;
    const b = c.before;
    const a = c.after;
    const samePosition =
      b !== null && a !== null
        ? b.pageId === a.pageId && b.layerId === a.layerId && b.z === a.z
        : false;
    if (samePosition) continue; // Position in der Zeichenreihenfolge unverändert
    if (b !== null) touch(removals, b.pageId, () => new Set()).add(c.id);
    if (a !== null) touch(insertions, a.pageId, () => []).push(c.id);
  }
  if (removals.size === 0 && insertions.size === 0) return old;

  const result = new Map(old);
  const cmp = createObjectComparator(layers, objects);
  const pagesTouched = new Set<EntityId>([...removals.keys(), ...insertions.keys()]);
  for (const pageId of pagesTouched) {
    const gone = removals.get(pageId);
    const add = insertions.get(pageId) ?? [];
    let list: EntityId[] = (old.get(pageId) ?? []).slice();
    if (gone !== undefined) list = list.filter((id) => !gone.has(id));
    if (add.length > 64) {
      for (const id of add) list.push(id);
      list.sort(cmp);
    } else {
      for (const id of add) {
        let lo = 0;
        let hi = list.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const m = list[mid];
          if (m !== undefined && cmp(m, id) < 0) lo = mid + 1;
          else hi = mid;
        }
        list.splice(lo, 0, id);
      }
    }
    if (list.length === 0) result.delete(pageId);
    else result.set(pageId, list);
  }
  return result;
}
