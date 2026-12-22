import {
  checkPlcPlacement,
  createStateDesignationFormatter,
  naturalCompareDesignation,
  PlcModulePresets,
  resolvePlcSlots,
} from '@ecad/core';
import {
  PlcPlacementIssueLevels,
  PlcSignalTypeInfo,
  type DocumentState,
  type EntityId,
  type PlcAddressArea,
  type PlcChannel,
  type PlcChannelInput,
  type PlcChannelTarget,
  type PlcModule,
  type PlcModulePreset,
  type PlcPlacementIssue,
  type PlcSignalType,
  type PlcStartBytes,
  type SymbolDefinition,
  type SymbolSource,
} from '@ecad/core/contracts';

/** Reine Logik für das Fenster „SPS und Bus“ und die Dialoge zum Platzieren und Zuordnen (M7 T8). */

/** Kurzzeichen der Signalarten, wie in der Belegungsliste (in beiden Sprachen gleich). */
export const SignalShort: Readonly<Record<PlcSignalType, string>> = {
  digitalInput: 'DI',
  digitalOutput: 'DO',
  analogInput: 'AI',
  analogOutput: 'AO',
};

export function symbolDefinitionOf(
  state: DocumentState,
  source: SymbolSource,
): SymbolDefinition | undefined {
  return source.type === 'project'
    ? state.projectSymbols.get(source.projectSymbolId)?.definition
    : source.definition;
}

/** Stellt das Symbol SPS-Kanäle dar (Ein-/Ausgang, Analog, Relais, Zähler)? */
export function isChannelSymbol(definition: SymbolDefinition): boolean {
  return resolvePlcSlots(definition).length > 0;
}

/** Kanalsymbol oder Versorgungssymbol: gehört an eine Baugruppe. */
export function isPlcSymbol(definition: SymbolDefinition): boolean {
  return isChannelSymbol(definition) || definition.functionKind === 'plcPowerSupply';
}

export interface ModuleChoice {
  readonly id: EntityId;
  readonly deviceId: EntityId;
  readonly label: string;
}

/** Baugruppen nach Station (natürlich), Rack, Steckplatz; Beschriftung „-A2 · Digitaleingabe … (SPS1)“. */
export function moduleChoices(state: DocumentState): ModuleChoice[] {
  const format = createStateDesignationFormatter(state);
  const stationName = (m: PlcModule): string =>
    m.stationId === null ? '' : (state.plcStations.get(m.stationId)?.name ?? '');
  return [...state.plcModules.values()]
    .map((m) => {
      const device = state.devices.get(m.deviceId);
      const designation = device === undefined ? '' : format(device);
      const extra = [m.typeLabel, stationName(m)].filter((t) => t !== '').join(', ');
      return {
        module: m,
        designation,
        label: extra === '' ? designation : `${designation} · ${extra}`,
      };
    })
    .sort(
      (a, b) =>
        naturalCompareDesignation(stationName(a.module), stationName(b.module)) ||
        a.module.rack - b.module.rack ||
        a.module.slot - b.module.slot ||
        naturalCompareDesignation(a.designation, b.designation),
    )
    .map(({ module, label }) => ({ id: module.id, deviceId: module.deviceId, label }));
}

function channelsOf(state: DocumentState, moduleId: EntityId): PlcChannel[] {
  return state
    .getPlcChannelIds(moduleId)
    .map((id) => state.plcChannels.get(id))
    .filter((c): c is PlcChannel => c !== undefined);
}

/** Kanäle, die zum ersten Kanalplatz des Symbols passen (Signalart und Anschlusszahl). */
export function fittingChannels(
  state: DocumentState,
  definition: SymbolDefinition,
  moduleId: EntityId,
): PlcChannel[] {
  const slot = resolvePlcSlots(definition)[0];
  if (slot === undefined) return [];
  return channelsOf(state, moduleId).filter(
    (c) => c.signalType === slot.signalType && c.terminals.length === slot.connectionIds.length,
  );
}

/** Ist der Kanal (außer am Objekt `ignore`) schon dargestellt? */
export function isOccupied(state: DocumentState, channelId: EntityId, ignore?: EntityId): boolean {
  return state.getPlcChannelUsage(channelId).some((u) => u.objectId !== ignore);
}

