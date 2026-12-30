import type { Command, DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import { DeviceLimits } from '../contracts/device';
import type { EntityId, PageObject, StructureAspect } from '../contracts/document';
import { PageObjectLimits } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { Point } from '../contracts/geometry';
import type {
  CreatePropertyEditCommand,
  PropertyEdit,
  PropertyTarget,
  PropertyValue,
} from '../contracts/inspector';
import { ChangeBuilder } from '../commands/builder';
import { findDesignationConflict } from '../commands/deviceSupport';
import { mayBeMain } from '../commands/deviceSupport';
import { isElectricalPage } from '../rules/discipline';
import { failResult, isLayerLocked, roundDeep } from '../commands/helpers';
import { updatePage } from '../commands/pages';
import { err, ok } from '../result';
import { parseDeviceDesignation } from '../rules/deviceDesignation';
import { rerouteInDraft } from '../commands/wires';
import { WireDraft, reconcileWires } from '../commands/wireSupport';
import { isValidWireColor } from '../model/wiringValidate';
import {
  ConnectorLimits,
  WireLimits,
  type JunctionObject,
  type WireDirection,
} from '../contracts/wiring';
import { CrossReferencePlacementKeys } from '../contracts/crossReference';
import { applyCableLength, applyCableTypeInDraft } from '../commands/cables';
import { reject, withoutCore } from '../commands/stripSupport';
import { applyEntryPatch } from '../commands/terminals';
import { CabinetDimensionSets, CabinetLimits } from '../contracts/cabinet';
import { applyChannelPatches, applyModulePatch } from '../commands/plc';
import { parsePlcAddress } from '../plc/address';
import { PlcSignalTypeInfo, type PlcChannel } from '../contracts/plc';
import { objectDeviceId } from './sheet';
import { parseArticleKey } from './articleGroup';
import { checkAssignmentFields } from '../commands/articleSupport';
import type { ArticleOwnerRef } from '../contracts/articles';
import {
  ConnectionNamePrefix,
  CrossReferenceKeys,
  DevicePropertyPrefix,
  TextVisiblePrefix,
  keySpec,
  valueMatches,
} from './keys';

function invalidEdit(reason: string, key: string): EcadResult<never> {
  return err({
    code: 'VALIDATION_FAILED',
    messageKey: `inspector.errors.${reason}`,
    params: { reason, key },
  });
}

const num = (v: PropertyValue): number => Math.round(v as number) + 0;
const str = (v: PropertyValue): string => v as string;

/** Setzt die Sichtbarkeit eines Platzierungsschlüssels; Standard (sichtbar, ohne Offset) entfällt. */
function withVisibility(
  current: Readonly<Record<string, { readonly offset: Point; readonly visible: boolean }>>,
  slot: string,
  visible: boolean,
): Record<string, { offset: Point; visible: boolean }> {
  const placements: Record<string, { offset: Point; visible: boolean }> = Object.fromEntries(
    Object.entries(current).filter(([k]) => k !== slot),
  );
  const offset = current[slot]?.offset ?? { x: 0, y: 0 };
  if (!(visible && offset.x === 0 && offset.y === 0)) placements[slot] = { offset, visible };
  return placements;
}

function objectEdit(
  state: DocumentState,
  b: ChangeBuilder,
  o: PageObject,
  key: string,
  value: PropertyValue,
): EcadResult<PageObject> {
  const na = (): EcadResult<PageObject> => failResult('notApplicable', { key });
  const any = o as Record<string, unknown> & PageObject;
  const patch = (changes: Record<string, unknown>): EcadResult<PageObject> =>
    ok({ ...o, ...changes });
  switch (key) {
    case 'object.layerId': {
      const id = str(value);
      const layer = state.layers.get(id);
      if (layer === undefined) return failResult('unknownLayer', { id });
      if (layer.locked && id !== o.layerId) return failResult('layerLocked', { id });
      return patch({ layerId: id });
    }
    case 'style.stroke.color':
    case 'style.stroke.width':
    case 'style.stroke.lineType': {
      if (!('stroke' in any)) return na();
      const field = key.slice('style.stroke.'.length);
      const v = key === 'style.stroke.width' && value !== null ? num(value) : value;
      return patch({ stroke: { ...(any.stroke as object), [field]: v } });
    }
    case 'style.fill':
      if (!('fill' in any)) return na();
      return patch({ fill: value });
    case 'geometry.start.x':
    case 'geometry.start.y':
    case 'geometry.end.x':
    case 'geometry.end.y': {
      if (o.kind !== 'line' && o.kind !== 'dimension' && o.kind !== 'cableDefinition') return na();
      const [, which, axis] = key.split('.') as [string, 'start' | 'end', 'x' | 'y'];
      return patch({ [which]: { ...o[which], [axis]: num(value) } });
    }
    case 'geometry.center.x':
    case 'geometry.center.y':
      if (o.kind !== 'circle' && o.kind !== 'arc') return na();
      return patch({ center: { ...o.center, [key.slice(-1)]: num(value) } });
    case 'geometry.radius':
      if (o.kind !== 'circle' && o.kind !== 'arc') return na();
      return patch({ radius: num(value) });
    case 'geometry.origin.x':
    case 'geometry.origin.y':
      if (o.kind !== 'rectangle' && o.kind !== 'image') return na();
      return patch({ origin: { ...o.origin, [key.slice(-1)]: num(value) } });
    case 'geometry.width':
    case 'geometry.height':
      // Bilder behalten ihr Seitenverhältnis (ADR 0094).
      if (o.kind === 'image') {
        const size = Math.round(num(value));
        const [width, height] =
          key === 'geometry.width'
            ? [size, Math.round((size * o.height) / o.width)]
            : [Math.round((size * o.width) / o.height), size];
        return patch({ width, height });
      }
      if (o.kind !== 'rectangle') return na();
      return patch({ [key.slice('geometry.'.length)]: num(value) });
    case 'geometry.position.x':
    case 'geometry.position.y':
      if (
        o.kind !== 'text' &&
        o.kind !== 'symbol' &&
        o.kind !== 'junction' &&
        o.kind !== 'potentialConnector' &&
        o.kind !== 'continuation' &&
        o.kind !== 'cabinetView'
      ) {
        return na();
      }
      return patch({ position: { ...o.position, [key.slice(-1)]: num(value) } });
    case 'cabinetView.scale':
      if (o.kind !== 'cabinetView') return na();
      return patch({ scale: num(value) });
    case 'cabinetView.dimensions.overall':
    case 'cabinetView.dimensions.rails':
    case 'cabinetView.dimensions.surfaceItems': {
      if (o.kind !== 'cabinetView') return na();
      const set = key.slice('cabinetView.dimensions.'.length);
      return patch({
        dimensions: CabinetDimensionSets.filter((s) =>
          s === set ? value === true : o.dimensions.includes(s),
        ),
      });
    }
    case 'geometry.closed':
      if (o.kind !== 'polyline') return na();
      return patch({ closed: value, ...(value === false ? { fill: null } : {}) });
    case 'arc.startAngle':
      if (o.kind !== 'arc') return na();
      return patch({ startAngle: ((num(value) % 360_000) + 360_000) % 360_000 });
    case 'arc.sweepAngle':
      if (o.kind !== 'arc') return na();
      return patch({ sweepAngle: num(value) });
    case 'text.content':
      if (o.kind !== 'text') return na();
      if (str(value).length < 1 || str(value).length > PageObjectLimits.maxTextLength) {
        return failResult('invalidText');
      }
      return patch({ content: value });
    case 'text.height':
    case 'dimension.textHeight':
      if (o.kind !== (key.startsWith('text') ? 'text' : 'dimension')) return na();
      return patch({ [key.startsWith('text') ? 'height' : 'textHeight']: num(value) });
    case 'text.rotation':
      if (o.kind !== 'text') return na();
      return patch({ rotation: ((num(value) % 360_000) + 360_000) % 360_000 });
    case 'text.hAlign':
    case 'text.vAlign':
    case 'text.color':
      if (o.kind !== 'text') return na();
      return patch({ [key.slice('text.'.length)]: value });
    case 'dimension.orientation':
      if (o.kind !== 'dimension') return na();
      return patch({ orientation: value });
    case 'dimension.offset':
      if (o.kind !== 'dimension') return na();
      return patch({ offset: num(value) });
    case 'dimension.decimals':
      if (o.kind !== 'dimension') return na();
      return patch({ decimals: num(value) });
    case 'dimension.textOverride':
      if (o.kind !== 'dimension') return na();
      return patch({ textOverride: value === '' ? null : value });
    case 'symbol.rotation': {
      if (o.kind !== 'symbol') return na();
      const r = num(value);
      if (r % 90_000 !== 0 || r < 0 || r > 270_000) return failResult('invalidRotation');
      return patch({ rotation: r });
    }
    case 'cableDefinition.labelVisible': {
      if (o.kind !== 'cableDefinition') return na();
      const offset = o.label?.offset ?? { x: 0, y: 0 };
      const visible = value as boolean;
      return patch({
        label: visible && offset.x === 0 && offset.y === 0 ? null : { offset, visible },
      });
    }
    case 'symbol.mirrored':
      if (o.kind !== 'symbol') return na();
      return patch({ mirrored: value });
    case 'symbol.role': {
      if (o.kind !== 'symbol') return na();
      if (value === 'main') {
        if (o.deviceId === null) return failResult('noDevice', { id: o.id });
        if (o.channelAssignments !== undefined) return failResult('roleNotAllowed', { id: o.id });
        if (!mayBeMain(b, o.deviceId, o)) return failResult('roleNotAllowed', { id: o.id });
        for (const i of b.instancesOfDevice(o.deviceId)) {
          if (i.id !== o.id && i.role === 'main') b.putObject({ ...i, role: 'secondary' });
        }
      }
      return patch({ role: value });
    }
  }
  const wiring = wiringEdit(b, o, key, value);
  if (wiring !== undefined) return wiring;
  if (key.startsWith(ConnectionNamePrefix)) {
    if (o.kind !== 'symbol') return na();
    const id = key.slice(ConnectionNamePrefix.length);
    if (o.channelAssignments?.[id] !== undefined) {
      return failResult('plc.namesFromChannel', { id: o.id });
    }
    const conn = b.symbol(o.symbolId)?.definition.connections.find((c) => c.id === id);
    if (conn === undefined) return failResult('unknownConnection', { id });
    const names: Record<string, string> = Object.fromEntries(
      Object.entries(o.connectionNames).filter(([k]) => k !== id),
    );
    if (str(value) !== conn.defaultName) names[id] = str(value);
    return patch({ connectionNames: names });
  }
  if (key === CrossReferenceKeys.showText || key === CrossReferenceKeys.showMirror) {
    if (o.kind !== 'symbol') return na();
    const symbol = b.symbol(o.symbolId);
    const slotKey =
      key === CrossReferenceKeys.showMirror
        ? CrossReferencePlacementKeys.contactMirror
        : (symbol?.definition.textSlots.find((s) => s.source === 'crossReference')?.key ??
          CrossReferencePlacementKeys.text);
    return patch({ textPlacements: withVisibility(o.textPlacements, slotKey, value as boolean) });
  }
  if (key.startsWith(TextVisiblePrefix)) {
    if (o.kind !== 'symbol') return na();
    const slot = key.slice(TextVisiblePrefix.length);
    if (b.symbol(o.symbolId)?.definition.textSlots.some((s) => s.key === slot) !== true) {
      return failResult('unknownTextSlot', { id: slot });
    }
    return patch({ textPlacements: withVisibility(o.textPlacements, slot, value as boolean) });
  }
  return na();
}

const WireNumberPattern = new RegExp(WireLimits.numberPattern);
const ConnectorNamePattern = new RegExp(ConnectorLimits.namePattern);

/** Felder der M3-Objektarten; `undefined` = Schlüssel gehört nicht dazu. */
function wiringEdit(
  b: ChangeBuilder,
  o: PageObject,
  key: string,
  value: PropertyValue,
): EcadResult<PageObject> | undefined {
  const na = (): EcadResult<PageObject> => failResult('notApplicable', { key });
  switch (key) {
    case 'wire.number': {
      if (o.kind !== 'wire') return na();
      const number = str(value);
      if (number.length > WireLimits.numberMaxLength) return failResult('tooLong', { key });
      if (!WireNumberPattern.test(number)) return failResult('invalidText');
      // Bearbeiten von Hand: Herkunft `manual` (leer = keine Nummer)
      return ok({
        ...o,
        attributes: { ...o.attributes, number, numberSource: number === '' ? 'none' : 'manual' },
      });
    }
    case 'wire.crossSection': {
      if (o.kind !== 'wire' || !isElectricalPage(b.state, o.pageId)) return na();
      if (value === null || value === '') {
        return ok({ ...o, attributes: { ...o.attributes, crossSection: null } });
      }
      const text = str(value).trim();
      const n = /^\d+$/.test(text) ? Number(text) : Number.NaN;
      if (!Number.isSafeInteger(n) || n < 1 || n > WireLimits.maxCrossSection) {
        return failResult('invalidCrossSection');
      }
      return ok({ ...o, attributes: { ...o.attributes, crossSection: n } });
    }
    case 'wire.color': {
      if (o.kind !== 'wire' || !isElectricalPage(b.state, o.pageId)) return na();
      const color = value === null || value === '' ? null : str(value).trim().toUpperCase();
      if (color !== null && !isValidWireColor(color)) return failResult('invalidColor');
      return ok({ ...o, attributes: { ...o.attributes, color } });
    }
    case 'wire.cableCoreId': {
      if (o.kind !== 'wire' || !isElectricalPage(b.state, o.pageId)) return na();
      if (value === null || value === '') return ok(withoutCore(o));
      const id = str(value);
      if (b.get('cableCore', id) === undefined) {
        return reject('commandErrors.cables.unknownCore', { id });
      }
      return ok({ ...o, cableCoreId: id });
    }
    case 'wire.routing':
      if (o.kind !== 'wire') return na();
      return ok({ ...o, routing: value === 'auto' ? 'auto' : 'manual' });
    case 'junction.style':
      if (o.kind !== 'junction') return na();
      return ok({ ...o, style: str(value) as JunctionObject['style'] });
    case 'connector.potentialId': {
      if (o.kind !== 'potentialConnector') return na();
      const id = str(value);
      if (b.potential(id) === undefined) return failResult('unknownPotential', { id });
      return ok({ ...o, potentialId: id });
    }
    case 'connector.name': {
      if (o.kind !== 'continuation') return na();
      const name = str(value).trim();
      if (name.length > ConnectorLimits.nameMaxLength || !ConnectorNamePattern.test(name)) {
        return failResult('invalidName');
      }
      return ok({ ...o, name });
    }
    case 'connector.direction':
      if (o.kind !== 'potentialConnector' && o.kind !== 'continuation') return na();
      return ok({ ...o, direction: str(value) as WireDirection });
  }
  return undefined;
}

/** Findet den Strukturknoten für eine Codefolge (Wurzel → Blatt); `undefined` = Folge leer. */
function resolveChain(
  state: DocumentState,
  aspect: StructureAspect,
  codes: readonly string[],
): EcadResult<EntityId | null | undefined> {
  if (codes.length === 0) return ok(undefined);
  let parent: EntityId | null = null;
  for (const code of codes) {
    let found: EntityId | undefined;
    for (const n of state.structureNodes.values()) {
      if (n.aspect === aspect && n.parentId === parent && n.code === code) {
        found = n.id;
        break;
      }
    }
    if (found === undefined) return failResult('unknownStructureNode', { code });
    parent = found;
  }
  return ok(parent);
}

function deviceEdit(
  state: DocumentState,
  b: ChangeBuilder,
  d: Device,
  key: string,
  value: PropertyValue,
): EcadResult<Device> {
  switch (key) {
    case 'device.designation': {
      const parsed = parseDeviceDesignation(str(value), state.settings.designationStyle);
      if (!parsed.ok) {
        const p = parsed.error.params;
        return failResult('invalidDesignation', {
          parseReason: String(p?.['reason'] ?? ''),
          position: Number(p?.['position'] ?? 0),
        });
      }
      const fn = resolveChain(state, 'function', parsed.value.functionCodes);
      if (!fn.ok) return fn;
      const loc = resolveChain(state, 'location', parsed.value.locationCodes);
      if (!loc.ok) return loc;
      const next: Device = {
        ...d,
        functionNodeId: fn.value === undefined ? d.functionNodeId : fn.value,
        locationNodeId: loc.value === undefined ? d.locationNodeId : loc.value,
        productCode: parsed.value.productCode,
      };
      const clash = findDesignationConflict(
        b,
        next.functionNodeId,
        next.locationNodeId,
        next.productCode,
        d.id,
      );
      if (clash !== undefined) return failResult('duplicateDesignation', { deviceId: clash.id });
      return ok(next);
    }
    case 'device.description':
      if (str(value).length > DeviceLimits.descriptionMaxLength)
        return failResult('tooLong', { key });
      return ok({ ...d, description: str(value) });
    case 'device.functionNodeId':
    case 'device.locationNodeId': {
      const aspect: StructureAspect = key === 'device.functionNodeId' ? 'function' : 'location';
      const id = value === null || value === '' ? null : str(value);
      if (id !== null && state.structureNodes.get(id)?.aspect !== aspect) {
        return failResult('unknownStructureNode', { id });
      }
      const next: Device =
        aspect === 'function' ? { ...d, functionNodeId: id } : { ...d, locationNodeId: id };
      const clash = findDesignationConflict(
        b,
        next.functionNodeId,
        next.locationNodeId,
        next.productCode,
        d.id,
      );
      if (clash !== undefined) return failResult('duplicateDesignation', { deviceId: clash.id });
      return ok(next);
    }
  }
  if (key.startsWith(DevicePropertyPrefix)) {
    const k = key.slice(DevicePropertyPrefix.length);
    if (str(value).length > DeviceLimits.propertyValueMaxLength)
      return failResult('tooLong', { key });
    const props: Record<string, string> = Object.fromEntries(
      Object.entries(d.properties).filter(([key2]) => key2 !== k),
    );
    if (str(value) !== '') props[k] = str(value);
    if (Object.keys(props).length > DeviceLimits.maxProperties)
      return failResult('tooMany', { key });
    return ok({ ...d, properties: props });
  }
  return failResult('notApplicable', { key });
}

function isDeviceKey(key: string): boolean {
  return (
    key.startsWith('device.') ||
    key.startsWith('cable.') ||
    key.startsWith('plcModule.') ||
    key.startsWith('cabinetPlacement.')
  );
}

function isChannelKey(key: string): boolean {
  return key.startsWith('plcChannel.');
}

/** Baugruppenfeld (M7) auf die Baugruppe des Betriebsmittels anwenden. */
function moduleEdit(
  b: ChangeBuilder,
  deviceId: EntityId,
  key: string,
  value: PropertyValue,
): EcadResult<void> {
  const module = b.moduleOfDevice(deviceId);
  if (module === undefined) return failResult('notApplicable', { key });
  switch (key) {
    case 'plcModule.station':
      return applyModulePatch(b, module.id, {
        stationId: value === null || value === '' ? null : str(value),
      });
    case 'plcModule.rack':
      return applyModulePatch(b, module.id, { rack: num(value) });
    case 'plcModule.slot':
      return applyModulePatch(b, module.id, { slot: num(value) });
    case 'plcModule.typeLabel':
      return applyModulePatch(b, module.id, { typeLabel: str(value).trim() });
  }
  return failResult('notApplicable', { key });
}

/** Kanalfeld (M7) auf den Kanal anwenden; die Adresse versteht alle Schreibweisen ('' = keine). */
function channelEdit(
  b: ChangeBuilder,
  channelId: EntityId,
  key: string,
  value: PropertyValue,
): EcadResult<void> {
  const channel = b.get('plcChannel', channelId);
  if (channel === undefined) return failResult('plc.unknownChannel', { id: channelId });
  const text = str(value).trim();
  let patch: Partial<PlcChannel>;
  switch (key) {
    case 'plcChannel.address': {
      if (text === '') {
        patch = { address: null };
        break;
      }
      const parsed = parsePlcAddress(text);
      if (!parsed.ok) {
        return failResult(`plc.address.${String(parsed.error.params?.['reason'])}`, { key });
      }
      const info = PlcSignalTypeInfo[channel.signalType];
      if (parsed.value.area !== info.area || parsed.value.bits !== info.bits) {
        return failResult('plc.address.kindMismatch', { key });
      }
      patch = { address: parsed.value.address };
      break;
    }
    case 'plcChannel.tagName':
      patch = { tagName: text };
      break;
    case 'plcChannel.comment':
      patch = { comment: text };
      break;
    case 'plcChannel.signal':
      patch = { signal: text };
      break;
    default:
      return failResult('notApplicable', { key });
  }
  return applyChannelPatches(b, [{ id: channelId, patch }]);
}

/** Ein Mindestabstand der Platzierung; der erste eigene Wert übernimmt die übrigen aus den Einstellungen. */
function clearanceEdit(
  b: ChangeBuilder,
  deviceId: EntityId,
  key: string,
  value: PropertyValue,
): EcadResult<void> {
  const placement = b.placementOfDevice(deviceId);
  if (placement === undefined) return failResult('notApplicable', { key });
  const side = key.slice('cabinetPlacement.clearance'.length).toLowerCase();
  const distance = Math.round(value as number);
  if (distance < 0 || distance > CabinetLimits.maxClearance) {
    return reject('commandErrors.cabinet.invalidValue', { key });
  }
  const current = placement.clearance ?? b.state.settings.cabinet.defaultClearance;
  const next = { ...current, [side]: distance };
  if (next[side as keyof typeof next] !== current[side as keyof typeof current]) {
    b.put('cabinetPlacement', { ...placement, clearance: next });
  }
  return ok(undefined);
}

function isArticleKey(key: string): boolean {
  return key.startsWith('article.');
}

/** Menge einer EIGENEN Zuordnung des Besitzers ändern (geerbte und Zubehörzeilen sind schreibgeschützt). */
function articleEdit(
  b: ChangeBuilder,
  owner: ArticleOwnerRef,
  key: string,
  value: PropertyValue,
): EcadResult<void> {
  const parsed = parseArticleKey(key);
  if (parsed?.field !== 'quantity' || parsed.accessoryArticleId !== null) {
    return failResult('notApplicable', { key });
  }
  const a = b.assignment(parsed.assignmentId);
  if (a?.owner.kind !== owner.kind || a.owner.id !== owner.id) {
    return failResult('notApplicable', { key });
  }
  const next = { ...a, quantity: num(value) };
  const article = b.article(a.articleId);
  if (article === undefined) return failResult('notApplicable', { key });
  const r = checkAssignmentFields(b, next, article.unit);
  if (!r.ok) return r;
  b.putAssignment(next);
  return ok(undefined);
}

/**
 * Artikelfelder (Menge) für Besitzer ohne eigenes Eigenschaften-Ziel (Klemmentyp, Kabeltyp, Brücke,
 * Zubehörteil): ein Command (ein Undo-Schritt). Schlüssel aus `articleFields`.
 */
export function createOwnerArticleEditCommand(
  owner: ArticleOwnerRef,
  edits: readonly PropertyEdit[],
): EcadResult<Command> {
  for (const e of edits) {
    const spec = keySpec(e.key);
    if (spec === undefined || !isArticleKey(e.key)) return invalidEdit('unknownField', e.key);
    if (spec.readOnly) return invalidEdit('readOnly', e.key);
    if (!valueMatches(spec, e.value)) return invalidEdit('invalidValue', e.key);
  }
  return ok({
    labelKey: 'commands.editProperties',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      for (const e of edits) {
        const r = articleEdit(b, owner, e.key, e.value);
        if (!r.ok) return r;
      }
      return ok(b.build());
    },
  });
}

