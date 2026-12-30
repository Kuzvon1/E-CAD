import type { SymbolInstanceObject } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type {
  NewStripEntryInput,
  PlaceStripSymbolInput,
  StripEntry,
  StripEntryPatch,
  StripEntryTarget,
  TerminalBridge,
  TerminalBridgeKind,
  TerminalCommandFactories,
  TerminalStrip,
  TerminalType,
} from '../contracts/terminals';
import { TerminalBridgeKinds, TerminalLimits } from '../contracts/terminals';
import { checkStripEntry, checkTerminalType } from '../model/terminalCableValidate';
import { ok } from '../result';
import { naturalCompareDesignation } from '../rules/deviceDesignation';
import {
  StripLetterCodes,
  proposeStripEntryName,
  resolveStripAccessories,
  resolveStripSlots,
} from '../rules/stripRules';
import { ChangeBuilder } from './builder';
import { failResult, roundDeep } from './helpers';
import {
  addStrip,
  buildOwnerDevice,
  checkShape,
  dropOrphanDevice,
  insertEntries,
  ownerFreeDevice,
  placeCreatedEntries,
  positionBefore,
  reject,
  removeEntry,
  removeStripContents,
  resolveStripTargets,
  withAssignments,
  withoutAssignments,
} from './stripSupport';
import { WireDraft, reconcileWires } from './wireSupport';

/**
 * Befehle für Klemmenleisten und Steckverbinder (Contract `TerminalCommandFactories`, terminals.ts;
 * ADR 0028). Jeder Befehl erzeugt EIN ChangeSet und hält die Invarianten (Zuordnungen, Brücken,
 * Typ/Ebenen) am Ende ein. Fehler: `INVALID_DOCUMENT_CHANGE` mit `params.reason` = `terminals.<grund>`
 * (i18n `commandErrors.terminals.<grund>`) bzw. allgemeine Gründe (`unknownDevice`, `layerLocked` …).
 */

const ID_PLACEHOLDER = '00000000-0000-4000-8000-000000000000';

function lookupStrip(b: ChangeBuilder, stripId: EntityId): EcadResult<TerminalStrip> {
  const s = b.get('terminalStrip', stripId);
  if (s === undefined) return reject('commandErrors.terminals.unknownStrip', { id: stripId });
  return ok(s);
}

function lookupEntry(b: ChangeBuilder, entryId: EntityId): EcadResult<StripEntry> {
  const e = b.get('stripEntry', entryId);
  if (e === undefined) return reject('commandErrors.terminals.unknownEntry', { id: entryId });
  return ok(e);
}

function lockedLayer(b: ChangeBuilder, layerId: EntityId): boolean {
  return b.state.layers.get(layerId)?.locked === true;
}

/** Name schon vergeben (Klemmen bzw. Pins der Leiste, außer `exceptId`)? */
function nameTaken(
  b: ChangeBuilder,
  stripId: EntityId,
  kind: 'terminal' | 'pin',
  name: string,
  exceptId?: EntityId,
): boolean {
  return b
    .entriesOfStrip(stripId)
    .some((e) => e.kind === kind && e.name === name && e.id !== exceptId);
}

/** Prüft einen fertigen Eintrag gegen die Feldregeln (Muster, Längen, Ebenen). */
function checkEntryShape(entry: StripEntry): EcadResult<void> {
  return checkShape('commandErrors.terminals.invalidEntry', () => {
    checkStripEntry({ ...entry, id: ID_PLACEHOLDER, stripId: ID_PLACEHOLDER });
  });
}