export interface ChannelSelection {
  /** Ziel für den Befehl. */
  readonly target: PlcChannelTarget;
  /** Aufgelöste Kanäle (leer, wenn es nicht aufgeht). */
  readonly channelIds: readonly EntityId[];
  readonly issues: readonly PlcPlacementIssue[];
  readonly blocked: boolean;
  /** Belegter Kanal: nur nach Bestätigung. */
  readonly needsConfirm: boolean;
}

/**
 * Kanalwahl im Dialog: `first === null` = die nächsten freien Kanäle, sonst ab diesem Kanal die folgenden
 * passenden in Kanalreihenfolge.
 */
export function selectChannels(
  state: DocumentState,
  definition: SymbolDefinition,
  moduleId: EntityId,
  first: EntityId | null,
  ignoreObjectId?: EntityId,
): ChannelSelection {
  let target: PlcChannelTarget = 'nextFree';
  if (first !== null) {
    const fitting = fittingChannels(state, definition, moduleId);
    const from = fitting.findIndex((c) => c.id === first);
    if (from >= 0) {
      target = fitting.slice(from, from + resolvePlcSlots(definition).length).map((c) => c.id);
    }
  }
  const check = checkPlcPlacement(state, {
    definition,
    moduleId,
    channels: target,
    ignoreObjectId,
  });
  return {
    target,
    channelIds: check.channelIds,
    issues: check.issues,
    blocked: check.issues.some((i) => PlcPlacementIssueLevels[i.code] === 'block'),
    needsConfirm: check.issues.some((i) => PlcPlacementIssueLevels[i.code] === 'confirm'),
  };
}

/** Vorauswahl der Baugruppe: die gewünschte, sonst die erste mit genug freien Kanälen, sonst die erste. */
export function preferredModule(
  state: DocumentState,
  definition: SymbolDefinition,
  modules: readonly ModuleChoice[],
  wanted: EntityId | null,
): EntityId | null {
  if (wanted !== null && modules.some((m) => m.id === wanted)) return wanted;
  const fitting = modules.find(
    (m) => !selectChannels(state, definition, m.id, null).blocked && isChannelSymbol(definition),
  );
  return (fitting ?? modules[0])?.id ?? null;
}

/** Vorlagen, deren Kanäle zum Symbol passen; ohne Symbol alle. */
export function presetsFor(definition: SymbolDefinition | null): readonly PlcModulePreset[] {
  const slot = definition === null ? undefined : resolvePlcSlots(definition)[0];
  if (slot === undefined) return PlcModulePresets;
  return PlcModulePresets.filter((p) =>
    p.channels.some(
      (c) => c.signalType === slot.signalType && c.terminals.length === slot.connectionIds.length,
    ),
  );
}

/** Adressraum einer Station: ihre Steuerung samt dezentraler Stationen. */
function controllerOf(state: DocumentState, stationId: EntityId): EntityId {
  return state.plcStations.get(stationId)?.controllerId ?? stationId;
}

/** Erstes freie Byte des Bereichs im Adressraum der Station (`null` = ohne Station: eigener Adressraum). */
export function nextFreeByte(
  state: DocumentState,
  stationId: EntityId | null,
  area: PlcAddressArea,
): number {
  if (stationId === null) return 0;
  const space = controllerOf(state, stationId);
  let next = 0;
  for (const channel of state.plcChannels.values()) {
    const info = PlcSignalTypeInfo[channel.signalType];
    if (channel.address === null || info.area !== area) continue;
    const station = state.plcModules.get(channel.moduleId)?.stationId ?? null;
    if (station === null || controllerOf(state, station) !== space) continue;
    next = Math.max(next, channel.address.byte + (info.bits === 16 ? 2 : 1));
  }
  return next;
}

/** Bereiche, die die Kanäle einer Vorlage belegen. */
export function areasOf(channels: readonly PlcChannelInput[]): PlcAddressArea[] {
  const areas = new Set(channels.map((c) => PlcSignalTypeInfo[c.signalType].area));
  return (['input', 'output'] as const).filter((a) => areas.has(a));
}

/** Eingabefelder „Startbyte“: '' = keine Adressen vergeben; ungültig → `null`. */
export function parseStartBytes(input: string, output: string): PlcStartBytes | null {
  const read = (text: string): number | null | undefined => {
    const trimmed = text.trim();
    if (trimmed === '') return null;
    if (!/^[0-9]{1,5}$/.test(trimmed) || Number(trimmed) > 65_535) return undefined;
    return Number(trimmed);
  };
  const a = read(input);
  const b = read(output);
  return a === undefined || b === undefined ? null : { input: a, output: b };
}

