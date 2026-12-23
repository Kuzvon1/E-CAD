import type { Device } from '../../contracts/device';
import type { EntityId } from '../../contracts/document';
import { PlcSignalTypeInfo, type PlcChannelAssignment } from '../../contracts/plc';
import type { RuleTarget } from '../../contracts/ruleCheck';
import { formatPlcAddress } from '../../plc/address';
import { resolvePlcSlots } from '../../plc/slots';
import { parseNominalVoltage } from '../../plc/voltage';
import { type CheckContext, type Finding, devicePageIds, objectTarget } from './context';

/**
 * Regeln `plc.*` (M7, ADR 0041). Ziele: die Darstellungen der betroffenen Kanäle, sonst das Betriebsmittel der
 * Baugruppe. Meldungen benennen Kanäle als `=A1+S1-A2:0`.
 */

interface Located {
  readonly targets: readonly RuleTarget[];
  /** Fehlt, wenn das Betriebsmittel nirgends dargestellt ist (projektweiter Befund). */
  readonly pageIds?: readonly EntityId[];
}

/** Darstellungen der Kanäle; ohne Darstellung die Betriebsmittel der Baugruppen. */
function locate(ctx: CheckContext, channels: readonly PlcChannelAssignment[]): Located {
  const targets: RuleTarget[] = [];
  const pageIds = new Set<EntityId>();
  let projectWide = false;
  for (const a of channels) {
    for (const r of a.representations) {
      targets.push(objectTarget({ id: r.objectId, pageId: r.pageId }));
      pageIds.add(r.pageId);
    }
    if (a.representations.length > 0) continue;
    const module = ctx.state.plcModules.get(a.moduleId);
    if (module === undefined) continue;
    targets.push({ type: 'device', deviceId: module.deviceId });
    const pages = devicePageIds(ctx, module.deviceId);
    if (pages.length === 0) projectWide = true;
    for (const p of pages) pageIds.add(p);
  }
  return projectWide ? { targets } : { targets, pageIds: [...pageIds] };
}

function deviceName(ctx: CheckContext, deviceId: EntityId): string {
  const d: Device | undefined = ctx.state.devices.get(deviceId);
  return d === undefined ? '' : ctx.deviceDesignation(d);
}

function channelName(ctx: CheckContext, a: PlcChannelAssignment): string {
  const module = ctx.state.plcModules.get(a.moduleId);
  const name = ctx.state.plcChannels.get(a.channelId)?.name ?? '';
  return module === undefined ? name : `${deviceName(ctx, module.deviceId)}:${name}`;
}

/** Befund je Kanal, für den `params` etwas liefert. */
function perChannel(
  ctx: CheckContext,
  params: (a: PlcChannelAssignment, name: string) => Finding['params'] | null,
): Finding[] {
  if (ctx.state.plcChannels.size === 0) return [];
  const out: Finding[] = [];
  for (const a of ctx.plcAssignments().channels.values()) {
    const p = params(a, channelName(ctx, a));
    if (p !== null) out.push({ params: p, ...locate(ctx, [a]) });
  }
  return out;
}

export function checkPlcDuplicateAddress(ctx: CheckContext): Finding[] {
  if (ctx.state.plcChannels.size === 0) return [];
  const model = ctx.plcAssignments();
  return model.addressConflicts.flatMap((conflict) => {
    const pair = conflict.channelIds.flatMap((id) => model.channels.get(id) ?? []);
    // Gemeldet wird die Adresse des Bitkanals, wenn er in einem Wort liegt.
    const channels = pair.flatMap((a) => ctx.state.plcChannels.get(a.channelId) ?? []);
    const shown = [...channels].sort(
      (a, b) => PlcSignalTypeInfo[a.signalType].bits - PlcSignalTypeInfo[b.signalType].bits,
    )[0];
    if (shown === undefined) return [];
    return [
      {
        params: {
          number: formatPlcAddress(
            shown.signalType,
            shown.address,
            ctx.state.settings.plc.addressStyle,
          ),
          devices: pair.map((a) => channelName(ctx, a)).join(', '),
        },
        ...locate(ctx, pair),
      },
    ];
  });
}

export function checkPlcChannelUsedTwice(ctx: CheckContext): Finding[] {
  return perChannel(ctx, (a, name) => {
    const count = a.representations.filter((r) => r.connected).length;
    return count > 1 ? { name, count } : null;
  });
}

export function checkPlcTypeMismatch(ctx: CheckContext): Finding[] {
  return perChannel(ctx, (a, name) =>
    a.status === 'connected' && a.mismatchedDevices.length > 0
      ? { name, devices: a.mismatchedDevices.map((d) => deviceName(ctx, d.deviceId)).join(', ') }
      : null,
  );
}