/** Neuer Eintrag aus der Eingabe (ohne `sortIndex`), mit Namensvorschlag. */
function buildEntry(
  b: ChangeBuilder,
  strip: TerminalStrip,
  input: NewStripEntryInput,
  reserved: Set<string>,
  id: EntityId,
): EcadResult<StripEntry> {
  const allowed =
    strip.kind === 'connector'
      ? input.kind === 'pin'
      : input.kind === 'terminal' || input.kind === 'accessory';
  if (!allowed) return reject('commandErrors.terminals.entryKindMismatch', { kind: input.kind });
  let entry: StripEntry;
  if (input.kind === 'accessory') {
    entry = {
      id,
      stripId: strip.id,
      sortIndex: 0,
      kind: 'accessory',
      accessory: input.accessory,
      label: input.label ?? '',
    };
  } else {
    const entries = b.entriesOfStrip(strip.id);
    const numbering = b.state.settings.terminals.entryNumbering;
    const name = input.name ?? proposeStripEntryName(entries, input.kind, numbering, reserved);
    if (reserved.has(name) || nameTaken(b, strip.id, input.kind, name)) {
      return reject('commandErrors.terminals.duplicateEntryName', { name });
    }
    reserved.add(name);
    if (input.kind === 'pin') {
      entry = {
        id,
        stripId: strip.id,
        sortIndex: 0,
        kind: 'pin',
        name,
        description: input.description ?? '',
      };
    } else {
      const typeId = input.terminalTypeId ?? null;
      let levelCount = input.levelCount ?? 1;
      if (typeId !== null) {
        const type = b.get('terminalType', typeId);
        if (type === undefined) {
          return reject('commandErrors.terminals.unknownTerminalType', { id: typeId });
        }
        if (input.levelCount !== undefined && input.levelCount !== type.levelCount) {
          return reject('commandErrors.terminals.levelCountMismatch', { id: typeId });
        }
        levelCount = type.levelCount;
      }
      entry = {
        id,
        stripId: strip.id,
        sortIndex: 0,
        kind: 'terminal',
        name,
        terminalTypeId: typeId,
        levelCount,
        description: input.description ?? '',
      };
    }
  }
  const shape = checkEntryShape(entry);
  if (!shape.ok) return shape;
  return ok(entry);
}

function checkEntryCount(b: ChangeBuilder, stripId: EntityId, adding: number): EcadResult<void> {
  if (b.entriesOfStrip(stripId).length + adding > TerminalLimits.maxEntriesPerStrip) {
    return reject('commandErrors.terminals.tooManyEntries', { id: stripId });
  }
  return ok(undefined);
}

// ---------------------------------------------------------------------------
// Leisten
// ---------------------------------------------------------------------------

export const createStrip: TerminalCommandFactories['createStrip'] = (input) => ({
  labelKey: 'commands.createStrip',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    if (state.terminalStrips.size >= TerminalLimits.maxStrips) {
      return reject('commandErrors.terminals.tooManyStrips');
    }
    let deviceId: EntityId;
    if ('existingDeviceId' in input.device) {
      const d = ownerFreeDevice(b, input.device.existingDeviceId, 'terminals');
      if (!d.ok) return d;
      deviceId = d.value.id;
    } else {
      const d = buildOwnerDevice(b, input.device, StripLetterCodes[input.kind], generateId());
      if (!d.ok) return d;
      b.putDevice(d.value);
      deviceId = d.value.id;
    }
    addStrip(b, deviceId, input.kind, generateId);
    return ok(b.build());
  },
});

export const deleteStrip: TerminalCommandFactories['deleteStrip'] = (stripId, options) => ({
  labelKey: 'commands.deleteStrip',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const strip = lookupStrip(b, stripId);
    if (!strip.ok) return strip;
    removeStripContents(b, strip.value);
    if (!options.keepDevice) {
      const deviceId = strip.value.deviceId;
      for (const inst of b.instancesOfDevice(deviceId)) {
        if (lockedLayer(b, inst.layerId)) return failResult('layerLocked', { id: inst.id });
        b.removeObject(inst.id);
      }
      b.removeDevice(deviceId);
      reconcileWires(new WireDraft(b));
    }
    return ok(b.build());
  },
});

// ---------------------------------------------------------------------------
// Einträge
// ---------------------------------------------------------------------------

