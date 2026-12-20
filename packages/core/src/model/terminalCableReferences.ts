import type { Cable, CableCore, CableDefinitionObject, CableType } from '../contracts/cables';
import { CableLimits } from '../contracts/cables';
import type { EntityChange, EntityKind, EntityTypeMap } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Device, SymbolInstanceObject } from '../contracts/device';
import type { EntityId, PageObject } from '../contracts/document';
import type { ProjectSymbol } from '../contracts/symbol';
import type {
  StripAssignments,
  StripEntry,
  TerminalBridge,
  TerminalEntry,
  TerminalStrip,
  TerminalType,
} from '../contracts/terminals';
import { TerminalLimits } from '../contracts/terminals';
import type { WireObject } from '../contracts/wiring';
import { resolveStripSlots } from '../rules/stripRules';
import { ValidationFailure } from './primitives';
import { assignedEntryIds, type TerminalCableIndex } from './terminalCableIndex';

/**
 * Referenzen und Invarianten der Klemmen-/Kabelentitäten (ADR 0028/0029/0031), beim Schreiben (Ende eines
 * ChangeSets, nur betroffene Entitäten) UND beim Laden (alles). Beide Wege prüfen über dieselben
 * Funktionen gegen eine Sicht `TerminalCableView` auf den (End-)Zustand.
 */

export interface TerminalCableView {
  device(id: EntityId): Device | undefined;
  object(id: EntityId): PageObject | undefined;
  projectSymbol(id: EntityId): ProjectSymbol | undefined;
  terminalType(id: EntityId): TerminalType | undefined;
  strip(id: EntityId): TerminalStrip | undefined;
  entry(id: EntityId): StripEntry | undefined;
  bridge(id: EntityId): TerminalBridge | undefined;
  cableType(id: EntityId): CableType | undefined;
  cable(id: EntityId): Cable | undefined;
  core(id: EntityId): CableCore | undefined;
  stripsOfDevice(deviceId: EntityId): readonly TerminalStrip[];
  cablesOfDevice(deviceId: EntityId): readonly Cable[];
  entriesOfStrip(stripId: EntityId): readonly StripEntry[];
  bridgesOfStrip(stripId: EntityId): readonly TerminalBridge[];
  /** Symbolinstanzen mit mindestens einer Zuordnung auf den Eintrag. */
  instancesOfEntry(entryId: EntityId): readonly SymbolInstanceObject[];
  coresOfCable(cableId: EntityId): readonly CableCore[];
  wiresOfCore(coreId: EntityId): readonly WireObject[];
  cableDefinitionsOfDevice(deviceId: EntityId): readonly CableDefinitionObject[];
  entriesOfType(typeId: EntityId): readonly TerminalEntry[];
  cablesOfType(typeId: EntityId): readonly Cable[];
}

function fail(reason: string, field: string): never {
  throw new ValidationFailure(reason, field);
}

// --- Leisten ------------------------------------------------------------------------------------

/** Leiste: Device existiert, höchstens eine Leiste je Device, Device ist kein Kabel. */
export function checkStripReferences(strip: TerminalStrip, view: TerminalCableView): void {
  if (view.device(strip.deviceId) === undefined) {
    fail('unknownReference', 'terminalStrip.deviceId');
  }
  if (view.stripsOfDevice(strip.deviceId).length > 1) {
    fail('duplicateStrip', 'terminalStrip.deviceId');
  }
  if (view.cablesOfDevice(strip.deviceId).length > 0) {
    fail('deviceIsCable', 'terminalStrip.deviceId');
  }
}

/**
 * Inhalt einer Leiste (bzw. einer gelöschten Leiste): Anzahl, Eintragsart passend zur Leistenart,
 * eindeutige Namen (Klemmen und Pins je Leiste), Brücken nach `TerminalBridge`-Invarianten.
 */