/** Nächster freier Steckplatz im Rack 0 der Station. */
export function nextSlot(state: DocumentState, stationId: EntityId | null): number {
  if (stationId === null) return 1;
  let slot = 0;
  for (const id of state.getPlcModuleIds(stationId)) {
    const module = state.plcModules.get(id);
    if (module?.rack === 0) slot = Math.max(slot, module.slot);
  }
  return Math.min(slot + 1, 255);
}

/** Vorschlag für den Namen der nächsten Station bzw. des nächsten Netzwerks. */
export function nextName(prefix: string, existing: readonly string[]): string {
  const used = new Set(existing);
  let n = 1;
  while (used.has(`${prefix}${String(n)}`)) n += 1;
  return `${prefix}${String(n)}`;
}

/** Neuer Kanal hinter den vorhandenen: nächste Nummer, Anschlüsse nach Muster der Vorlagen. */
export function newChannelInput(
  channels: readonly PlcChannel[],
  signalType: PlcSignalType,
): PlcChannelInput {
  const names = new Set(channels.map((c) => c.name));
  let index = channels.length;
  while (names.has(String(index))) index += 1;
  const used = new Set(channels.flatMap((c) => c.terminals));
  const analog = PlcSignalTypeInfo[signalType].bits === 16;
  const terminalsFor = (n: number): string[] =>
    analog ? [`${String(n)}+`, `${String(n)}-`] : [String(n)];
  let number = index + 1;
  while (terminalsFor(number).some((t) => used.has(t))) number += 1;
  const like = channels.find((c) => c.signalType === signalType);
  return {
    name: String(index),
    signalType,
    address: null,
    tagName: '',
    comment: '',
    signal: like?.signal ?? '',
    terminals: terminalsFor(number),
  };
}

/**
 * Braucht das Platzieren erst die Frage nach Baugruppe und Kanal? `null` = wie bisher platzieren
 * (kein SPS-Symbol, Versorgungssymbol ohne Baugruppen, oder Darstellung eines Betriebsmittels, das keine
 * Baugruppe ist). Sonst die vorzuwählende Baugruppe.
 */
export function placementQuestion(
  state: DocumentState,
  source: SymbolSource,
  existingDeviceId: EntityId | null,
): { readonly moduleId: EntityId | null } | null {
  const definition = symbolDefinitionOf(state, source);
  if (definition === undefined || !isPlcSymbol(definition)) return null;
  if (!isChannelSymbol(definition) && state.plcModules.size === 0) return null;
  if (existingDeviceId === null) return { moduleId: null };
  const module = state.getPlcModuleByDevice(existingDeviceId);
  return module === undefined ? null : { moduleId: module.id };
}

/** Das eine ausgewählte SPS-Symbol (für „SPS-Kanal zuordnen“), sonst `null`. */
export function assignableObject(
  state: DocumentState,
  selection: readonly EntityId[],
): EntityId | null {
  const [id, ...rest] = selection;
  if (id === undefined || rest.length > 0) return null;
  const object = state.pageObjects.get(id);
  if (object?.kind !== 'symbol') return null;
  const definition = state.projectSymbols.get(object.symbolId)?.definition;
  return definition !== undefined && isPlcSymbol(definition) ? id : null;
}

/** Anschlussfeld der Kanaltabelle: Namen dürfen Leerzeichen enthalten (`A 1`), getrennt wird nur am Komma. */
export const formatTerminals = (terminals: readonly string[]): string => terminals.join(', ');

export function parseTerminals(text: string): string[] {
  return text
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
}

/**
 * Weitere Kanäle an denselben Symbolen wie `channelId` (Mehrkanalsymbol), in Kanalreihenfolge. Wird der Kanal
 * gelöscht, verlieren auch sie die Zuordnung an diesen Symbolen.
 */
export function sharedChannels(state: DocumentState, channelId: EntityId): PlcChannel[] {
  const shared = new Set<EntityId>();
  for (const usage of state.getPlcChannelUsage(channelId)) {
    const object = state.pageObjects.get(usage.objectId);
    if (object?.kind !== 'symbol') continue;
    for (const ref of Object.values(object.channelAssignments ?? {})) shared.add(ref.channelId);
  }
  shared.delete(channelId);
  const moduleId = state.plcChannels.get(channelId)?.moduleId;
  return moduleId === undefined ? [] : channelsOf(state, moduleId).filter((c) => shared.has(c.id));
}