function isEntryKey(key: string): boolean {
  return key.startsWith('terminal.') || key.startsWith('pin.');
}

/** Klemmen-/Pinfeld (M5) auf den Eintrag anwenden. */
function entryEdit(
  b: ChangeBuilder,
  entryId: EntityId,
  key: string,
  value: PropertyValue,
): EcadResult<void> {
  switch (key) {
    case 'terminal.name':
      return applyEntryPatch(b, entryId, { kind: 'terminal', name: str(value).trim() });
    case 'terminal.description':
      return applyEntryPatch(b, entryId, { kind: 'terminal', description: str(value) });
    case 'terminal.levelCount':
      return applyEntryPatch(b, entryId, { kind: 'terminal', levelCount: num(value) });
    case 'terminal.typeId':
      return applyEntryPatch(b, entryId, {
        kind: 'terminal',
        terminalTypeId: value === null || value === '' ? null : str(value),
      });
    case 'pin.name':
      return applyEntryPatch(b, entryId, { kind: 'pin', name: str(value).trim() });
    case 'pin.description':
      return applyEntryPatch(b, entryId, { kind: 'pin', description: str(value) });
  }
  return failResult('notApplicable', { key });
}

/** Kabelfeld (M5) auf das Kabel des Betriebsmittels anwenden. */
function cableEdit(
  b: ChangeBuilder,
  deviceId: EntityId,
  key: string,
  value: PropertyValue,
  generateId: () => EntityId,
): EcadResult<void> {
  const cable = b.cableOfDevice(deviceId);
  if (cable === undefined) return failResult('notApplicable', { key });
  switch (key) {
    case 'cable.length':
      return applyCableLength(b, cable.id, value === null ? null : num(value));
    case 'cable.typeId':
      if (value === null || value === '') return failResult('notApplicable', { key });
      return applyCableTypeInDraft(b, cable.id, str(value), generateId);
  }
  return failResult('notApplicable', { key });
}