export function checkStripContents(stripId: EntityId, view: TerminalCableView): void {
  const strip = view.strip(stripId);
  const entries = view.entriesOfStrip(stripId);
  const bridges = view.bridgesOfStrip(stripId);
  if (strip === undefined) {
    if (entries.length > 0) fail('inUse', 'terminalStrip');
    if (bridges.length > 0) fail('inUse', 'terminalStrip');
    return;
  }
  if (entries.length > TerminalLimits.maxEntriesPerStrip) fail('tooMany', 'stripEntry');
  const terminalNames = new Set<string>();
  const pinNames = new Set<string>();
  for (const e of entries) {
    const allowed = strip.kind === 'connector' ? e.kind === 'pin' : e.kind !== 'pin';
    if (!allowed) fail('entryKindMismatch', 'stripEntry.kind');
    if (e.kind === 'accessory') continue;
    const names = e.kind === 'terminal' ? terminalNames : pinNames;
    if (names.has(e.name)) fail('duplicateEntryName', 'stripEntry.name');
    names.add(e.name);
  }
  const used = new Set<string>();
  for (const b of bridges) {
    checkBridgeEntries(b, view);
    for (const eid of b.entryIds) {
      const k = `${eid}\u0000${String(b.level)}`;
      if (used.has(k)) fail('bridgeOverlap', 'terminalBridge.entryIds');
      used.add(k);
    }
  }
}

/** Brücke: Leiste existiert; jede genannte Klemme ist eine Klemme dieser Leiste mit Ebene ≥ `level`. */
export function checkBridgeEntries(bridge: TerminalBridge, view: TerminalCableView): void {
  if (view.strip(bridge.stripId) === undefined) {
    fail('unknownReference', 'terminalBridge.stripId');
  }
  for (const eid of bridge.entryIds) {
    const e = view.entry(eid);
    if (e === undefined) fail('unknownReference', 'terminalBridge.entryIds');
    if (e.kind !== 'terminal' || e.stripId !== bridge.stripId) {
      fail('bridgeEntryMismatch', 'terminalBridge.entryIds');
    }
    if (e.levelCount < bridge.level) fail('levelOutOfRange', 'terminalBridge.level');
  }
}

/** Eintrag: Leiste existiert; Klemme mit Typ → Typ existiert und Ebenenzahl gleich. */
export function checkEntryReferences(entry: StripEntry, view: TerminalCableView): void {
  if (view.strip(entry.stripId) === undefined) fail('unknownReference', 'stripEntry.stripId');
  if (entry.kind === 'terminal' && entry.terminalTypeId !== null) {
    const type = view.terminalType(entry.terminalTypeId);
    if (type === undefined) fail('unknownReference', 'stripEntry.terminalTypeId');
    if (type.levelCount !== entry.levelCount) fail('levelCountMismatch', 'stripEntry.levelCount');
  }
}

/** Klemmentyp (bzw. gelöschter Typ): alle Einträge mit diesem Typ haben dessen Ebenenzahl. */
export function checkTerminalTypeUsage(typeId: EntityId, view: TerminalCableView): void {
  const type = view.terminalType(typeId);
  const entries = view.entriesOfType(typeId);
  if (type === undefined) {
    if (entries.length > 0) fail('inUse', 'terminalType');
    return;
  }
  for (const e of entries) {
    if (e.levelCount !== type.levelCount) fail('levelCountMismatch', 'stripEntry.levelCount');
  }
}

// --- Zuordnung Symbolanschluss → Klemme/Pin -----------------------------------------------------

/**
 * Zuordnungs-Invarianten (`StripAssignments`, terminals.ts) einer Instanz gegen die Sicht. Ohne Feld
 * nichts zu prüfen. `field` für die Fehlermeldung.
 */
