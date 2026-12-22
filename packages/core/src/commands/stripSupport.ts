import type { Cable, CableCore } from '../contracts/cables';
import type { ChangeSet, EntityKind } from '../contracts/changes';
import type { Device, SymbolInstanceObject } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { SymbolDefinition } from '../contracts/symbol';
import type {
  DeviceLetterCodes,
  NewOwnerDeviceInput,
  StripAssignments,
  StripEntry,
  StripEntryTarget,
  StripKind,
  TerminalEntry,
  TerminalStrip,
} from '../contracts/terminals';
import { TerminalLimits } from '../contracts/terminals';
import type { WireObject } from '../contracts/wiring';
import { ValidationFailure } from '../model/primitives';
import { checkInstanceAssignments, type TerminalCableView } from '../model/terminalCableReferences';
import { ok } from '../result';
import { proposeProductCode } from '../rules/deviceDesignation';
import { proposeStripEntryName, resolveStripSlots } from '../rules/stripRules';
import type { ChangeBuilder } from './builder';
import { copyOwnerAssignments } from './articleSupport';
import { checkStructureRefs, findDesignationConflict } from './deviceSupport';
import { failResult } from './helpers';

/**
 * Gemeinsame Bausteine der Leisten- und Kabelbefehle (M5 T5, ADR 0028/0029).
 */

/** Fehlerschlüssel der Leisten-/Kabelbefehle (i18n `commandErrors.terminals.*` bzw. `commandErrors.cables.*`). */
export type CommandErrorKey =
  `commandErrors.${'terminals' | 'cables' | 'plc' | 'cabinet'}.${string}`;

/**
 * Fehler `INVALID_DOCUMENT_CHANGE` mit `params.reason` = Schlüssel ohne `commandErrors.` (z. B.
 * `terminals.typeInUse`); die Oberfläche übersetzt `commandErrors.<reason>`.
 */
export function reject<T>(
  key: CommandErrorKey,
  params?: Readonly<Record<string, string | number | boolean>>,
): EcadResult<T> {
  return failResult(key.slice('commandErrors.'.length), params);
}

/**
 * Führt eine Feldprüfung des Validators aus und meldet einen Verstoß als Befehlsfehler `key` mit
 * `params.at` (Feldpfad) und `params.detail` (Grund des Validators).
 */
export function checkShape(key: CommandErrorKey, check: () => void): EcadResult<void> {
  try {
    check();
    return ok(undefined);
  } catch (e) {
    if (e instanceof ValidationFailure) return reject(key, { at: e.field, detail: e.reason });
    throw e;
  }
}

const Step = TerminalLimits.sortIndexStep;

/** Element mit Reihenfolge (Leisteneintrag, Ader). */
export interface Ordered {
  readonly id: EntityId;
  readonly sortIndex: number;
}

/**
 * Plant `sortIndex`-Werte für `count` Elemente, die an Position `pos` in die (ohne sie) geordnete Folge
 * `order` eingefügt werden. Am Ende in Schritten von `TerminalLimits.sortIndexStep`, dazwischen gleichmäßig
 * in der Lücke; reicht die Lücke nicht (oder würde `max` überschritten), wird die ganze Folge in Schritten
 * neu verteilt (`reassigned` nennt die geänderten vorhandenen Elemente).
 */