export const addEntries: TerminalCommandFactories['addEntries'] = (
  stripId,
  entries,
  beforeEntryId,
) => ({
  labelKey: 'commands.addStripEntries',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const strip = lookupStrip(b, stripId);
    if (!strip.ok) return strip;
    const order = b.entriesOfStrip(stripId);
    const pos = positionBefore(order, beforeEntryId);
    if (pos < 0) return reject('commandErrors.terminals.unknownEntry', { id: beforeEntryId ?? '' });
    const count = checkEntryCount(b, stripId, entries.length);
    if (!count.ok) return count;
    const reserved = new Set<string>();
    const built: StripEntry[] = [];
    for (const input of entries) {
      const e = buildEntry(b, strip.value, input, reserved, generateId());
      if (!e.ok) return e;
      built.push(e.value);
    }
    insertEntries(b, stripId, pos, built);
    return ok(b.build());
  },
});

export const updateEntry: TerminalCommandFactories['updateEntry'] = (entryId, patch) => ({
  labelKey: 'commands.updateStripEntry',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const r = applyEntryPatch(b, entryId, patch);
    if (!r.ok) return r;
    return ok(b.build());
  },
});

/** Kern von `updateEntry` im Entwurf (auch für das Eigenschaftenfenster). */
export function applyEntryPatch(
  b: ChangeBuilder,
  entryId: EntityId,
  patch: StripEntryPatch,
): EcadResult<void> {
  const found = lookupEntry(b, entryId);
  if (!found.ok) return found;
  const e = found.value;
  if (e.kind !== patch.kind)
    return reject('commandErrors.terminals.entryKindMismatch', { id: entryId });
  let next: StripEntry;
  if (e.kind === 'accessory') {
    const p = patch as Extract<StripEntryPatch, { kind: 'accessory' }>;
    next = { ...e, label: p.label ?? e.label };
  } else if (e.kind === 'pin') {
    const p = patch as Extract<StripEntryPatch, { kind: 'pin' }>;
    next = { ...e, name: p.name ?? e.name, description: p.description ?? e.description };
  } else {
    const p = patch as Extract<StripEntryPatch, { kind: 'terminal' }>;
    const typeId = p.terminalTypeId === undefined ? e.terminalTypeId : p.terminalTypeId;
    let levelCount = p.levelCount ?? e.levelCount;
    if (typeId !== null) {
      const type = b.get('terminalType', typeId);
      if (type === undefined) {
        return reject('commandErrors.terminals.unknownTerminalType', { id: typeId });
      }
      if (p.levelCount !== undefined && p.levelCount !== type.levelCount) {
        return reject('commandErrors.terminals.levelCountMismatch', { id: typeId });
      }
      levelCount = type.levelCount;
    }
    next = {
      ...e,
      name: p.name ?? e.name,
      description: p.description ?? e.description,
      terminalTypeId: typeId,
      levelCount,
    };
    if (levelCount < e.levelCount) {
      // Wegfallende Ebenen dürfen weder dargestellt noch verbrückt sein
      for (const inst of b.instancesOfEntry(e.id)) {
        const refs = Object.values(inst.stripAssignments ?? {});
        if (refs.some((r) => r.entryId === e.id && r.level > levelCount)) {
          return reject('commandErrors.terminals.levelInUse', { id: e.id });
        }
      }
      for (const br of b.bridgesOfStrip(e.stripId)) {
        if (br.level > levelCount && br.entryIds.includes(e.id)) {
          return reject('commandErrors.terminals.levelInUse', { id: e.id });
        }
      }
    }
  }
  if (next.kind !== 'accessory' && nameTaken(b, e.stripId, next.kind, next.name, e.id)) {
    return reject('commandErrors.terminals.duplicateEntryName', { name: next.name });
  }
  const shape = checkEntryShape(next);
  if (!shape.ok) return shape;
  b.put('stripEntry', next);
  return ok(undefined);
}