/** Einträge der Leistenzuordnung einer Instanz (ohne Doppelte, nach ID). */
function entriesOf(o: PageObject): EntityId[] {
  if (o.kind !== 'symbol' || o.stripAssignments === undefined) return [];
  return [...new Set(Object.values(o.stripAssignments).map((r) => r.entryId))].sort();
}

/**
 * Änderungen eines Eigenschaftenfensters als ein Command. Schlüssel, Typ und Schreibschutz werden beim
 * Erzeugen geprüft (`VALIDATION_FAILED`, `params.reason`: `unknownField`, `readOnly`, `invalidValue`,
 * `notApplicable`); Fachfehler (doppeltes Kennzeichen, gesperrter Layer …) erst beim `prepare`.
 */
export const createPropertyEditCommand: CreatePropertyEditCommand = (target, edits) => {
  for (const e of edits) {
    const spec = keySpec(e.key);
    if (spec === undefined) return invalidEdit('unknownField', e.key);
    if (spec.readOnly) return invalidEdit('readOnly', e.key);
    if (!spec.targets.includes(target.type)) return invalidEdit('notApplicable', e.key);
    if (!valueMatches(spec, e.value)) return invalidEdit('invalidValue', e.key);
  }
  switch (target.type) {
    case 'page':
      return ok(pageEditCommand(target.id, edits));
    case 'device':
      return ok(deviceTargetCommand(target.id, edits));
    case 'objects':
      return ok(objectsCommand(target, edits));
  }
};