export function allocateSortIndices(
  order: readonly Ordered[],
  pos: number,
  count: number,
  max: number = TerminalLimits.maxSortIndex,
): { readonly inserted: readonly number[]; readonly reassigned: ReadonlyMap<EntityId, number> } {
  const prev = order[pos - 1]?.sortIndex;
  const next = order[pos]?.sortIndex;
  const inserted: number[] = [];
  if (next === undefined) {
    const start = prev ?? 0;
    for (let i = 0; i < count; i++) inserted.push(start + Step * (i + 1));
    if ((inserted[inserted.length - 1] ?? 0) <= max) return { inserted, reassigned: new Map() };
  } else {
    const lo = prev ?? -1;
    const spacing = Math.min(Step, Math.floor((next - lo) / (count + 1)));
    if (spacing >= 1) {
      for (let i = 0; i < count; i++) inserted.push(lo + spacing * (i + 1));
      return { inserted, reassigned: new Map() };
    }
  }
  // Neu verteilen
  const values: number[] = [];
  const reassigned = new Map<EntityId, number>();
  let n = 0;
  const nextValue = (): number => {
    n += 1;
    return n * Step;
  };
  order.forEach((o, i) => {
    if (i === pos) for (let k = 0; k < count; k++) values.push(nextValue());
    const v = nextValue();
    if (v !== o.sortIndex) reassigned.set(o.id, v);
  });
  if (pos >= order.length) for (let k = 0; k < count; k++) values.push(nextValue());
  return { inserted: values, reassigned };
}

/**
 * Einfügestelle eines neuen Eintrags der Art `kind`: hinter dem letzten Eintrag gleicher Art, sonst vor
 * einem abschließenden Endwinkel, sonst am Ende.
 */
export function appendPosition(order: readonly StripEntry[], kind: 'terminal' | 'pin'): number {
  for (let i = order.length - 1; i >= 0; i--) if (order[i]?.kind === kind) return i + 1;
  const last = order[order.length - 1];
  if (last?.kind === 'accessory' && last.accessory === 'endBracket') return order.length - 1;
  return order.length;
}

/** Schreibt neue Einträge an Position `pos` in die Leiste (verteilt bei Bedarf neu). */
export function insertEntries(
  b: ChangeBuilder,
  stripId: EntityId,
  pos: number,
  entries: readonly StripEntry[],
): void {
  const order = b.entriesOfStrip(stripId).filter((e) => !entries.some((x) => x.id === e.id));
  const { inserted, reassigned } = allocateSortIndices(order, pos, entries.length);
  for (const [id, sortIndex] of reassigned) {
    const e = b.get('stripEntry', id);
    if (e !== undefined) b.put('stripEntry', { ...e, sortIndex });
  }
  entries.forEach((e, i) => {
    b.put('stripEntry', { ...e, stripId, sortIndex: inserted[i] ?? 0 });
  });
}

/** Schreibt neue Adern an Position `pos` in das Kabel (verteilt bei Bedarf neu). */
export function insertCores(
  b: ChangeBuilder,
  cableId: EntityId,
  pos: number,
  cores: readonly CableCore[],
): void {
  const order = b.coresOfCable(cableId).filter((c) => !cores.some((x) => x.id === c.id));
  const { inserted, reassigned } = allocateSortIndices(order, pos, cores.length);
  for (const [id, sortIndex] of reassigned) {
    const c = b.get('cableCore', id);
    if (c !== undefined) b.put('cableCore', { ...c, sortIndex });
  }
  cores.forEach((c, i) => {
    b.put('cableCore', { ...c, cableId, sortIndex: inserted[i] ?? 0 });
  });
}

/** Position vor `beforeId` (`null` = Ende) in `order`; `-1`, wenn `beforeId` nicht vorkommt. */
export function positionBefore(order: readonly Ordered[], beforeId: EntityId | null): number {
  if (beforeId === null) return order.length;
  return order.findIndex((o) => o.id === beforeId);
}

/** Instanz ohne Leistenzuordnung (Feld entfällt, nie leeres Objekt). */
export function withoutAssignments(inst: SymbolInstanceObject): SymbolInstanceObject {
  const { stripAssignments: _drop, ...rest } = inst;
  return rest;
}

/** Instanz mit Zuordnung (leere Zuordnung → Feld entfällt). */
export function withAssignments(
  inst: SymbolInstanceObject,
  assignments: StripAssignments | undefined,
): SymbolInstanceObject {
  if (assignments === undefined || Object.keys(assignments).length === 0) {
    return withoutAssignments(inst);
  }
  return { ...withoutAssignments(inst), stripAssignments: assignments };
}

/** Leitung ohne Ader (Feld entfällt). */
export function withoutCore(w: WireObject): WireObject {
  const { cableCoreId: _drop, ...rest } = w;
  return rest;
}

