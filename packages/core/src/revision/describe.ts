/**
 * Beschreibung der Entitäten für den Vergleich: zu welchem „Ding“ aus Sicht des Anwenders eine Entität gehört
 * (Teile zählen zu ihrem Besitzer), sein Kennzeichen und wo es gezeichnet ist.
 */
import type { EntityKind, EntityTypeMap } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { SymbolInstanceObject } from '../contracts/device';
import type { EntityId, Page, PageObject } from '../contracts/document';
import type { RevisionSubject } from '../contracts/revision';
import type { WireEnd, WireObject } from '../contracts/wiring';
import { formatPageDesignation, formatDesignation } from '../rules/designation';
import { formatDeviceDesignation } from '../rules/deviceDesignation';
import { structureChain } from '../titleblock/pageOrder';

export interface SubjectRef {
  readonly subject: RevisionSubject;
  readonly id: EntityId;
}

/** Die beiden Stände eines Vergleichs, der neuere zuerst: Er liefert Verweise und Kennzeichen. */
export type States = readonly [after: DocumentState, before: DocumentState];

/** Kennung des Eintrags für Name und Beschreibung des Projekts. */
export const ProjectTextsId = 'projectInfo';

export const subjectKey = (ref: SubjectRef): string => `${ref.subject}\u0000${ref.id}`;

const ref = (subject: RevisionSubject, id: EntityId): SubjectRef => ({ subject, id });

function first<T>(states: States, get: (state: DocumentState) => T | undefined): T | undefined {
  return get(states[0]) ?? get(states[1]);
}

/**
 * Ein Betriebsmittel mit Klemmenleiste, Kabel oder SPS-Baugruppe ist für den Anwender diese Sache. Beide Stände
 * zählen, damit der Vergleich in beide Richtungen gleich gruppiert.
 */
export function deviceSubject(states: States, deviceId: EntityId): SubjectRef {
  const strip = first(states, (s) => s.getStripByDevice(deviceId));
  if (strip !== undefined) return ref('terminalStrip', strip.id);
  const cable = first(states, (s) => s.getCableByDevice(deviceId));
  if (cable !== undefined) return ref('cable', cable.id);
  const module = first(states, (s) => s.getPlcModuleByDevice(deviceId));
  if (module !== undefined) return ref('plc', module.id);
  return ref('device', deviceId);
}

function stripSubject(states: States, stripId: EntityId): SubjectRef {
  const strip = first(states, (s) => s.terminalStrips.get(stripId));
  return strip === undefined
    ? ref('terminalStrip', stripId)
    : deviceSubject(states, strip.deviceId);
}

function cableSubject(states: States, cableId: EntityId): SubjectRef {
  const cable = first(states, (s) => s.cables.get(cableId));
  return cable === undefined ? ref('cable', cableId) : deviceSubject(states, cable.deviceId);
}

function moduleSubject(states: States, moduleId: EntityId): SubjectRef {
  const module = first(states, (s) => s.plcModules.get(moduleId));
  return module === undefined ? ref('plc', moduleId) : deviceSubject(states, module.deviceId);
}

function pageObjectSubject(states: States, o: PageObject): SubjectRef {
  switch (o.kind) {
    case 'symbol':
      return o.deviceId === null ? ref('graphic', o.id) : deviceSubject(states, o.deviceId);
    case 'wire':
    case 'junction':
    case 'continuation':
      return ref('wire', o.id);
    case 'potentialConnector':
      return ref('potential', o.potentialId);
    case 'cableDefinition':
      return deviceSubject(states, o.deviceId);
    case 'cabinetView': {
      const surface = first(states, (s) => s.cabinetSurfaces.get(o.surfaceId));
      return ref('cabinet', surface?.cabinetId ?? o.surfaceId);
    }
    default:
      return ref('graphic', o.id);
  }
}

type SubjectOf = {
  readonly [K in EntityKind]: (states: States, entity: EntityTypeMap[K]) => SubjectRef | null;
};

const byId =
  (subject: RevisionSubject) =>
  (_: States, entity: { readonly id: EntityId }): SubjectRef =>
    ref(subject, entity.id);