export const moveEntries: TerminalCommandFactories['moveEntries'] = (
  stripId,
  entryIds,
  beforeEntryId,
) => ({
  labelKey: 'commands.moveStripEntries',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const strip = lookupStrip(b, stripId);
    if (!strip.ok) return strip;
    const moving = new Set(entryIds);
    const all = b.entriesOfStrip(stripId);
    for (const id of moving) {
      if (!all.some((e) => e.id === id))
        return reject('commandErrors.terminals.unknownEntry', { id });
    }
    if (beforeEntryId !== null && moving.has(beforeEntryId)) {
      return reject('commandErrors.terminals.invalidMoveTarget', { id: beforeEntryId });
    }
    const rest = all.filter((e) => !moving.has(e.id));
    const pos = positionBefore(rest, beforeEntryId);
    if (pos < 0) return reject('commandErrors.terminals.unknownEntry', { id: beforeEntryId ?? '' });
    // Bewegte Einträge behalten ihre bisherige Reihenfolge untereinander
    const moved = all.filter((e) => moving.has(e.id));
    insertEntries(b, stripId, pos, moved);
    return ok(b.build());
  },
});

export const deleteEntries: TerminalCommandFactories['deleteEntries'] = (entryIds) => ({
  labelKey: 'commands.deleteStripEntries',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    for (const id of new Set(entryIds)) {
      const e = lookupEntry(b, id);
      if (!e.ok) return e;
      for (const inst of b.instancesOfEntry(id)) {
        if (lockedLayer(b, inst.layerId)) return failResult('layerLocked', { id: inst.id });
      }
      removeEntry(b, e.value);
    }
    return ok(b.build());
  },
});

export const renumberEntries: TerminalCommandFactories['renumberEntries'] = (stripId, options) => ({
  labelKey: 'commands.renumberStripEntries',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const strip = lookupStrip(b, stripId);
    if (!strip.ok) return strip;
    if (!Number.isSafeInteger(options.start) || options.start < 0) {
      return reject('commandErrors.terminals.invalidStart');
    }
    const kind = strip.value.kind === 'connector' ? 'pin' : 'terminal';
    const all = b.entriesOfStrip(stripId).filter((e) => e.kind === kind);
    const selected =
      options.entryIds === undefined ? all : all.filter((e) => options.entryIds?.includes(e.id));
    if (options.entryIds !== undefined) {
      for (const id of options.entryIds) {
        if (!all.some((e) => e.id === id))
          return reject('commandErrors.terminals.unknownEntry', { id });
      }
    }
    const renamed = new Set(selected.map((e) => e.id));
    const kept = new Set<string>();
    for (const e of all) if (!renamed.has(e.id) && e.kind !== 'accessory') kept.add(e.name);
    selected.forEach((e, i) => {
      if (e.kind === 'accessory') return;
      const name = String(options.start + i);
      b.put('stripEntry', { ...e, name });
    });
    for (const e of selected) {
      const cur = b.get('stripEntry', e.id);
      if (cur !== undefined && cur.kind !== 'accessory') {
        if (kept.has(cur.name))
          return reject('commandErrors.terminals.duplicateEntryName', { name: cur.name });
        const shape = checkEntryShape(cur);
        if (!shape.ok) return shape;
      }
    }
    return ok(b.build());
  },
});

export const sortEntriesByName: TerminalCommandFactories['sortEntriesByName'] = (stripId) => ({
  labelKey: 'commands.sortStripEntries',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const strip = lookupStrip(b, stripId);
    if (!strip.ok) return strip;
    const order = b.entriesOfStrip(stripId);
    // Blöcke: führendes Zubehör, je Klemme/Pin mit folgendem Zubehör, abschließendes Zubehör
    const lastConnectable = order.reduce((last, e, i) => (e.kind === 'accessory' ? last : i), -1);
    const head: StripEntry[] = [];
    const tail: StripEntry[] = [];
    const blocks: { name: string; id: EntityId; items: StripEntry[] }[] = [];
    order.forEach((e, i) => {
      if (e.kind !== 'accessory') {
        blocks.push({ name: e.name, id: e.id, items: [e] });
      } else if (blocks.length === 0) {
        head.push(e);
      } else if (i > lastConnectable) {
        tail.push(e);
      } else {
        blocks[blocks.length - 1]?.items.push(e);
      }
    });
    blocks.sort(
      (p, q) =>
        naturalCompareDesignation(p.name, q.name) || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0),
    );
    const sorted = [...head, ...blocks.flatMap((x) => x.items), ...tail];
    const same = sorted.every((e, i) => order[i]?.id === e.id);
    if (same) return ok({ changes: [] });
    sorted.forEach((e, i) => {
      const sortIndex = (i + 1) * TerminalLimits.sortIndexStep;
      if (e.sortIndex !== sortIndex) b.put('stripEntry', { ...e, sortIndex });
    });
    return ok(b.build());
  },
});