/** Kennbuchstabe nach Schema der Projekteinstellungen. */
export function letterCodeFor(b: ChangeBuilder, codes: DeviceLetterCodes): string {
  return b.state.settings.designation.letterCodeScheme === 'twoLetter'
    ? codes.twoLetter
    : codes.singleLetter;
}

/** Neues Betriebsmittel für eine Leiste bzw. ein Kabel ('' oder fehlender Produktcode → Auto-BMK). */
export function buildOwnerDevice(
  b: ChangeBuilder,
  input: NewOwnerDeviceInput,
  codes: DeviceLetterCodes,
  id: EntityId,
): EcadResult<Device> {
  const refs = checkStructureRefs(b, input.functionNodeId, input.locationNodeId);
  if (!refs.ok) return refs;
  const code =
    input.productCode === undefined || input.productCode === ''
      ? proposeProductCode(
          b.allDevices(),
          {
            functionKind: 'terminal',
            functionNodeId: input.functionNodeId,
            locationNodeId: input.locationNodeId,
            letterCode: letterCodeFor(b, codes),
          },
          b.state.settings.designation,
        )
      : input.productCode;
  const clash = findDesignationConflict(b, input.functionNodeId, input.locationNodeId, code);
  if (clash !== undefined) return failResult('duplicateDesignation', { deviceId: clash.id });
  return ok({
    id,
    functionNodeId: input.functionNodeId,
    locationNodeId: input.locationNodeId,
    productCode: code,
    description: input.description ?? '',
    properties: {},
  });
}

/** Vorhandenes Betriebsmittel, das noch weder Leiste noch Kabel hat. */
export function ownerFreeDevice(
  b: ChangeBuilder,
  deviceId: EntityId,
  area: 'terminals' | 'cables',
): EcadResult<Device> {
  const d = b.device(deviceId);
  if (d === undefined) return failResult('unknownDevice', { id: deviceId });
  if (
    b.stripOfDevice(deviceId) !== undefined ||
    b.cableOfDevice(deviceId) !== undefined ||
    b.moduleOfDevice(deviceId) !== undefined
  ) {
    return reject(`commandErrors.${area}.deviceHasOwner`, { id: deviceId });
  }
  return ok(d);
}

/** Legt eine Leiste an (ggf. mit Endwinkeln nach `TerminalSettings.insertEndBrackets`). */
export function addStrip(
  b: ChangeBuilder,
  deviceId: EntityId,
  kind: StripKind,
  generateId: () => EntityId,
): TerminalStrip {
  const strip: TerminalStrip = { id: generateId(), deviceId, kind };
  b.put('terminalStrip', strip);
  if (kind === 'terminalStrip' && b.state.settings.terminals.insertEndBrackets) {
    for (const sortIndex of [Step, 2 * Step]) {
      b.put('stripEntry', {
        id: generateId(),
        stripId: strip.id,
        sortIndex,
        kind: 'accessory',
        accessory: 'endBracket',
        label: '',
      });
    }
  }
  return strip;
}

/** Leiste, Einträge und Brücken löschen; Darstellungen verlieren ihre Zuordnung. */
export function removeStripContents(b: ChangeBuilder, strip: TerminalStrip): void {
  for (const e of b.entriesOfStrip(strip.id)) {
    for (const inst of b.instancesOfEntry(e.id)) b.putObject(withoutAssignments(inst));
    b.remove('stripEntry', e.id);
  }
  for (const br of b.bridgesOfStrip(strip.id)) b.remove('terminalBridge', br.id);
  b.remove('terminalStrip', strip.id);
}

/** Kabel, Adern und Kabeldefinitionslinien löschen; Leitungen verlieren die Aderzuordnung. */
export function removeCableContents(b: ChangeBuilder, cable: Cable): void {
  for (const c of b.coresOfCable(cable.id)) {
    for (const w of b.wiresOfCore(c.id)) b.putObject(withoutCore(w));
    b.remove('cableCore', c.id);
  }
  for (const o of b.cableDefinitionsOfDevice(cable.deviceId)) b.removeObject(o.id);
  b.remove('cable', cable.id);
}