function pageEditCommand(pageId: EntityId, edits: readonly PropertyEdit[]): Command {
  const patch: Record<string, unknown> = {};
  for (const e of edits) {
    const field = e.key.slice('page.'.length);
    patch[field] =
      (field === 'functionNodeId' || field === 'locationNodeId' || field === 'templateId') &&
      e.value === ''
        ? null
        : e.value;
  }
  const inner = updatePage(pageId, patch);
  return {
    labelKey: 'commands.editProperties',
    prepare(ctx) {
      return inner.prepare(ctx);
    },
  };
}

function applyDeviceEdits(
  state: DocumentState,
  b: ChangeBuilder,
  deviceId: EntityId,
  edits: readonly PropertyEdit[],
  generateId: () => EntityId,
): EcadResult<void> {
  for (const e of edits) {
    if (isArticleKey(e.key)) {
      const r = articleEdit(b, { kind: 'device', id: deviceId }, e.key, e.value);
      if (!r.ok) return r;
      continue;
    }
    if (e.key.startsWith('plcModule.')) {
      const r = moduleEdit(b, deviceId, e.key, e.value);
      if (!r.ok) return r;
      continue;
    }
    if (e.key.startsWith('cabinetPlacement.')) {
      const r = clearanceEdit(b, deviceId, e.key, e.value);
      if (!r.ok) return r;
      continue;
    }
    if (e.key.startsWith('cable.')) {
      const r = cableEdit(b, deviceId, e.key, e.value, generateId);
      if (!r.ok) return r;
      continue;
    }
    const d = b.device(deviceId);
    if (d === undefined) return failResult('unknownDevice', { id: deviceId });
    const r = deviceEdit(state, b, d, e.key, e.value);
    if (!r.ok) return r;
    b.putDevice(r.value);
  }
  return ok(undefined);
}

