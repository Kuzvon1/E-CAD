import { describe, expect, it } from 'vitest';
import type {
  ConnectionEndpoint,
  Device,
  DocumentState,
  EntityId,
  StripPinRef,
} from '../../src/index';
import {
  classifyTerminalSide,
  computeConnections,
  computeConnectivity,
  connectionEndpointKey,
  createDocumentState,
  formatDeviceDesignation,
  formatStripPinReference,
  naturalCompareDesignation,
} from '../../src/index';
import { buildGoldenTerminalCable } from '../../src/test-support/index';
import cableJson from '../fixtures/m5/foerderband.cable-plan.expected.json';
import terminalJson from '../fixtures/m5/foerderband.terminal-plan.expected.json';
import { def } from '../helpers';

/**
 * Abnahme T4-3 auf dem Beispielprojekt „Förderband“ und Gegenprobe mit den handgeschriebenen
 * Golden-Tabellen von T2: Aus den abgeleiteten Verbindungen und den Regeln (`classifyTerminalSide`,
 * Kabelseiten nach ADR 0030) entstehen genau die Ziele intern/extern des Klemmenplans und die Seiten A/B
 * des Kabelplans. Die Formatierung hier ist bewusst minimal (keine Berichtslogik, die gehört T9).
 */

const golden = buildGoldenTerminalCable();
const r = createDocumentState(golden.snapshot);
if (!r.ok) throw new Error(JSON.stringify(r.error));
const state: DocumentState = r.value;
const connectivity = computeConnectivity(state);
const model = computeConnections(state, connectivity);

const key = (e: ConnectionEndpoint): string => connectionEndpointKey(state, e);

function device(id: EntityId | null): Device | undefined {
  return id === null ? undefined : state.devices.get(id);
}

function stripRefOf(e: ConnectionEndpoint): StripPinRef | null {
  if (e.type === 'stripPin') return { entryId: e.entryId, level: e.level };
  if (e.type !== 'pin') return null;
  const o = state.pageObjects.get(e.pin.objectId);
  return o?.kind === 'symbol' ? (o.stripAssignments?.[e.pin.connectionId] ?? null) : null;
}

function deviceOf(e: ConnectionEndpoint): Device | undefined {
  if (e.type !== 'pin') return undefined;
  const o = state.pageObjects.get(e.pin.objectId);
  return o?.kind === 'symbol' ? device(o.deviceId) : undefined;
}

/** Ziel als Text relativ zur Struktur `relative` (Anschluss-, Klemmen- oder Potenzialreferenz). */
function targetText(e: ConnectionEndpoint, relative: Device): string {
  const relativeTo = {
    functionNodeId: relative.functionNodeId,
    locationNodeId: relative.locationNodeId,
  };
  const ref = stripRefOf(e);
  if (ref !== null) return formatStripPinReference(state, ref, { mode: 'differing', relativeTo });
  if (e.type === 'potential') return state.potentials.get(e.potentialId)?.name ?? '';
  if (e.type !== 'pin') return '';
  const o = state.pageObjects.get(e.pin.objectId);
  const d = deviceOf(e);
  if (o?.kind !== 'symbol' || d === undefined) return '';
  const def = state.projectSymbols.get(o.symbolId)?.definition;
  const name =
    o.connectionNames[e.pin.connectionId] ??
    def?.connections.find((c) => c.id === e.pin.connectionId)?.defaultName ??
    '';
  const designation = formatDeviceDesignation(d, state.structureNodes, {
    style: state.settings.designationStyle,
    mode: 'differing',
    relativeTo,
  });
  return `${designation}:${name}`;
}

const sameRef = (a: StripPinRef | null, b: StripPinRef): boolean =>
  a?.entryId === b.entryId && a.level === b.level;

const sortJoin = (xs: string[]): string => xs.sort(naturalCompareDesignation).join(', ');