/** Eintrag löschen: Zuordnungen fallen weg, Brücken verlieren ihn (unter 2 Klemmen → gelöscht). */
export function removeEntry(b: ChangeBuilder, entry: StripEntry): void {
  for (const inst of b.instancesOfEntry(entry.id)) b.putObject(withoutAssignments(inst));
  for (const br of b.bridgesOfStrip(entry.stripId)) {
    if (!br.entryIds.includes(entry.id)) continue;
    const rest = br.entryIds.filter((id) => id !== entry.id);
    if (rest.length < 2) b.remove('terminalBridge', br.id);
    else b.put('terminalBridge', { ...br, entryIds: rest });
  }
  b.remove('stripEntry', entry.id);
}

/** Zieleintrag je Slot aufgelöst: vorhandene Einträge bzw. neu anzulegende (noch nicht im Entwurf). */
export interface ResolvedTargets {
  readonly assignments: StripAssignments;
  /** Neu anzulegende Einträge (ohne gültigen `sortIndex`), in Slot-Reihenfolge. */
  readonly created: readonly StripEntry[];
  /** Alle Ziel-Einträge in Slot-Reihenfolge (ohne Doppelte). */
  readonly entryIds: readonly EntityId[];
}

/**
 * Zuordnung einer Klemmen-/Stiftsymbol-Definition auf eine Leiste: je Slot ein Ziel (Klemme: genau ein
 * Ziel für alle Slots; Pins: je Slot eines). `'new'` legt einen Eintrag mit Vorschlagsnamen an
 * (`terminalTypeId` für neue Klemmen). `reservedNames` nimmt in derselben Operation vergebene Namen auf.
 */