export function checkInstanceAssignments(
  instance: SymbolInstanceObject,
  view: TerminalCableView,
  assignments: StripAssignments | undefined = instance.stripAssignments,
  field = 'pageObject.stripAssignments',
): void {
  if (assignments === undefined) return;
  if (instance.deviceId === null) fail('deviceRequired', field);
  const symbol = view.projectSymbol(instance.symbolId);
  if (symbol === undefined) fail('unknownReference', 'pageObject.symbolId');
  const slots = resolveStripSlots(symbol.definition);
  if (slots.length === 0) fail('notStripSymbol', field);
  const known = new Set<string>();
  for (const slot of slots) for (const cid of slot.connectionIds) known.add(cid);
  for (const cid of Object.keys(assignments)) {
    if (!known.has(cid)) fail('unknownConnection', `${field}.${cid}`);
  }
  let terminalEntryId: EntityId | null = null;
  const pins = new Set<EntityId>();
  for (const slot of slots) {
    const first = slot.connectionIds[0];
    const ref = first === undefined ? undefined : assignments[first];
    if (ref === undefined) fail('incompleteAssignment', field);
    for (const cid of slot.connectionIds) {
      const r = assignments[cid];
      if (r === undefined) fail('incompleteAssignment', `${field}.${cid}`);
      if (r.entryId !== ref.entryId || r.level !== ref.level) {
        fail('slotMismatch', `${field}.${cid}`);
      }
    }
    const entry = view.entry(ref.entryId);
    if (entry === undefined) fail('unknownReference', `${field}.${first ?? ''}.entryId`);
    if (slot.kind === 'terminalLevel') {
      if (entry.kind !== 'terminal') fail('entryKindMismatch', field);
      if (terminalEntryId !== null && terminalEntryId !== entry.id) {
        fail('slotMismatch', field);
      }
      terminalEntryId = entry.id;
      if (ref.level !== slot.level) fail('levelMismatch', field);
      if (ref.level > entry.levelCount) fail('levelOutOfRange', field);
    } else {
      if (entry.kind !== 'pin') fail('entryKindMismatch', field);
      if (ref.level !== 1) fail('levelMismatch', field);
      if (pins.has(entry.id)) fail('duplicatePin', field);
      pins.add(entry.id);
    }
    const strip = view.strip(entry.stripId);
    if (strip === undefined) fail('unknownReference', 'stripEntry.stripId');
    if (strip.deviceId !== instance.deviceId) fail('stripDeviceMismatch', field);
  }
}

// --- Kabel --------------------------------------------------------------------------------------

/** Kabel: Device existiert, höchstens ein Kabel je Device, Device ist keine Leiste, Typ existiert. */
export function checkCableReferences(cable: Cable, view: TerminalCableView): void {
  if (view.device(cable.deviceId) === undefined) fail('unknownReference', 'cable.deviceId');
  if (view.cablesOfDevice(cable.deviceId).length > 1) fail('duplicateCable', 'cable.deviceId');
  if (view.stripsOfDevice(cable.deviceId).length > 0) fail('deviceIsStrip', 'cable.deviceId');
  if (cable.cableTypeId !== null && view.cableType(cable.cableTypeId) === undefined) {
    fail('unknownReference', 'cable.cableTypeId');
  }
}

/** Adern eines Kabels (bzw. eines gelöschten Kabels): Anzahl, eindeutige Bezeichnungen. */
export function checkCableContents(cableId: EntityId, view: TerminalCableView): void {
  const cores = view.coresOfCable(cableId);
  if (view.cable(cableId) === undefined) {
    if (cores.length > 0) fail('inUse', 'cable');
    return;
  }
  if (cores.length > CableLimits.maxCores) fail('tooMany', 'cableCore');
  const names = new Set<string>();
  for (const c of cores) {
    if (names.has(c.designation)) fail('duplicateCoreDesignation', 'cableCore.designation');
    names.add(c.designation);
  }
}

export function checkCoreReferences(core: CableCore, view: TerminalCableView): void {
  if (view.cable(core.cableId) === undefined) fail('unknownReference', 'cableCore.cableId');
}

/** Gelöschte Ader: keine Leitung trägt sie noch. */
export function checkCoreUsage(coreId: EntityId, view: TerminalCableView): void {
  if (view.core(coreId) === undefined && view.wiresOfCore(coreId).length > 0) {
    fail('inUse', 'cableCore');
  }
}

export function checkWireCore(wire: WireObject, view: TerminalCableView): void {
  if (wire.cableCoreId !== undefined && view.core(wire.cableCoreId) === undefined) {
    fail('unknownReference', 'pageObject.cableCoreId');
  }
}

export function checkCableDefinition(o: CableDefinitionObject, view: TerminalCableView): void {
  if (view.device(o.deviceId) === undefined) fail('unknownReference', 'pageObject.deviceId');
  if (view.cablesOfDevice(o.deviceId).length !== 1) fail('cableRequired', 'pageObject.deviceId');
}

/** Gelöschter Kabeltyp: kein Kabel verweist darauf. */
export function checkCableTypeUsage(typeId: EntityId, view: TerminalCableView): void {
  if (view.cableType(typeId) === undefined && view.cablesOfType(typeId).length > 0) {
    fail('inUse', 'cableType');
  }
}