// ---------------------------------------------------------------------------
// Brücken
// ---------------------------------------------------------------------------

function checkBridge(
  b: ChangeBuilder,
  strip: TerminalStrip,
  level: number,
  kind: TerminalBridgeKind,
  entryIds: readonly EntityId[],
  exceptBridgeId: EntityId | null,
): EcadResult<EntityId[]> {
  if (strip.kind !== 'terminalStrip') {
    return reject('commandErrors.terminals.stripKindMismatch', { id: strip.id });
  }
  if (!(TerminalBridgeKinds as readonly string[]).includes(kind)) {
    return reject('commandErrors.terminals.invalidBridge');
  }
  if (!Number.isSafeInteger(level) || level < 1 || level > TerminalLimits.maxLevels) {
    return reject('commandErrors.terminals.invalidBridge');
  }
  const ids = [...new Set(entryIds)].sort();
  if (ids.length < 2) return reject('commandErrors.terminals.bridgeTooFewEntries');
  for (const id of ids) {
    const e = b.get('stripEntry', id);
    if (e?.stripId !== strip.id) return reject('commandErrors.terminals.unknownEntry', { id });
    if (e.kind !== 'terminal') return reject('commandErrors.terminals.entryKindMismatch', { id });
    if (e.levelCount < level)
      return reject('commandErrors.terminals.tooFewLevels', { id, levels: level });
  }
  for (const br of b.bridgesOfStrip(strip.id)) {
    if (br.id === exceptBridgeId || br.level !== level) continue;
    const clash = br.entryIds.find((id) => ids.includes(id));
    if (clash !== undefined) return reject('commandErrors.terminals.alreadyBridged', { id: clash });
  }
  return ok(ids);
}

export const createBridge: TerminalCommandFactories['createBridge'] = (input) => ({
  labelKey: 'commands.createBridge',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const strip = lookupStrip(b, input.stripId);
    if (!strip.ok) return strip;
    const ids = checkBridge(b, strip.value, input.level, input.kind, input.entryIds, null);
    if (!ids.ok) return ids;
    const bridge: TerminalBridge = {
      id: generateId(),
      stripId: input.stripId,
      level: input.level,
      kind: input.kind,
      entryIds: ids.value,
    };
    b.put('terminalBridge', bridge);
    return ok(b.build());
  },
});

export const updateBridge: TerminalCommandFactories['updateBridge'] = (bridgeId, patch) => ({
  labelKey: 'commands.updateBridge',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const br = b.get('terminalBridge', bridgeId);
    if (br === undefined) return reject('commandErrors.terminals.unknownBridge', { id: bridgeId });
    const strip = lookupStrip(b, br.stripId);
    if (!strip.ok) return strip;
    const kind = patch.kind ?? br.kind;
    const ids = checkBridge(b, strip.value, br.level, kind, patch.entryIds ?? br.entryIds, br.id);
    if (!ids.ok) return ids;
    b.put('terminalBridge', { ...br, kind, entryIds: ids.value });
    return ok(b.build());
  },
});

export const deleteBridge: TerminalCommandFactories['deleteBridge'] = (bridgeId) => ({
  labelKey: 'commands.deleteBridge',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    if (b.get('terminalBridge', bridgeId) === undefined) {
      return reject('commandErrors.terminals.unknownBridge', { id: bridgeId });
    }
    b.remove('terminalBridge', bridgeId);
    return ok(b.build());
  },
});

