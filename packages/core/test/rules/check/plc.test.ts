import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, PageObject, RuleCode, RuleMessage } from '../../../src/index';
import {
  computeConnectivity,
  createDeviceDesignationFormatter,
  createDocumentState,
  runRuleCheck,
} from '../../../src/index';
import { buildGoldenPlc } from '../../../src/test-support/index';
import { def, must } from '../../helpers';
import { plainParams } from './helpers';

/** Regeln `plc.*` auf dem Beispielprojekt „Förderband mit SPS“: je Regel ein positiver und ein negativer Fall. */
const { snapshot, ids } = buildGoldenPlc();
type Snap = DocumentSnapshot;

const channelId = (key: string): string => def(ids.channels[key]);
const moduleId = (code: string): string => def(ids.modules[code]);
const wireId = (nr: number): string => def(ids.wires[nr - 45]);

const channel =
  (key: string, patch: object) =>
  (s: Snap): Snap => ({
    ...s,
    plcChannels: s.plcChannels.map((c) => (c.id === channelId(key) ? { ...c, ...patch } : c)),
  });
const module =
  (code: string, patch: object) =>
  (s: Snap): Snap => ({
    ...s,
    plcModules: s.plcModules.map((m) => (m.id === moduleId(code) ? { ...m, ...patch } : m)),
  });
const withoutObjects =
  (...remove: readonly string[]) =>
  (s: Snap): Snap => ({
    ...s,
    pageObjects: s.pageObjects.filter((o) => !remove.includes(o.id)),
  });
const objects =
  (change: (o: PageObject) => PageObject) =>
  (s: Snap): Snap => ({ ...s, pageObjects: s.pageObjects.map(change) });

/** Darstellung eines Kanals. */
const viewOf = (key: string): string =>
  def(
    snapshot.pageObjects.find(
      (o) =>
        o.kind === 'symbol' &&
        Object.values(o.channelAssignments ?? {}).some((r) => r.channelId === channelId(key)),
    ),
  ).id;

function messages(...patches: readonly ((s: Snap) => Snap)[]): readonly RuleMessage[] {
  const state = must(createDocumentState(patches.reduce((s, p) => p(s), snapshot)));
  const report = runRuleCheck({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  });
  return report.messages
    .filter((m) => m.code.startsWith('plc.'))
    .map((m) => ({ ...m, params: plainParams(m.params) }));
}
const of = (list: readonly RuleMessage[], code: RuleCode): readonly RuleMessage[] =>
  list.filter((m) => m.code === code);