/** `null`: zählt im Vergleich nicht. Der Typ verlangt jede Entitätsart. */
const Subjects: SubjectOf = {
  settings: () => ref('project', 'settings'),
  property: (_, e) => ref('project', e.key),
  layer: byId('project'),
  structureNode: byId('structure'),
  titleBlockTemplate: byId('template'),
  reportTemplate: byId('template'),
  reportDefinition: byId('template'),
  projectSymbol: byId('template'),
  page: byId('page'),
  pageObject: pageObjectSubject,
  device: (states, e) => deviceSubject(states, e.id),
  potential: byId('potential'),
  terminalType: byId('terminalStrip'),
  terminalStrip: (states, e) => deviceSubject(states, e.deviceId),
  stripEntry: (states, e) => stripSubject(states, e.stripId),
  terminalBridge: (states, e) => stripSubject(states, e.stripId),
  cableType: byId('cable'),
  cable: (states, e) => deviceSubject(states, e.deviceId),
  cableCore: (states, e) => cableSubject(states, e.cableId),
  article: byId('article'),
  articleAssignment: (states, { owner }) => {
    switch (owner.kind) {
      case 'device':
        return deviceSubject(states, owner.id);
      case 'stripEntry': {
        const entry = first(states, (s) => s.stripEntries.get(owner.id));
        return entry === undefined
          ? ref('terminalStrip', owner.id)
          : stripSubject(states, entry.stripId);
      }
      case 'terminalBridge': {
        const bridge = first(states, (s) => s.terminalBridges.get(owner.id));
        return bridge === undefined
          ? ref('terminalStrip', owner.id)
          : stripSubject(states, bridge.stripId);
      }
      case 'terminalType':
        return ref('terminalStrip', owner.id);
      case 'cableType':
        return ref('cable', owner.id);
    }
  },
  plcStation: byId('plc'),
  plcModule: (states, e) => deviceSubject(states, e.deviceId),
  plcChannel: (states, e) => moduleSubject(states, e.moduleId),
  busNetwork: byId('plc'),
  busNode: (states, e) => deviceSubject(states, e.deviceId),
  cabinet: byId('cabinet'),
  cabinetSurface: (_, e) => ref('cabinet', e.cabinetId),
  cabinetRail: (states, e) =>
    ref('cabinet', first(states, (s) => s.cabinetSurfaces.get(e.surfaceId))?.cabinetId ?? e.id),
  cabinetDuct: (states, e) =>
    ref('cabinet', first(states, (s) => s.cabinetSurfaces.get(e.surfaceId))?.cabinetId ?? e.id),
  cabinetPlacement: (states, e) => deviceSubject(states, e.deviceId),
  customRule: byId('rule'),
  ruleException: () => null,
  revision: () => null,
  translation: byId('translation'),
};

export function subjectOfEntity<K extends EntityKind>(
  states: States,
  kind: K,
  entity: EntityTypeMap[K],
): SubjectRef | null {
  return Subjects[kind](states, entity);
}

// ---------------------------------------------------------------------------
// Kennzeichen
// ---------------------------------------------------------------------------

export function pageLabel(state: DocumentState, page: Page): string {
  return formatPageDesignation(
    structureChain(state, page.functionNodeId).map((n) => n.code),
    structureChain(state, page.locationNodeId).map((n) => n.code),
    page.number,
    state.settings.designationStyle,
  );
}

export function deviceLabel(state: DocumentState, deviceId: EntityId): string {
  const device = state.devices.get(deviceId);
  return device === undefined
    ? ''
    : formatDeviceDesignation(device, state.structureNodes, {
        style: state.settings.designationStyle,
      });
}

export function structureLabel(state: DocumentState, nodeId: EntityId): string {
  return formatDesignation(
    structureChain(state, nodeId).map((n) => ({ aspect: n.aspect, code: n.code })),
    state.settings.designationStyle,
  );
}

export function articleLabel(state: DocumentState, articleId: EntityId): string {
  const article = state.articles.get(articleId);
  return article === undefined ? '' : `${article.manufacturer} ${article.orderNumber}`;
}

export function connectionName(
  state: DocumentState,
  symbol: SymbolInstanceObject,
  connectionId: string,
): string {
  return (
    symbol.connectionNames[connectionId] ??
    state.projectSymbols
      .get(symbol.symbolId)
      ?.definition.connections.find((c) => c.id === connectionId)?.defaultName ??
    connectionId
  );
}

export function wireEndLabel(state: DocumentState, end: WireEnd): string {
  if (end.type === 'free') return '';
  if (end.type === 'junction') return '•';
  const o = state.pageObjects.get(end.objectId);
  if (end.type === 'connector') {
    if (o?.kind === 'potentialConnector') return state.potentials.get(o.potentialId)?.name ?? '';
    return o?.kind === 'continuation' ? o.name : '';
  }
  if (o?.kind !== 'symbol') return '';
  const pin = o.stripAssignments?.[end.connectionId];
  const entry = pin === undefined ? undefined : state.stripEntries.get(pin.entryId);
  const name =
    entry !== undefined && entry.kind !== 'accessory'
      ? entry.name
      : connectionName(state, o, end.connectionId);
  return o.deviceId === null ? name : `${deviceLabel(state, o.deviceId)}:${name}`;
}