export const insertMissingAccessories: TerminalCommandFactories['insertMissingAccessories'] = (
  stripId,
) => ({
  labelKey: 'commands.insertMissingAccessories',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const strip = lookupStrip(b, stripId);
    if (!strip.ok) return strip;
    if (strip.value.kind !== 'terminalStrip') {
      return reject('commandErrors.terminals.stripKindMismatch', { id: stripId });
    }
    const types = new Map(b.all('terminalType').map((t) => [t.id, t] as const));
    const proposals = resolveStripAccessories(b.entriesOfStrip(stripId), types);
    const count = checkEntryCount(b, stripId, proposals.length);
    if (!count.ok) return count;
    for (const p of proposals) {
      const order = b.entriesOfStrip(stripId);
      const pos = positionBefore(order, p.beforeEntryId);
      insertEntries(b, stripId, pos < 0 ? order.length : pos, [
        {
          id: generateId(),
          stripId,
          sortIndex: 0,
          kind: 'accessory',
          accessory: p.accessory,
          label: '',
        },
      ]);
    }
    return ok(b.build());
  },
});

// ---------------------------------------------------------------------------
// Darstellungen
// ---------------------------------------------------------------------------

export const placeStripSymbol: TerminalCommandFactories['placeStripSymbol'] = (
  input: PlaceStripSymbolInput,
) => ({
  labelKey: 'commands.placeStripSymbol',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const page = state.pages.get(input.pageId);
    if (page === undefined) return failResult('unknownPage', { id: input.pageId });
    const layerId = input.layerId ?? BuiltinIds.layers.symbols;
    const layer = state.layers.get(layerId);
    if (layer === undefined) return failResult('unknownLayer', { id: layerId });
    if (layer.locked) return failResult('layerLocked', { id: layerId });
    const symbol = state.projectSymbols.get(input.projectSymbolId);
    if (symbol === undefined) return failResult('unknownSymbol', { id: input.projectSymbolId });
    if (resolveStripSlots(symbol.definition).length === 0) {
      return reject('commandErrors.terminals.notStripSymbol', { id: symbol.id });
    }
    let strip: TerminalStrip;
    if (input.strip.type === 'existing') {
      const s = lookupStrip(b, input.strip.stripId);
      if (!s.ok) return s;
      strip = s.value;
    } else {
      if (state.terminalStrips.size >= TerminalLimits.maxStrips) {
        return reject('commandErrors.terminals.tooManyStrips');
      }
      const d = buildOwnerDevice(
        b,
        input.strip.device,
        StripLetterCodes[input.strip.kind],
        generateId(),
      );
      if (!d.ok) return d;
      b.putDevice(d.value);
      strip = addStrip(b, d.value.id, input.strip.kind, generateId);
    }
    const targets = resolveStripTargets(b, symbol.definition, strip, input.entries, {
      terminalTypeId: input.terminalTypeId,
      generateId,
    });
    if (!targets.ok) return targets;
    const count = checkEntryCount(b, strip.id, targets.value.created.length);
    if (!count.ok) return count;
    placeCreatedEntries(b, strip.id, targets.value.created);
    const instance: SymbolInstanceObject = roundDeep({
      id: generateId(),
      pageId: input.pageId,
      layerId,
      z: b.topZ(input.pageId, layerId) + 1,
      kind: 'symbol' as const,
      symbolId: symbol.id,
      deviceId: strip.deviceId,
      role: 'secondary' as const,
      position: input.position,
      rotation: input.rotation,
      mirrored: input.mirrored,
      connectionNames: {},
      textPlacements: {},
    });
    b.putObject(withAssignments(instance, targets.value.assignments));
    return ok(b.build());
  },
});

export const assignStripSymbol: TerminalCommandFactories['assignStripSymbol'] = (
  objectId,
  target,
) => ({
  labelKey: target === null ? 'commands.unassignStripSymbol' : 'commands.assignStripSymbol',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const inst = b.instance(objectId);
    if (inst === undefined) return failResult('unknownObject', { id: objectId });
    if (lockedLayer(b, inst.layerId)) return failResult('layerLocked', { id: objectId });
    if (target === null) {
      b.putObject(withoutAssignments(inst));
      return ok(b.build());
    }
    const symbol = b.symbol(inst.symbolId);
    if (symbol === undefined) return failResult('unknownSymbol', { id: inst.symbolId });
    const strip = lookupStrip(b, target.stripId);
    if (!strip.ok) return strip;
    const targets = resolveStripTargets(b, symbol.definition, strip.value, target.entries, {
      generateId,
    });
    if (!targets.ok) return targets;
    const count = checkEntryCount(b, strip.value.id, targets.value.created.length);
    if (!count.ok) return count;
    placeCreatedEntries(b, strip.value.id, targets.value.created);
    const oldDevice = inst.deviceId;
    b.putObject(
      withAssignments(
        {
          ...inst,
          deviceId: strip.value.deviceId,
          role: inst.deviceId === strip.value.deviceId ? inst.role : 'secondary',
        },
        targets.value.assignments,
      ),
    );
    if (oldDevice !== strip.value.deviceId) dropOrphanDevice(b, oldDevice);
    return ok(b.build());
  },
});