function deviceTargetCommand(deviceId: EntityId, edits: readonly PropertyEdit[]): Command {
  return {
    labelKey: 'commands.editProperties',
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const r = applyDeviceEdits(state, b, deviceId, edits, generateId);
      if (!r.ok) return r;
      return ok(b.build());
    },
  };
}

function objectsCommand(
  target: Extract<PropertyTarget, { type: 'objects' }>,
  edits: readonly PropertyEdit[],
): Command {
  const articleEdits = edits.filter((e) => isArticleKey(e.key));
  const objectEdits = edits.filter(
    (e) =>
      !isDeviceKey(e.key) && !isEntryKey(e.key) && !isArticleKey(e.key) && !isChannelKey(e.key),
  );
  const channelEdits = edits.filter((e) => isChannelKey(e.key));
  const deviceEdits = edits.filter((e) => isDeviceKey(e.key));
  const entryEdits = edits.filter((e) => isEntryKey(e.key));
  return {
    labelKey: 'commands.editProperties',
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const deviceIds = new Set<EntityId>();
      const entryIds = new Set<EntityId>();
      const channelIds = new Set<EntityId>();
      const articleOwners = new Map<string, ArticleOwnerRef>();
      for (const id of new Set(target.ids)) {
        let o = b.object(id);
        if (o === undefined) return failResult('unknownObject', { id });
        if (isLayerLocked(state, o.layerId)) return failResult('layerLocked', { id });
        for (const e of objectEdits) {
          const r = objectEdit(state, b, b.object(id) ?? o, e.key, e.value);
          if (!r.ok) return r;
          o = roundDeep(r.value);
          b.putObject(o);
        }
        if (deviceEdits.length > 0) {
          const deviceId = objectDeviceId(o);
          if (deviceId === null) {
            return failResult('notApplicable', { key: deviceEdits[0]?.key ?? '' });
          }
          deviceIds.add(deviceId);
        }
        if (articleEdits.length > 0) {
          const entries = entriesOf(o);
          const deviceId = objectDeviceId(o);
          const owner: ArticleOwnerRef | undefined =
            entries.length === 1
              ? { kind: 'stripEntry', id: entries[0] ?? '' }
              : deviceId === null
                ? undefined
                : { kind: 'device', id: deviceId };
          if (owner === undefined) {
            return failResult('notApplicable', { key: articleEdits[0]?.key ?? '' });
          }
          articleOwners.set(`${owner.kind}\u0000${owner.id}`, owner);
        }
        if (channelEdits.length > 0) {
          const channels =
            o.kind === 'symbol'
              ? [...new Set(Object.values(o.channelAssignments ?? {}).map((r) => r.channelId))]
              : [];
          if (channels.length !== 1) {
            return failResult('notApplicable', { key: channelEdits[0]?.key ?? '' });
          }
          for (const c of channels) channelIds.add(c);
        }
        if (entryEdits.length > 0) {
          const entries = entriesOf(o);
          if (entries.length !== 1) {
            return failResult('notApplicable', { key: entryEdits[0]?.key ?? '' });
          }
          for (const e of entries) entryIds.add(e);
        }
      }
      for (const owner of articleOwners.values()) {
        for (const e of articleEdits) {
          const r = articleEdit(b, owner, e.key, e.value);
          if (!r.ok) return r;
        }
      }
      for (const channelId of channelIds) {
        for (const e of channelEdits) {
          const r = channelEdit(b, channelId, e.key, e.value);
          if (!r.ok) return r;
        }
      }
      for (const entryId of entryIds) {
        for (const e of entryEdits) {
          const r = entryEdit(b, entryId, e.key, e.value);
          if (!r.ok) return r;
        }
      }
      if (deviceEdits.length > 0) {
        const structural = deviceEdits.some(
          (e) =>
            e.key === 'device.designation' ||
            e.key === 'device.functionNodeId' ||
            e.key === 'device.locationNodeId',
        );
        if (structural && deviceIds.size > 1) return failResult('multipleDevices');
        for (const id of deviceIds) {
          const r = applyDeviceEdits(state, b, id, deviceEdits, generateId);
          if (!r.ok) return r;
        }
      }
      // Leitungen: Wechsel auf `auto` routet neu; geänderte Lage/Richtung führt angehängte Leitungen nach
      const d = new WireDraft(b);
      for (const id of [...new Set(target.ids)].sort()) {
        const before = state.pageObjects.get(id);
        const after = b.object(id);
        if (before?.kind === 'wire' && after?.kind === 'wire' && before.routing !== 'auto') {
          if (after.routing === 'auto') b.putObject(rerouteInDraft(d, after));
        }
      }
      reconcileWires(d);
      return ok(b.build());
    },
  };
}