/** Gelöschtes Device: keine Leiste, kein Kabel, keine Kabeldefinitionslinie verweist darauf. */
export function checkDeviceOwners(deviceId: EntityId, view: TerminalCableView): void {
  if (view.device(deviceId) !== undefined) return;
  if (view.stripsOfDevice(deviceId).length > 0) fail('inUse', 'device');
  if (view.cablesOfDevice(deviceId).length > 0) fail('inUse', 'device');
  if (view.cableDefinitionsOfDevice(deviceId).length > 0) fail('inUse', 'device');
}

// --- Sichten ------------------------------------------------------------------------------------

function pick<T>(ids: readonly EntityId[] | undefined, get: (id: EntityId) => T | undefined): T[] {
  const out: T[] = [];
  for (const id of ids ?? []) {
    const v = get(id);
    if (v !== undefined) out.push(v);
  }
  return out;
}

/** Entitäten, aus denen eine vollständige Sicht entsteht (Laden). */
export interface TerminalCableParts {
  readonly devices: ReadonlyMap<EntityId, Device>;
  readonly pageObjects: ReadonlyMap<EntityId, PageObject>;
  readonly projectSymbols: ReadonlyMap<EntityId, ProjectSymbol>;
  readonly terminalTypes: ReadonlyMap<EntityId, TerminalType>;
  readonly terminalStrips: ReadonlyMap<EntityId, TerminalStrip>;
  readonly stripEntries: ReadonlyMap<EntityId, StripEntry>;
  readonly terminalBridges: ReadonlyMap<EntityId, TerminalBridge>;
  readonly cableTypes: ReadonlyMap<EntityId, CableType>;
  readonly cables: ReadonlyMap<EntityId, Cable>;
  readonly cableCores: ReadonlyMap<EntityId, CableCore>;
}

/**
 * Sicht auf einen vollständigen Zustand (Laden). Einzig-Indizes (`stripByDevice` …) erkennen keine
 * Doppelten; deshalb zählen `stripsOfDevice`/`cablesOfDevice` hier über alle Leisten bzw. Kabel.
 */
export function createPartsView(
  parts: TerminalCableParts,
  index: TerminalCableIndex,
): TerminalCableView {
  const stripsByDevice = new Map<EntityId, TerminalStrip[]>();
  for (const s of parts.terminalStrips.values()) {
    const list = stripsByDevice.get(s.deviceId) ?? [];
    list.push(s);
    stripsByDevice.set(s.deviceId, list);
  }
  const cablesByDevice = new Map<EntityId, Cable[]>();
  for (const c of parts.cables.values()) {
    const list = cablesByDevice.get(c.deviceId) ?? [];
    list.push(c);
    cablesByDevice.set(c.deviceId, list);
  }
  const instance = (id: EntityId): SymbolInstanceObject | undefined => {
    const o = parts.pageObjects.get(id);
    return o?.kind === 'symbol' ? o : undefined;
  };
  return {
    device: (id) => parts.devices.get(id),
    object: (id) => parts.pageObjects.get(id),
    projectSymbol: (id) => parts.projectSymbols.get(id),
    terminalType: (id) => parts.terminalTypes.get(id),
    strip: (id) => parts.terminalStrips.get(id),
    entry: (id) => parts.stripEntries.get(id),
    bridge: (id) => parts.terminalBridges.get(id),
    cableType: (id) => parts.cableTypes.get(id),
    cable: (id) => parts.cables.get(id),
    core: (id) => parts.cableCores.get(id),
    stripsOfDevice: (id) => stripsByDevice.get(id) ?? [],
    cablesOfDevice: (id) => cablesByDevice.get(id) ?? [],
    entriesOfStrip: (id) => pick(index.entriesByStrip.get(id), (e) => parts.stripEntries.get(e)),
    bridgesOfStrip: (id) =>
      pick(index.bridgesByStrip.get(id), (b) => parts.terminalBridges.get(b)),
    instancesOfEntry: (id) => pick(index.instancesByEntry.get(id), instance),
    coresOfCable: (id) => pick(index.coresByCable.get(id), (c) => parts.cableCores.get(c)),
    wiresOfCore: (id) =>
      pick(index.wiresByCore.get(id), (w) => {
        const o = parts.pageObjects.get(w);
        return o?.kind === 'wire' ? o : undefined;
      }),
    cableDefinitionsOfDevice: (id) =>
      pick(index.cableDefinitionsByDevice.get(id), (o) => {
        const v = parts.pageObjects.get(o);
        return v?.kind === 'cableDefinition' ? v : undefined;
      }),
    entriesOfType: (id) =>
      pick(index.entriesByType.get(id), (e) => {
        const v = parts.stripEntries.get(e);
        return v?.kind === 'terminal' ? v : undefined;
      }),
    cablesOfType: (id) => pick(index.cablesByType.get(id), (c) => parts.cables.get(c)),
  };
}

