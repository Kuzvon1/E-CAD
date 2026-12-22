import { describe, expect, it } from 'vitest';
import {
  computeConnectivity,
  computePlcAssignments,
  createDocumentState,
  formatPlcAddress,
} from '../../src/index';
import { buildGoldenPlc } from '../../src/test-support/index';
import golden from '../fixtures/m7/foerderband.plc-assignment.expected.json';
import { def, must } from '../helpers';

/** Abnahme T4-1: Fixture „Förderband mit SPS“ = Tabelle „Erwartete Belegung“ (docs/plans/M7.md). */
const { snapshot, ids } = buildGoldenPlc();
const state = must(createDocumentState(snapshot));
const model = computePlcAssignments(state, computeConnectivity(state));

const of = (key: string) => def(model.channels.get(ids.channels[key] ?? ''));
const deviceId = (code: string): string => def(ids.devices[code]);

describe('computePlcAssignments: Beispielprojekt', () => {
  it('Baugruppen in Berichtsreihenfolge, keine Adresskonflikte', () => {
    expect(model.moduleIds).toEqual(['A1', 'A2', 'A3', 'A4', 'A5'].map((c) => ids.modules[c]));
    expect(model.channels.size).toBe(22);
    expect(model.addressConflicts).toEqual([]);
  });

  it('belegte Kanäle nennen Feldgerät, Text und Adresse der Tabelle', () => {
    const expected = [
      ['A2:0', 'E0.0', 'B1', 'Näherungsschalter'],
      ['A2:1', 'E0.1', 'S3', 'Taster Quittieren'],
      ['A3:0', 'A0.0', 'P2', 'Störung'],
      ['A3:1', 'A0.1', 'K2', 'Folgeband freigeben'],
      ['A4:0', 'EW64', 'B2', 'Bandlast'],
    ] as const;
    for (const [key, address, device, text] of expected) {
      const a = of(key);
      const channel = def(state.plcChannels.get(a.channelId));
      expect(formatPlcAddress(channel.signalType, channel.address, 'german'), key).toBe(address);
      expect(a.status, key).toBe('connected');
      expect(
        a.fieldDevices.map((d) => d.deviceId),
        key,
      ).toEqual([deviceId(device)]);
      expect(a.mismatchedDevices, key).toEqual([]);
      expect(a.effectiveComment, key).toBe(text);
    }
    // -K1:23/24 wird nur durchlaufen: die Spule liegt einen Schritt weiter.
    expect(of('A3:1').fieldDevices[0]?.hops).toBe(1);
    expect(of('A2:0').fieldDevices[0]?.hops).toBe(0);
  });

  it('alle übrigen 17 Kanäle sind Reserve', () => {
    const reserve = [...model.channels.values()].filter((a) => a.status === 'reserve');
    expect(reserve).toHaveLength(17);
    for (const a of reserve) {
      expect(a.representations).toEqual([]);
      expect(a.fieldDevices).toEqual([]);
      expect(a.effectiveComment).toBe('');
    }
  });

  it('stimmt mit der handgeschriebenen Belegungsliste überein (Kanal, Text, Bemerkung)', () => {
    const rows = model.moduleIds.flatMap((m) =>
      state.getPlcChannelIds(m).map((id) => {
        const a = def(model.channels.get(id));
        return [
          def(state.plcChannels.get(id)).name,
          a.effectiveComment,
          a.status === 'reserve' ? 'Reserve' : '',
        ];
      }),
    );
    expect(rows).toEqual(golden.rows.map((r) => [r[1], r[8], r[10]]));
  });

  it('nennt anliegende Versorgungspotenziale', () => {
    const name = (id: string): string => def(state.potentials.get(id)).name;
    expect(of('A2:1').supplyPotentialIds.map(name)).toEqual(['24V']);
  });
});