export function resolveStripTargets(
  b: ChangeBuilder,
  definition: SymbolDefinition,
  strip: TerminalStrip,
  targets: readonly StripEntryTarget[] | undefined,
  options: {
    readonly terminalTypeId?: EntityId | null | undefined;
    readonly generateId: () => EntityId;
    readonly reservedNames?: Set<string> | undefined;
    readonly name?: string | undefined;
  },
): EcadResult<ResolvedTargets> {
  const slots = resolveStripSlots(definition);
  if (slots.length === 0) return reject('commandErrors.terminals.notStripSymbol');
  const isPin = slots[0]?.kind === 'pin';
  if ((strip.kind === 'connector') !== isPin) {
    return reject('commandErrors.terminals.stripKindMismatch', { id: strip.id });
  }
  const entries = b.entriesOfStrip(strip.id);
  const reserved = options.reservedNames ?? new Set<string>();
  const numbering = b.state.settings.terminals.entryNumbering;
  const assignments: Record<string, { entryId: EntityId; level: number }> = {};
  const created: StripEntry[] = [];
  const entryIds: EntityId[] = [];
  const nameFor = (kind: 'terminal' | 'pin'): string => {
    const wanted = options.name;
    const taken = (n: string): boolean =>
      reserved.has(n) || entries.some((e) => e.kind === kind && e.name === n);
    const name =
      wanted !== undefined && !taken(wanted)
        ? wanted
        : proposeStripEntryName(entries, kind, numbering, reserved);
    reserved.add(name);
    return name;
  };
  if (!isPin) {
    const list = targets ?? ['new'];
    if (list.length !== 1) return reject('commandErrors.terminals.targetCountMismatch');
    const levels = Math.max(...slots.map((s) => s.level));
    const target = list[0] ?? 'new';
    let entry: TerminalEntry;
    if (target === 'new') {
      let levelCount = levels;
      let typeId: EntityId | null = null;
      if (options.terminalTypeId !== undefined && options.terminalTypeId !== null) {
        const type = b.get('terminalType', options.terminalTypeId);
        if (type === undefined) {
          return reject('commandErrors.terminals.unknownTerminalType', {
            id: options.terminalTypeId,
          });
        }
        typeId = type.id;
        levelCount = type.levelCount;
      }
      entry = {
        id: options.generateId(),
        stripId: strip.id,
        sortIndex: 0,
        kind: 'terminal',
        name: nameFor('terminal'),
        terminalTypeId: typeId,
        levelCount,
        description: '',
      };
      created.push(entry);
    } else {
      const found = b.get('stripEntry', target.entryId);
      if (found?.stripId !== strip.id) {
        return reject('commandErrors.terminals.unknownEntry', { id: target.entryId });
      }
      if (found.kind !== 'terminal') {
        return reject('commandErrors.terminals.entryKindMismatch', { id: found.id });
      }
      entry = found;
    }
    if (entry.levelCount < levels) {
      return reject('commandErrors.terminals.tooFewLevels', { id: entry.id, levels });
    }
    for (const slot of slots) {
      for (const cid of slot.connectionIds) {
        assignments[cid] = { entryId: entry.id, level: slot.level };
      }
    }
    entryIds.push(entry.id);
    return ok({ assignments, created, entryIds });
  }
  const list = targets ?? slots.map((): StripEntryTarget => 'new');
  if (list.length !== slots.length) return reject('commandErrors.terminals.targetCountMismatch');
  const used = new Set<EntityId>();
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const target = list[i] ?? 'new';
    if (slot === undefined) continue;
    let entryId: EntityId;
    if (target === 'new') {
      const pin: StripEntry = {
        id: options.generateId(),
        stripId: strip.id,
        sortIndex: 0,
        kind: 'pin',
        name: nameFor('pin'),
        description: '',
      };
      created.push(pin);
      entryId = pin.id;
    } else {
      const found = b.get('stripEntry', target.entryId);
      if (found?.stripId !== strip.id) {
        return reject('commandErrors.terminals.unknownEntry', { id: target.entryId });
      }
      if (found.kind !== 'pin') {
        return reject('commandErrors.terminals.entryKindMismatch', { id: found.id });
      }
      entryId = found.id;
    }
    if (used.has(entryId)) return reject('commandErrors.terminals.duplicatePin', { id: entryId });
    used.add(entryId);
    for (const cid of slot.connectionIds) assignments[cid] = { entryId, level: 1 };
    entryIds.push(entryId);
  }
  return ok({ assignments, created, entryIds });
}

/** Schreibt neu angelegte Ziel-Einträge an ihre Einfügestelle (hinter den letzten gleicher Art). */
export function placeCreatedEntries(
  b: ChangeBuilder,
  stripId: EntityId,
  created: readonly StripEntry[],
): void {
  for (const e of created) {
    if (e.kind === 'accessory') continue;
    insertEntries(b, stripId, appendPosition(b.entriesOfStrip(stripId), e.kind), [e]);
  }
}

/**
 * Löscht ein Betriebsmittel, wenn es keine Darstellung, keine Leiste, kein Kabel, keine SPS-Baugruppe und
 * keine Busteilnahme mehr hat (nach Umhängen der letzten Darstellung).
 */
export function dropOrphanDevice(b: ChangeBuilder, deviceId: EntityId | null): void {
  if (deviceId === null || b.device(deviceId) === undefined) return;
  if (b.instancesOfDevice(deviceId).length > 0) return;
  if (b.stripOfDevice(deviceId) !== undefined || b.cableOfDevice(deviceId) !== undefined) return;
  if (b.cableDefinitionsOfDevice(deviceId).length > 0) return;
  if (b.moduleOfDevice(deviceId) !== undefined || b.nodesOfDevice(deviceId).length > 0) return;
  b.removeDevice(deviceId);
}

/**
 * IDs der in einem ChangeSet neu angelegten Entitäten einer Art (Reihenfolge des ChangeSets), z. B. um nach
 * „Klemme platzieren“ die neue Instanz oder Klemme auszuwählen.
 */
export function createdEntityIds(changeSet: ChangeSet, kind: EntityKind): EntityId[] {
  return changeSet.changes.filter((c) => c.kind === kind && c.before === null).map((c) => c.id);
}