/** Vollständige Prüfung beim Laden (alle Leisten, Einträge, Brücken, Zuordnungen, Kabel, Adern). */
export function checkAllTerminalCable(
  parts: TerminalCableParts,
  index: TerminalCableIndex,
): void {
  if (parts.terminalTypes.size > TerminalLimits.maxTerminalTypes) {
    fail('tooMany', 'terminalTypes');
  }
  if (parts.terminalStrips.size > TerminalLimits.maxStrips) fail('tooMany', 'terminalStrips');
  if (parts.terminalBridges.size > TerminalLimits.maxBridges) fail('tooMany', 'terminalBridges');
  if (parts.cableTypes.size > CableLimits.maxCableTypes) fail('tooMany', 'cableTypes');
  if (parts.cables.size > CableLimits.maxCables) fail('tooMany', 'cables');
  if (index.terminalTypeByName.size !== parts.terminalTypes.size) {
    fail('duplicateName', 'terminalType.name');
  }
  if (index.cableTypeByName.size !== parts.cableTypes.size) {
    fail('duplicateName', 'cableType.name');
  }
  const view = createPartsView(parts, index);
  for (const s of parts.terminalStrips.values()) {
    checkStripReferences(s, view);
    checkStripContents(s.id, view);
  }
  for (const e of parts.stripEntries.values()) checkEntryReferences(e, view);
  for (const b of parts.terminalBridges.values()) checkBridgeEntries(b, view);
  for (const c of parts.cables.values()) {
    checkCableReferences(c, view);
    checkCableContents(c.id, view);
  }
  for (const c of parts.cableCores.values()) checkCoreReferences(c, view);
  for (const o of parts.pageObjects.values()) {
    if (o.kind === 'symbol') checkInstanceAssignments(o, view);
    else if (o.kind === 'wire') checkWireCore(o, view);
    else if (o.kind === 'cableDefinition') checkCableDefinition(o, view);
  }
}

// --- Prüfung am Ende eines ChangeSets -----------------------------------------------------------

type FinalOf = <K extends EntityKind>(kind: K, id: string) => EntityTypeMap[K] | undefined;

/**
 * Prüft die Klemmen-/Kabel-Invarianten der vom ChangeSet betroffenen Entitäten gegen den Endzustand.
 * `byKind`: Änderungen je Art (ID → Änderung), `finalOf`: Endzustand einer Entität. `mark` setzt den
 * Index der gerade geprüften Änderung für die Fehlermeldung.
 */