const TrailingDigits = /([0-9]+)$/;

export const adoptLooseTerminals: TerminalCommandFactories['adoptLooseTerminals'] = (
  objectIds,
  stripId,
) => ({
  labelKey: 'commands.adoptLooseTerminals',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const strip = lookupStrip(b, stripId);
    if (!strip.ok) return strip;
    const instances: SymbolInstanceObject[] = [];
    for (const id of new Set(objectIds)) {
      const inst = b.instance(id);
      if (inst === undefined) return failResult('unknownObject', { id });
      if (lockedLayer(b, inst.layerId)) return failResult('layerLocked', { id });
      if (inst.stripAssignments !== undefined) {
        return reject('commandErrors.terminals.alreadyAssigned', { id });
      }
      instances.push(inst);
    }
    // Je bisherigem Betriebsmittel eine Klemme (mehrere Darstellungen desselben Geräts = eine Klemme)
    const entryOfDevice = new Map<EntityId, EntityId>();
    const reserved = new Set<string>();
    const oldDevices = new Set<EntityId>();
    for (const inst of instances) {
      const symbol = b.symbol(inst.symbolId);
      if (symbol === undefined) return failResult('unknownSymbol', { id: inst.symbolId });
      const slots = resolveStripSlots(symbol.definition);
      if (slots.length === 0)
        return reject('commandErrors.terminals.notStripSymbol', { id: inst.id });
      const old = inst.deviceId === null ? undefined : b.device(inst.deviceId);
      const hint = old === undefined ? undefined : TrailingDigits.exec(old.productCode)?.[1];
      const name = hint === undefined ? undefined : String(Number(hint));
      let targets: readonly StripEntryTarget[] | undefined;
      const known = old === undefined ? undefined : entryOfDevice.get(old.id);
      if (known !== undefined && slots[0]?.kind === 'terminalLevel') {
        targets = [{ type: 'existing', entryId: known }];
      }
      const resolved = resolveStripTargets(b, symbol.definition, strip.value, targets, {
        generateId,
        reservedNames: reserved,
        name,
      });
      if (!resolved.ok) return resolved;
      const count = checkEntryCount(b, strip.value.id, resolved.value.created.length);
      if (!count.ok) return count;
      placeCreatedEntries(b, strip.value.id, resolved.value.created);
      if (old !== undefined && slots[0]?.kind === 'terminalLevel') {
        const first = resolved.value.entryIds[0];
        if (first !== undefined) entryOfDevice.set(old.id, first);
      }
      if (inst.deviceId !== null && inst.deviceId !== strip.value.deviceId) {
        oldDevices.add(inst.deviceId);
      }
      b.putObject(
        withAssignments(
          { ...inst, deviceId: strip.value.deviceId, role: 'secondary' },
          resolved.value.assignments,
        ),
      );
    }
    for (const id of oldDevices) dropOrphanDevice(b, id);
    return ok(b.build());
  },
});

// ---------------------------------------------------------------------------
// Klemmentypen
// ---------------------------------------------------------------------------

function checkTypeShape(type: TerminalType): EcadResult<void> {
  return checkShape('commandErrors.terminals.invalidTerminalType', () => {
    checkTerminalType({ ...type, id: ID_PLACEHOLDER });
  });
}

function typeNameTaken(b: ChangeBuilder, name: string, exceptId?: EntityId): boolean {
  return b.all('terminalType', (t) => t.name === name && t.id !== exceptId).length > 0;
}