/**
 * Zuordnung auf NEUE Einträge derselben Leisten umsetzen (Seite duplizieren, Einfügen `renumber`): je
 * Quell-Eintrag ein neuer Eintrag gleicher Art (Klemme mit gleichem Typ und gleicher Ebenenzahl) mit
 * Vorschlagsnamen, eingefügt hinter dem letzten Eintrag gleicher Art. `entryMap` hält die Abbildung über
 * mehrere Instanzen derselben Operation fest. Reicht der Platz der Leiste nicht, entfällt die Zuordnung.
 */
export function assignmentsOnNewEntries(
  b: ChangeBuilder,
  assignments: StripAssignments,
  entryMap: Map<EntityId, EntityId>,
  generateId: () => EntityId,
): StripAssignments | undefined {
  const out: Record<string, { entryId: EntityId; level: number }> = {};
  const numbering = b.state.settings.terminals.entryNumbering;
  for (const [cid, ref] of Object.entries(assignments)) {
    let target = entryMap.get(ref.entryId);
    if (target === undefined) {
      const src = b.get('stripEntry', ref.entryId);
      if (src === undefined || src.kind === 'accessory') return undefined;
      const order = b.entriesOfStrip(src.stripId);
      if (order.length >= TerminalLimits.maxEntriesPerStrip) return undefined;
      const name = proposeStripEntryName(order, src.kind, numbering);
      const clone: StripEntry = { ...src, id: generateId(), name, description: '' };
      insertEntries(b, src.stripId, appendPosition(order, src.kind), [clone]);
      target = clone.id;
      entryMap.set(ref.entryId, target);
      // M6: die Kopie trägt die eigenen Zuordnungen der Quelle (Artikel, Menge, Variante)
      copyOwnerAssignments(
        b,
        { kind: 'stripEntry', id: src.id },
        { kind: 'stripEntry', id: clone.id },
        generateId,
      );
    }
    out[cid] = { entryId: target, level: ref.level };
  }
  return out;
}

/** Sicht des Validators auf den Entwurf (für Vorprüfungen in Befehlen, dieselbe Logik wie beim Schreiben). */
export function draftView(b: ChangeBuilder): TerminalCableView {
  return {
    device: (id) => b.device(id),
    object: (id) => b.object(id),
    projectSymbol: (id) => b.symbol(id),
    terminalType: (id) => b.get('terminalType', id),
    strip: (id) => b.get('terminalStrip', id),
    entry: (id) => b.get('stripEntry', id),
    bridge: (id) => b.get('terminalBridge', id),
    cableType: (id) => b.get('cableType', id),
    cable: (id) => b.get('cable', id),
    core: (id) => b.get('cableCore', id),
    stripsOfDevice: (id) => b.all('terminalStrip', (s) => s.deviceId === id),
    cablesOfDevice: (id) => b.all('cable', (c) => c.deviceId === id),
    entriesOfStrip: (id) => b.entriesOfStrip(id),
    bridgesOfStrip: (id) => b.bridgesOfStrip(id),
    instancesOfEntry: (id) => b.instancesOfEntry(id),
    coresOfCable: (id) => b.coresOfCable(id),
    wiresOfCore: (id) => b.wiresOfCore(id),
    cableDefinitionsOfDevice: (id) => b.cableDefinitionsOfDevice(id),
    entriesOfType: (id) =>
      b.all(
        'stripEntry',
        (e) => e.kind === 'terminal' && e.terminalTypeId === id,
      ) as TerminalEntry[],
    cablesOfType: (id) => b.all('cable', (c) => c.cableTypeId === id),
  };
}

/** Erfüllt die geplante Zuordnung der Instanz die Invarianten im Entwurf? */
export function assignmentsValid(
  b: ChangeBuilder,
  inst: SymbolInstanceObject,
  assignments: StripAssignments,
): boolean {
  try {
    checkInstanceAssignments(inst, draftView(b), assignments);
    return true;
  } catch (e) {
    if (e instanceof ValidationFailure) return false;
    throw e;
  }
}