export function checkPlcVoltageMismatch(ctx: CheckContext): Finding[] {
  if (ctx.state.plcChannels.size === 0) return [];
  const out: Finding[] = [];
  for (const a of ctx.plcAssignments().channels.values()) {
    const signal = ctx.state.plcChannels.get(a.channelId)?.signal ?? '';
    const rated = parseNominalVoltage(signal);
    if (rated === null) continue;
    const differing = a.supplyPotentialIds.filter((id) => {
      const applied = parseNominalVoltage(ctx.state.potentials.get(id)?.voltage ?? '');
      return (
        applied !== null && (applied.volts !== rated.volts || applied.current !== rated.current)
      );
    });
    if (differing.length === 0) continue;
    out.push({
      params: {
        name: channelName(ctx, a),
        description: signal,
        potentials: ctx.potentialNames(differing).join(', '),
      },
      // Die anliegende Spannung selbst, auch wenn der Potenzialname bleibt.
      facts: differing.map((id) => ctx.state.potentials.get(id)?.voltage ?? '').sort(),
      ...locate(ctx, [a]),
    });
  }
  return out;
}

export function checkPlcChannelWithoutAddress(ctx: CheckContext): Finding[] {
  return perChannel(ctx, (a, name) =>
    a.status === 'connected' && ctx.state.plcChannels.get(a.channelId)?.address === null
      ? { name }
      : null,
  );
}

export function checkPlcChannelWithoutDevice(ctx: CheckContext): Finding[] {
  return perChannel(ctx, (a, name) =>
    a.status === 'connected' && a.fieldDevices.length === 0 && a.mismatchedDevices.length === 0
      ? { name }
      : null,
  );
}

export function checkPlcSymbolNotAssigned(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const symbol of ctx.state.projectSymbols.values()) {
    if (resolvePlcSlots(symbol.definition).length === 0) continue;
    for (const id of ctx.state.getSymbolUsage(symbol.id)) {
      const o = ctx.state.pageObjects.get(id);
      if (o?.kind !== 'symbol' || o.channelAssignments !== undefined) continue;
      out.push({
        params: { device: ctx.instanceDesignation(o) },
        targets: [objectTarget(o)],
        pageIds: [o.pageId],
      });
    }
  }
  return out;
}

export function checkPlcDuplicateSlot(ctx: CheckContext): Finding[] {
  const bySlot = new Map<string, EntityId[]>();
  for (const m of ctx.state.plcModules.values()) {
    if (m.stationId === null) continue;
    const key = `${m.stationId}|${String(m.rack)}|${String(m.slot)}`;
    const list = bySlot.get(key);
    if (list === undefined) bySlot.set(key, [m.deviceId]);
    else list.push(m.deviceId);
  }
  const out: Finding[] = [];
  for (const [key, deviceIds] of bySlot) {
    if (deviceIds.length < 2) continue;
    const sorted = [...deviceIds].sort((a, b) =>
      ctx.naturalCompare(deviceName(ctx, a), deviceName(ctx, b)),
    );
    const [, rack = '', slot = ''] = key.split('|');
    out.push({
      params: {
        devices: sorted.map((id) => deviceName(ctx, id)).join(', '),
        number: `${rack}/${slot}`,
      },
      ...locateDevices(ctx, sorted),
    });
  }
  return out;
}

export function checkPlcDuplicateNodeAddress(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const network of ctx.state.busNetworks.values()) {
    const byAddress = new Map<string, EntityId[]>();
    for (const id of ctx.state.getBusNodeIds(network.id)) {
      const node = ctx.state.busNodes.get(id);
      if (node === undefined || node.address === '') continue;
      const list = byAddress.get(node.address);
      if (list === undefined) byAddress.set(node.address, [node.deviceId]);
      else list.push(node.deviceId);
    }
    for (const [address, deviceIds] of byAddress) {
      if (deviceIds.length < 2) continue;
      const sorted = [...deviceIds].sort((a, b) =>
        ctx.naturalCompare(deviceName(ctx, a), deviceName(ctx, b)),
      );
      out.push({
        params: {
          net: network.name,
          number: address,
          devices: sorted.map((id) => deviceName(ctx, id)).join(', '),
        },
        ...locateDevices(ctx, sorted),
      });
    }
  }
  return out;
}

/** Betriebsmittel als Ziele; Seiten ihrer Darstellungen, projektweit, wenn eines keine hat. */
function locateDevices(ctx: CheckContext, deviceIds: readonly EntityId[]): Located {
  const targets = deviceIds.map((deviceId): RuleTarget => ({ type: 'device', deviceId }));
  const pageIds = new Set<EntityId>();
  for (const id of deviceIds) {
    const pages = devicePageIds(ctx, id);
    if (pages.length === 0) return { targets };
    for (const p of pages) pageIds.add(p);
  }
  return { targets, pageIds: [...pageIds] };
}