/** `undefined` steht nie als Schlüssel in der Datei (ADR 0090). */
function withoutEmptyLevels(type: TerminalType): TerminalType {
  if (type.levelFunctions !== undefined || !('levelFunctions' in type)) return type;
  const { levelFunctions: _none, ...rest } = type;
  return rest;
}

/**
 * Neue Ebenenzahl ohne eigene Angabe zu den Ebenen: Vorhandene Ebenen behalten ihre Funktion, neue bekommen die des
 * Typs. Eine ungültige Zahl bleibt der Prüfung überlassen.
 */
function fitLevelFunctions(
  type: TerminalType,
  patch: Partial<Omit<TerminalType, 'id'>>,
): TerminalType {
  const { levelFunctions, levelCount } = type;
  if (levelFunctions === undefined || 'levelFunctions' in patch) return type;
  if (levelFunctions.length === levelCount) return type;
  if (!Number.isInteger(levelCount) || levelCount < 1 || levelCount > TerminalLimits.maxLevels) {
    return type;
  }
  return {
    ...type,
    levelFunctions: Array.from(
      { length: levelCount },
      (_, i) => levelFunctions[i] ?? type.functionKind,
    ),
  };
}

export const createTerminalType: TerminalCommandFactories['createTerminalType'] = (input) => ({
  labelKey: 'commands.createTerminalType',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    if (state.terminalTypes.size >= TerminalLimits.maxTerminalTypes) {
      return reject('commandErrors.terminals.tooManyTerminalTypes');
    }
    const type = withoutEmptyLevels({ ...input, id: generateId() });
    const shape = checkTypeShape(type);
    if (!shape.ok) return shape;
    if (typeNameTaken(b, type.name)) {
      return reject('commandErrors.terminals.duplicateTypeName', { name: type.name });
    }
    b.put('terminalType', type);
    return ok(b.build());
  },
});

export const updateTerminalType: TerminalCommandFactories['updateTerminalType'] = (id, patch) => ({
  labelKey: 'commands.updateTerminalType',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    const t = b.get('terminalType', id);
    if (t === undefined) return reject('commandErrors.terminals.unknownTerminalType', { id });
    const next = withoutEmptyLevels(fitLevelFunctions({ ...t, ...patch, id }, patch));
    const shape = checkTypeShape(next);
    if (!shape.ok) return shape;
    if (typeNameTaken(b, next.name, id)) {
      return reject('commandErrors.terminals.duplicateTypeName', { name: next.name });
    }
    if (next.levelCount !== t.levelCount) {
      const used = b.all('stripEntry', (e) => e.kind === 'terminal' && e.terminalTypeId === id);
      if (used.length > 0) return reject('commandErrors.terminals.typeInUse', { id });
    }
    b.put('terminalType', next);
    return ok(b.build());
  },
});

export const deleteTerminalType: TerminalCommandFactories['deleteTerminalType'] = (id) => ({
  labelKey: 'commands.deleteTerminalType',
  prepare({ state }) {
    const b = new ChangeBuilder(state);
    if (b.get('terminalType', id) === undefined) {
      return reject('commandErrors.terminals.unknownTerminalType', { id });
    }
    const used = b.all('stripEntry', (e) => e.kind === 'terminal' && e.terminalTypeId === id);
    if (used.length > 0) return reject('commandErrors.terminals.typeInUse', { id });
    b.remove('terminalType', id);
    return ok(b.build());
  },
});

/** Alle Leistenbefehle gemäß Contract `TerminalCommandFactories` (terminals.ts). */
export const terminalCommandFactories: TerminalCommandFactories = {
  createStrip,
  deleteStrip,
  addEntries,
  updateEntry,
  moveEntries,
  deleteEntries,
  renumberEntries,
  sortEntriesByName,
  createBridge,
  updateBridge,
  deleteBridge,
  insertMissingAccessories,
  placeStripSymbol,
  assignStripSymbol,
  adoptLooseTerminals,
  createTerminalType,
  updateTerminalType,
  deleteTerminalType,
};