export function checkTerminalCableChanges(
  state: DocumentState,
  index: TerminalCableIndex,
  byKind: { readonly [K in EntityKind]: ReadonlyMap<string, EntityChange> },
  finalOf: FinalOf,
  changeIndex: (kind: EntityKind, id: string) => number,
  mark: (index: number, kind: string) => void,
): void {
  const changed = <K extends EntityKind>(kind: K): Iterable<EntityChange & { kind: K }> =>
    byKind[kind].values() as Iterable<EntityChange & { kind: K }>;

  // Geänderte Entitäten je Schlüssel (Nachher-Zustand), lazy je Beziehung
  const memo = new Map<string, Map<string, EntityId[]>>();
  const changedBy = (
    name: string,
    kind: EntityKind,
    keyOf: (after: unknown) => readonly string[],
  ): Map<string, EntityId[]> => {
    let m = memo.get(name);
    if (m !== undefined) return m;
    m = new Map();
    for (const c of byKind[kind].values()) {
      if (c.after === null) continue;
      for (const k of keyOf(c.after)) {
        const list = m.get(k) ?? [];
        list.push(c.id);
        m.set(k, list);
      }
    }
    memo.set(name, m);
    return m;
  };
  /** Endzustand aller Entitäten mit Schlüssel `key` (Bestand aus dem Index + geänderte). */
  function finalList<K extends EntityKind, T>(
    kind: K,
    existing: readonly EntityId[],
    name: string,
    keyOf: (after: EntityTypeMap[K]) => readonly string[],
    key: string,
    accept: (v: EntityTypeMap[K]) => T | undefined,
  ): T[] {
    const ids = new Set<EntityId>(existing);
    for (const id of changedBy(name, kind, keyOf as (a: unknown) => readonly string[]).get(key) ??
      []) {
      ids.add(id);
    }
    const out: T[] = [];
    for (const id of ids) {
      const v = finalOf(kind, id);
      if (v === undefined) continue;
      if (!keyOf(v).includes(key)) continue;
      const t = accept(v);
      if (t !== undefined) out.push(t);
    }
    return out;
  }
  const same = <T>(v: T): T => v;
  const view: TerminalCableView = {
    device: (id) => finalOf('device', id),
    object: (id) => finalOf('pageObject', id),
    projectSymbol: (id) => finalOf('projectSymbol', id),
    terminalType: (id) => finalOf('terminalType', id),
    strip: (id) => finalOf('terminalStrip', id),
    entry: (id) => finalOf('stripEntry', id),
    bridge: (id) => finalOf('terminalBridge', id),
    cableType: (id) => finalOf('cableType', id),
    cable: (id) => finalOf('cable', id),
    core: (id) => finalOf('cableCore', id),
    stripsOfDevice: (deviceId) => {
      const sid = index.stripByDevice.get(deviceId);
      return finalList(
        'terminalStrip',
        sid === undefined ? [] : [sid],
        'stripsOfDevice',
        (s) => [s.deviceId],
        deviceId,
        same,
      );
    },
    cablesOfDevice: (deviceId) => {
      const cid = index.cableByDevice.get(deviceId);
      return finalList(
        'cable',
        cid === undefined ? [] : [cid],
        'cablesOfDevice',
        (c) => [c.deviceId],
        deviceId,
        same,
      );
    },
    entriesOfStrip: (stripId) =>
      finalList(
        'stripEntry',
        index.entriesByStrip.get(stripId) ?? [],
        'entriesOfStrip',
        (e) => [e.stripId],
        stripId,
        same,
      ),
    bridgesOfStrip: (stripId) =>
      finalList(
        'terminalBridge',
        index.bridgesByStrip.get(stripId) ?? [],
        'bridgesOfStrip',
        (b) => [b.stripId],
        stripId,
        same,
      ),
    instancesOfEntry: (entryId) =>
      finalList(
        'pageObject',
        index.instancesByEntry.get(entryId) ?? [],
        'instancesOfEntry',
        (o) => assignedEntryIds(o),
        entryId,
        (o) => (o.kind === 'symbol' ? o : undefined),
      ),
    coresOfCable: (cableId) =>
      finalList(
        'cableCore',
        index.coresByCable.get(cableId) ?? [],
        'coresOfCable',
        (c) => [c.cableId],
        cableId,
        same,
      ),
    wiresOfCore: (coreId) =>
      finalList(
        'pageObject',
        index.wiresByCore.get(coreId) ?? [],
        'wiresOfCore',
        (o) => (o.kind === 'wire' && o.cableCoreId !== undefined ? [o.cableCoreId] : []),
        coreId,
        (o) => (o.kind === 'wire' ? o : undefined),
      ),
    cableDefinitionsOfDevice: (deviceId) =>
      finalList(
        'pageObject',
        index.cableDefinitionsByDevice.get(deviceId) ?? [],
        'cableDefinitionsOfDevice',
        (o) => (o.kind === 'cableDefinition' ? [o.deviceId] : []),
        deviceId,
        (o) => (o.kind === 'cableDefinition' ? o : undefined),
      ),
    entriesOfType: (typeId) =>
      finalList(
        'stripEntry',
        index.entriesByType.get(typeId) ?? [],
        'entriesOfType',
        (e) => (e.kind === 'terminal' && e.terminalTypeId !== null ? [e.terminalTypeId] : []),
        typeId,
        (e) => (e.kind === 'terminal' ? e : undefined),
      ),
    cablesOfType: (typeId) =>
      finalList(
        'cable',
        index.cablesByType.get(typeId) ?? [],
        'cablesOfType',
        (c) => (c.cableTypeId === null ? [] : [c.cableTypeId]),
        typeId,
        same,
      ),
  };

  // Zu prüfende Mengen (mit der Änderung, die sie ausgelöst hat, für die Fehlermeldung)
  const at = new Map<string, [number, string]>();
  const want = (set: string, id: EntityId, kind: EntityKind, sourceId: string): void => {
    const k = `${set}\u0000${id}`;
    if (!at.has(k)) at.set(k, [changeIndex(kind, sourceId), kind]);
  };

  for (const c of changed('terminalType')) {
    want('typeUsage', c.id, 'terminalType', c.id);
    if (c.after !== null) want('typeNames', '', 'terminalType', c.id);
  }
  for (const c of changed('cableType')) {
    want('cableTypeUsage', c.id, 'cableType', c.id);
    if (c.after !== null) want('cableTypeNames', '', 'cableType', c.id);
  }
  for (const c of changed('terminalStrip')) {
    want('stripContents', c.id, 'terminalStrip', c.id);
    if (c.after !== null) want('stripRefs', c.id, 'terminalStrip', c.id);
    const b = c.before;
    const a = c.after;
    if (b !== null && (a === null || a.deviceId !== b.deviceId || a.kind !== b.kind)) {
      // Zuordnungen hängen am Device der Leiste: alle Einträge (vorher und nachher) erneut prüfen
      for (const eid of state.getStripEntryIds(c.id)) want('entryUsage', eid, 'terminalStrip', c.id);
      for (const e of view.entriesOfStrip(c.id)) want('entryUsage', e.id, 'terminalStrip', c.id);
    }
    if (b !== null) want('deviceOwners', b.deviceId, 'terminalStrip', c.id);
  }
  for (const c of changed('stripEntry')) {
    const b = c.before;
    const a = c.after;
    if (a !== null) {
      want('entryRefs', c.id, 'stripEntry', c.id);
      want('stripContents', a.stripId, 'stripEntry', c.id);
    }
    if (b !== null) {
      want('stripContents', b.stripId, 'stripEntry', c.id);
      if (
        a === null ||
        a.kind !== b.kind ||
        a.stripId !== b.stripId ||
        (a.kind === 'terminal' && b.kind === 'terminal' && a.levelCount !== b.levelCount)
      ) {
        want('entryUsage', c.id, 'stripEntry', c.id);
      }
      if (b.kind === 'terminal' && b.terminalTypeId !== null) {
        want('typeUsage', b.terminalTypeId, 'stripEntry', c.id);
      }
    }
  }
  for (const c of changed('terminalBridge')) {
    if (c.after !== null) want('stripContents', c.after.stripId, 'terminalBridge', c.id);
    if (c.before !== null) want('stripContents', c.before.stripId, 'terminalBridge', c.id);
  }
  for (const c of changed('cable')) {
    want('cableContents', c.id, 'cable', c.id);
    if (c.after !== null) {
      want('cableRefs', c.id, 'cable', c.id);
      want('cableDefs', c.after.deviceId, 'cable', c.id);
    }
    if (c.before !== null) {
      want('cableDefs', c.before.deviceId, 'cable', c.id);
      want('deviceOwners', c.before.deviceId, 'cable', c.id);
      if (c.before.cableTypeId !== null) {
        want('cableTypeUsage', c.before.cableTypeId, 'cable', c.id);
      }
    }
  }
  for (const c of changed('cableCore')) {
    if (c.after !== null) {
      want('coreRefs', c.id, 'cableCore', c.id);
      want('cableContents', c.after.cableId, 'cableCore', c.id);
    }
    if (c.before !== null) {
      want('cableContents', c.before.cableId, 'cableCore', c.id);
      want('coreUsage', c.id, 'cableCore', c.id);
    }
  }
  for (const c of changed('device')) {
    if (c.after === null) want('deviceOwners', c.id, 'device', c.id);
  }
  for (const c of changed('pageObject')) {
    const a = c.after;
    if (a === null) continue;
    if (a.kind === 'symbol' && a.stripAssignments !== undefined) {
      want('instance', c.id, 'pageObject', c.id);
    } else if (a.kind === 'wire' && a.cableCoreId !== undefined) {
      want('wireCore', c.id, 'pageObject', c.id);
    } else if (a.kind === 'cableDefinition') {
      want('cableDef', c.id, 'pageObject', c.id);
    }
  }
  for (const c of changed('projectSymbol')) {
    // Slots können sich geändert haben: alle zugeordneten Instanzen prüfen
    for (const oid of state.getSymbolUsage(c.id)) {
      const o = state.pageObjects.get(oid);
      if (o?.kind === 'symbol' && o.stripAssignments !== undefined) {
        want('instance', oid, 'projectSymbol', c.id);
      }
    }
  }

  const count = (kind: EntityKind): number => {
    let d = 0;
    for (const c of byKind[kind].values()) d += (c.after === null ? 0 : 1) - (c.before === null ? 0 : 1);
    return d;
  };
  const limits: [EntityKind, number, number][] = [
    ['terminalType', state.terminalTypes.size, TerminalLimits.maxTerminalTypes],
    ['terminalStrip', state.terminalStrips.size, TerminalLimits.maxStrips],
    ['terminalBridge', state.terminalBridges.size, TerminalLimits.maxBridges],
    ['cableType', state.cableTypes.size, CableLimits.maxCableTypes],
    ['cable', state.cables.size, CableLimits.maxCables],
  ];
  for (const [kind, size, max] of limits) {
    if (byKind[kind].size > 0 && size + count(kind) > max) fail('tooMany', kind);
  }

  const uniqueNames = (kind: 'terminalType' | 'cableType', field: string): void => {
    const names = new Map<string, EntityId>();
    const all = kind === 'terminalType' ? state.terminalTypes : state.cableTypes;
    const consider = (id: EntityId, name: string): void => {
      const prev = names.get(name);
      if (prev !== undefined && prev !== id) fail('duplicateName', field);
      names.set(name, id);
    };
    for (const id of all.keys()) {
      const f = finalOf(kind, id);
      if (f !== undefined) consider(id, f.name);
    }
    for (const c of byKind[kind].values()) {
      if (c.before === null && c.after !== null) consider(c.id, (c.after as { name: string }).name);
    }
  };

  for (const [k, [i, kind]] of at) {
    mark(i, kind);
    const sep = k.indexOf('\u0000');
    const set = k.slice(0, sep);
    const id = k.slice(sep + 1);
    switch (set) {
      case 'typeUsage':
        checkTerminalTypeUsage(id, view);
        break;
      case 'typeNames':
        uniqueNames('terminalType', 'terminalType.name');
        break;
      case 'cableTypeUsage':
        checkCableTypeUsage(id, view);
        break;
      case 'cableTypeNames':
        uniqueNames('cableType', 'cableType.name');
        break;
      case 'stripRefs': {
        const s = view.strip(id);
        if (s !== undefined) checkStripReferences(s, view);
        break;
      }
      case 'stripContents':
        checkStripContents(id, view);
        break;
      case 'entryRefs': {
        const e = view.entry(id);
        if (e !== undefined) checkEntryReferences(e, view);
        break;
      }
      case 'entryUsage':
        for (const inst of view.instancesOfEntry(id)) checkInstanceAssignments(inst, view);
        break;
      case 'instance': {
        const o = view.object(id);
        if (o?.kind === 'symbol') checkInstanceAssignments(o, view);
        break;
      }
      case 'cableRefs': {
        const cbl = view.cable(id);
        if (cbl !== undefined) checkCableReferences(cbl, view);
        break;
      }
      case 'cableContents':
        checkCableContents(id, view);
        break;
      case 'cableDefs':
        for (const o of view.cableDefinitionsOfDevice(id)) checkCableDefinition(o, view);
        break;
      case 'cableDef': {
        const o = view.object(id);
        if (o?.kind === 'cableDefinition') checkCableDefinition(o, view);
        break;
      }
      case 'coreRefs': {
        const core = view.core(id);
        if (core !== undefined) checkCoreReferences(core, view);
        break;
      }
      case 'coreUsage':
        checkCoreUsage(id, view);
        break;
      case 'wireCore': {
        const o = view.object(id);
        if (o?.kind === 'wire') checkWireCore(o, view);
        break;
      }
      case 'deviceOwners':
        checkDeviceOwners(id, view);
        break;
    }
  }
  mark(-1, '');
}

/** Sicht auf einen gültigen Zustand (z. B. für UI-Vorprüfungen, `checkStripAssignments`). */
export function createStateView(state: DocumentState, index: TerminalCableIndex): TerminalCableView {
  return createPartsView(state, index);
}