describe('Regeln plc.*', () => {
  it('das Beispielprojekt meldet keinen Befund (negativ für alle neun Regeln)', () => {
    expect(messages()).toEqual([]);
  });

  describe('plc.duplicateAddress', () => {
    it('gleiche Bitadresse', () => {
      const found = of(
        messages(channel('A2:2', { address: { byte: 0, bit: 0 } })),
        'plc.duplicateAddress',
      );
      expect(found.map((m) => m.params)).toEqual([
        { number: 'E0.0', devices: '=A1+S1-A2:0, =A1+S1-A2:2' },
      ]);
      expect(found[0]?.severity).toBe('error');
    });

    it('Bit im Wort eines Analogkanals', () => {
      const found = messages(channel('A2:5', { address: { byte: 65, bit: 3 } }));
      expect(of(found, 'plc.duplicateAddress').map((m) => m.params['number'])).toEqual(['E65.3']);
    });

    it('dezentrale Station teilt den Adressraum ihrer Steuerung', () => {
      const found = messages(channel('A5:0', { address: { byte: 0, bit: 0 } }));
      expect(of(found, 'plc.duplicateAddress')).toHaveLength(1);
    });

    it('zweite Steuerung darf dieselbe Adresse benutzen', () => {
      const independent = (s: Snap): Snap => ({
        ...s,
        plcStations: s.plcStations.map((x) => ({ ...x, controllerId: null })),
      });
      expect(messages(independent, channel('A5:0', { address: { byte: 0, bit: 0 } }))).toEqual([]);
    });

    it('Ein- und Ausgang sind getrennte Bereiche', () => {
      // A2:0 und A3:0 liegen beide auf 0.0.
      expect(of(messages(), 'plc.duplicateAddress')).toEqual([]);
    });
  });

  it('plc.channelUsedTwice: zweite verdrahtete Darstellung; unverdrahtet zählt nicht', () => {
    const original = def(snapshot.pageObjects.find((o) => o.id === viewOf('A2:0')));
    if (original.kind !== 'symbol') throw new Error('not a symbol');
    const copy = {
      ...original,
      id: 'aaaaaaaa-0000-4000-8000-000000000002',
      position: { x: 34_000, y: 16_000 },
    };
    const add = (s: Snap): Snap => ({ ...s, pageObjects: [...s.pageObjects, copy] });
    expect(of(messages(add), 'plc.channelUsedTwice')).toEqual([]);
    const wire = def(snapshot.pageObjects.find((o) => o.id === wireId(45)));
    if (wire.kind !== 'wire') throw new Error('not a wire');
    const second = (s: Snap): Snap => ({
      ...s,
      pageObjects: [
        ...s.pageObjects,
        copy,
        {
          ...wire,
          id: 'aaaaaaaa-0000-4000-8000-000000000003',
          from: { type: 'connection', objectId: copy.id, connectionId: 'c1' },
          to: { type: 'connection', objectId: original.id, connectionId: 'c1' },
        },
      ],
    });
    const found = of(messages(second), 'plc.channelUsedTwice');
    expect(found.map((m) => m.params)).toEqual([{ name: '=A1+S1-A2:0', count: 2 }]);
    expect(found[0]?.targets).toHaveLength(2);
    // Derselbe Kanalanschluss an zwei Darstellungen ist keine doppelte Anschlussbezeichnung.
    const state = must(createDocumentState(second(snapshot)));
    const all = runRuleCheck({
      state,
      connectivity: computeConnectivity(state),
      formatDevice: createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    });
    expect(all.messages.filter((m) => m.code === 'device.duplicateConnectionName')).toEqual([]);
  });

  it('plc.typeMismatch: Taster an einem Analogeingang', () => {
    // Die Eingangskarte A2 wird zur Analogkarte umgedeutet: ihre Symbole bleiben, die Kanäle sind analog.
    const toAnalog = (s: Snap): Snap => ({
      ...s,
      projectSymbols: s.projectSymbols.map((p) =>
        p.definition.key === 'plc.di'
          ? { ...p, definition: { ...p.definition, functionKind: 'plcAnalogInput' } }
          : p,
      ),
      plcChannels: s.plcChannels.map((c) =>
        c.moduleId === moduleId('A2')
          ? { ...c, signalType: 'analogInput', address: null, signal: '' }
          : c,
      ),
    });
    const found = of(messages(toAnalog), 'plc.typeMismatch');
    expect(found.map((m) => m.params)).toContainEqual({
      name: '=A1+S1-A2:1',
      devices: '=A1+B1-S3',
    });
  });

  it('plc.voltageMismatch: 24 V DC gegen 230 V AC; unlesbare Angaben schweigen', () => {
    const found = of(messages(channel('A2:1', { signal: '230 V AC' })), 'plc.voltageMismatch');
    expect(found.map((m) => m.params)).toEqual([
      { name: '=A1+S1-A2:1', potentials: '24V', description: '230 V AC' },
    ]);
    expect(messages(channel('A2:1', { signal: '24 V DC, potenzialgetrennt' }))).toEqual([]);
  });

  it('plc.channelWithoutAddress: nur verdrahtete Kanäle', () => {
    const found = messages(channel('A2:0', { address: null }), channel('A2:7', { address: null }));
    expect(found.map((m) => [m.code, m.params])).toEqual([
      ['plc.channelWithoutAddress', { name: '=A1+S1-A2:0' }],
    ]);
  });

  it('plc.channelWithoutDevice: Leitung zum Gerät fehlt, Kanal bleibt verdrahtet', () => {
    // Ohne den Taster: eine Leitung führt direkt vom Potenzialverbinder zum Kanal.
    const supply = def(snapshot.pageObjects.find((o) => o.id === wireId(46)));
    if (supply.kind !== 'wire') throw new Error('not a wire');
    const found = messages(
      objects((o) => (o.kind === 'wire' && o.id === wireId(47) ? { ...o, from: supply.from } : o)),
      withoutObjects(supply.id),
    );
    expect(found.map((m) => [m.code, m.params])).toEqual([
      ['plc.channelWithoutDevice', { name: '=A1+S1-A2:1' }],
    ]);
  });

  it('plc.symbolNotAssigned: SPS-Symbol ohne Kanal', () => {
    const view = viewOf('A3:1');
    const found = of(
      messages(
        objects((o) => {
          if (o.id !== view || o.kind !== 'symbol') return o;
          const loose = { ...o };
          delete (loose as { channelAssignments?: unknown }).channelAssignments;
          return loose;
        }),
      ),
      'plc.symbolNotAssigned',
    );
    expect(found.map((m) => m.params)).toEqual([{ device: '=A1+S1-A3' }]);
    expect(found[0]?.targets).toMatchObject([{ type: 'object', objectId: view }]);
  });

  it('plc.duplicateSlot: zwei Baugruppen auf einem Steckplatz; anderes Rack ist frei', () => {
    const found = messages(module('A3', { slot: 2 }));
    expect(found.map((m) => [m.code, m.params])).toEqual([
      ['plc.duplicateSlot', { devices: '=A1+S1-A2, =A1+S1-A3', number: '0/2' }],
    ]);
    expect(messages(module('A3', { slot: 2, rack: 1 }))).toEqual([]);
  });

  it('plc.duplicateNodeAddress: gleiche Adresse; leere Adressen zählen nicht', () => {
    const address =
      (value: string) =>
      (s: Snap): Snap => ({ ...s, busNodes: s.busNodes.map((n) => ({ ...n, address: value })) });
    expect(messages(address('5')).map((m) => [m.code, m.params])).toEqual([
      [
        'plc.duplicateNodeAddress',
        { net: 'Feldbus1', number: '5', devices: '=A1+M1-A5, =A1+S1-A1' },
      ],
    ]);
    expect(messages(address(''))).toEqual([]);
  });

  it('jeder Befund hat Ziele und stabilen Schlüssel', () => {
    for (const m of messages(channel('A2:2', { address: { byte: 0, bit: 0 } }))) {
      expect(m.targets.length).toBeGreaterThan(0);
      expect(m.key.startsWith(`${m.code}|`)).toBe(true);
    }
  });
});