function wireLabel(state: DocumentState, wire: WireObject): string {
  return wire.attributes.number !== ''
    ? wire.attributes.number
    : `${wireEndLabel(state, wire.from)} – ${wireEndLabel(state, wire.to)}`;
}

const short = (text: string): string => (text.length > 60 ? `${text.slice(0, 59)}…` : text);

function objectLabel(state: DocumentState, o: PageObject): string {
  if (o.kind === 'wire') return wireLabel(state, o);
  if (o.kind === 'junction') return '•';
  if (o.kind === 'continuation') return o.name;
  if (o.kind === 'text') return short(o.content);
  const page = state.pages.get(o.pageId);
  return page === undefined ? '' : pageLabel(state, page);
}

/** Kennzeichen des Dings in einem Stand; `null`, wenn es dort fehlt. */
export function subjectDesignation(
  state: DocumentState,
  { subject, id }: SubjectRef,
): string | null {
  switch (subject) {
    case 'project': {
      if (id === 'settings' || id === ProjectTextsId) return '';
      if (state.properties.has(id)) return id;
      const layer = state.layers.get(id);
      return layer === undefined ? null : layer.name || (layer.builtinKey ?? '');
    }
    case 'structure':
      return state.structureNodes.has(id) ? structureLabel(state, id) : null;
    case 'page': {
      const page = state.pages.get(id);
      return page === undefined ? null : pageLabel(state, page);
    }
    case 'device':
      return state.devices.has(id) ? deviceLabel(state, id) : null;
    case 'terminalStrip': {
      const strip = state.terminalStrips.get(id);
      return strip === undefined
        ? (state.terminalTypes.get(id)?.name ?? null)
        : deviceLabel(state, strip.deviceId);
    }
    case 'cable': {
      const cable = state.cables.get(id);
      return cable === undefined
        ? (state.cableTypes.get(id)?.name ?? null)
        : deviceLabel(state, cable.deviceId);
    }
    case 'plc': {
      const module = state.plcModules.get(id);
      if (module !== undefined) return deviceLabel(state, module.deviceId);
      return state.plcStations.get(id)?.name ?? state.busNetworks.get(id)?.name ?? null;
    }
    case 'cabinet':
      return state.cabinets.get(id)?.name ?? null;
    case 'potential':
      return state.potentials.get(id)?.name ?? null;
    case 'article':
      return state.articles.has(id) ? articleLabel(state, id) : null;
    case 'wire':
    case 'graphic': {
      const o = state.pageObjects.get(id);
      return o === undefined ? null : objectLabel(state, o);
    }
    case 'translation': {
      const translation = state.translations.get(id);
      return translation === undefined ? null : short(translation.source);
    }
    case 'rule':
      return state.customRules.get(id)?.name ?? null;
    case 'template':
      return (
        state.titleBlockTemplates.get(id)?.name ??
        state.reportTemplates.get(id)?.name ??
        state.reportDefinitions.get(id)?.title ??
        state.projectSymbols.get(id)?.definition.name.de ??
        null
      );
  }
}

// ---------------------------------------------------------------------------
// Fundstellen
// ---------------------------------------------------------------------------

/** Symbole und Kabeldefinitionslinien eines Betriebsmittels. */
export function deviceObjectIds(state: DocumentState, deviceId: EntityId): readonly EntityId[] {
  return [...state.getDeviceObjectIds(deviceId), ...state.getCableDefinitionIds(deviceId)];
}

export function pagesOfObjects(state: DocumentState, objectIds: readonly EntityId[]): EntityId[] {
  return objectIds.flatMap((id) => state.pageObjects.get(id)?.pageId ?? []);
}

/** Betriebsmittel hinter einem Ding, sofern es eines hat. */
export function subjectDeviceId(states: States, { subject, id }: SubjectRef): EntityId | null {
  if (subject === 'device') return id;
  if (subject === 'terminalStrip') {
    return first(states, (s) => s.terminalStrips.get(id))?.deviceId ?? null;
  }
  if (subject === 'cable') return first(states, (s) => s.cables.get(id))?.deviceId ?? null;
  if (subject === 'plc') return first(states, (s) => s.plcModules.get(id))?.deviceId ?? null;
  return null;
}