describe('computeConnections – Beispielprojekt Förderband (T4-3)', () => {
  it('genau 44 Leitungsverbindungen und 1 Brückenverbindung, keine Meldungen', () => {
    const wires = model.connections.filter((c) => c.kind === 'wire');
    const bridges = model.connections.filter((c) => c.kind === 'bridge');
    expect(wires).toHaveLength(44);
    expect(bridges).toHaveLength(1);
    expect(model.connections.map((c) => c.index)).toEqual(model.connections.map((_, i) => i));
    expect(model.meshWireIds).toEqual([]);
    expect(model.danglingComponents).toEqual([]);
    expect(model.coreConflicts).toEqual([]);
    // Jede Leitung genau in einer Verbindung (keine Knoten im Beispielprojekt).
    const used = wires.flatMap((c) => c.wireIds).sort();
    expect(used).toEqual([...golden.ids.wires].sort());
    const b = def(bridges[0]);
    expect([key(b.from), key(b.to)]).toEqual(['=A1+S1-X3:1', '=A1+S1-X3:5.1']);
    expect(b.wireIds).toEqual([]);
    expect(b.cableCoreId).toBeNull();
    // Brücke liegt im 24V-Netz.
    expect(connectivity.nets[b.netIndex]?.name).toBe('24V');
  });

  it('Richtung: kleinerer Schlüssel ist „von“, Potenzialverbinder immer „nach“', () => {
    for (const c of model.connections) {
      expect(c.from.type === 'potential' || c.from.type === 'open').toBe(false);
      if (c.to.type === 'pin' || c.to.type === 'stripPin') {
        expect(naturalCompareDesignation(key(c.from), key(c.to))).toBeLessThanOrEqual(0);
      }
    }
    // Leitung 39 ist von -X10:4 nach -X3:6 gezeichnet; „von“ ist der kleinere Schlüssel.
    const w39 = model.connections.find((c) => c.wireIds[0] === golden.ids.wires[38]);
    expect(w39 && [key(w39.from), key(w39.to)]).toEqual(['=A1+M1-X10:4', '=A1+S1-X3:6']);
  });

  it('Attribute: eigene Leitungsattribute, sonst aus der Ader', () => {
    const byWire = (n: number) =>
      model.connections.find((c) => c.wireIds[0] === golden.ids.wires[n - 1]);
    expect(byWire(1)).toMatchObject({ color: 'BK', crossSection: 2_500, cableCoreId: null });
    expect(byWire(22)).toMatchObject({ color: 'BK', crossSection: 1_500 });
    expect(byWire(25)).toMatchObject({ color: 'GNYE', crossSection: 1_500 });
    expect(byWire(37)).toMatchObject({ color: 'BN', crossSection: 340 });
    expect(byWire(28)).toMatchObject({ color: null, crossSection: null, number: '' });
  });

  it('Klemmenplan-Lesarten (T2): Ziele intern/extern, Ader extern, Brücke je Klemme und Ebene', () => {
    const header = terminalJson.header;
    const col = (h: string): number => header.indexOf(h);
    let checked = 0;
    for (const row of terminalJson.rows) {
      const art = row[col('Art')];
      if (art !== 'Klemme' && art !== 'Pin') continue;
      const stripDesignation = row[col('Klemmenleiste')];
      const name = row[col('Klemme')];
      const level = Number(row[col('Ebene')]);
      const strip = [...state.terminalStrips.values()].find((s) => {
        const d = device(s.deviceId);
        return (
          d !== undefined &&
          formatDeviceDesignation(d, state.structureNodes, {
            style: state.settings.designationStyle,
            mode: 'full',
          }) === stripDesignation
        );
      });
      if (strip === undefined) throw new Error(String(stripDesignation));
      const stripDevice = def(device(strip.deviceId));
      const entryId = state.getStripEntryIds(strip.id).find((id) => {
        const e = state.stripEntries.get(id);
        return e !== undefined && e.kind !== 'accessory' && e.name === name;
      });
      if (entryId === undefined) throw new Error(`${String(stripDesignation)}:${String(name)}`);
      const ref = { entryId, level };
      const internal: string[] = [];
      const external: string[] = [];
      const cables: string[] = [];
      const cores: string[] = [];
      let bridged = false;
      for (const i of model.connectionsOfStripPin(entryId, level)) {
        const c = def(model.connections[i]);
        if (c.kind === 'bridge') {
          bridged = true;
          continue;
        }
        const target = sameRef(stripRefOf(c.from), ref) ? c.to : c.from;
        const side = classifyTerminalSide({
          stripLocationNodeId: stripDevice.locationNodeId,
          targetLocationNodeId:
            target.type === 'pin' ? (deviceOf(target)?.locationNodeId ?? null) : undefined,
          viaCableCore: c.cableCoreId !== null,
        });
        const text = targetText(target, stripDevice);
        if (side === 'internal') {
          internal.push(text);
        } else {
          external.push(text);
          const core = c.cableCoreId === null ? undefined : state.cableCores.get(c.cableCoreId);
          const cable = core === undefined ? undefined : state.cables.get(core.cableId);
          const cableDevice = cable === undefined ? undefined : device(cable.deviceId);
          if (core !== undefined && cableDevice !== undefined) {
            cores.push(core.designation);
            cables.push(
              formatDeviceDesignation(cableDevice, state.structureNodes, {
                style: state.settings.designationStyle,
                mode: 'differing',
                relativeTo: {
                  functionNodeId: stripDevice.functionNodeId,
                  locationNodeId: stripDevice.locationNodeId,
                },
              }),
            );
          }
        }
      }
      const where = `${String(stripDesignation)}:${String(name)}.${String(level)}`;
      expect(sortJoin(internal), where).toBe(row[col('Ziel intern')]);
      expect(sortJoin(external), where).toBe(row[col('Ziel extern')]);
      expect(cables.join(', '), where).toBe(row[col('Kabel extern')]);
      expect(cores.join(', '), where).toBe(row[col('Ader extern')]);
      expect(bridged ? 'B1' : '', where).toBe(row[col('Brücke')]);
      checked++;
    }
    expect(checked).toBe(21);
  });

  it('Kabelplan-Lesarten (T2): Seite A/B je Ader, Reserve ohne Verbindung', () => {
    const header = cableJson.header;
    const col = (h: string): number => header.indexOf(h);
    let checked = 0;
    for (const row of cableJson.rows) {
      const designation = row[col('Ader')];
      if (designation === '') continue; // Warnzeile
      const cable = [...state.cables.values()].find((c) => {
        const d = device(c.deviceId);
        return (
          d !== undefined &&
          formatDeviceDesignation(d, state.structureNodes, {
            style: state.settings.designationStyle,
            mode: 'full',
          }) === row[col('Kabel')]
        );
      });
      if (cable === undefined) throw new Error(String(row[0]));
      const cableDevice = def(device(cable.deviceId));
      const coreId = state
        .getCableCoreIds(cable.id)
        .find((id) => state.cableCores.get(id)?.designation === designation);
      if (coreId === undefined) throw new Error(String(designation));
      const list = model.connectionsOfCore(coreId);
      const where = `${String(row[0])} ${String(designation)}`;
      if (row[col('Seite A')] === '') {
        expect(list, where).toEqual([]);
        checked++;
        continue;
      }
      expect(list, where).toHaveLength(1);
      const c = def(model.connections[list[0] ?? -1]);
      // ADR 0030: Seite A = Ende am Ort des Kabels (genau eines), sonst Leistenende, sonst kleinerer Schlüssel.
      const atCableLocation = (e: ConnectionEndpoint) =>
        deviceOf(e)?.locationNodeId === cableDevice.locationNodeId;
      const ends = [c.from, c.to];
      let a = ends.filter(atCableLocation);
      if (a.length !== 1) a = ends.filter((e) => stripRefOf(e) !== null);
      const sideA = a.length === 1 ? def(a[0]) : c.from;
      const sideB = sideA === c.from ? c.to : c.from;
      expect(targetText(sideA, cableDevice), where).toBe(row[col('Seite A')]);
      expect(targetText(sideB, cableDevice), where).toBe(row[col('Seite B')]);
      checked++;
    }
    expect(checked).toBe(12);
  });

  it('deterministisch: zweite Berechnung gleich', () => {
    const again = computeConnections(state, computeConnectivity(state));
    expect(JSON.stringify(again.connections)).toBe(JSON.stringify(model.connections));
  });
});
