import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, PlcExchangeModel } from '../../src/index';
import {
  buildPlcExchange,
  buildPlcExchangeInfo,
  computeConnectivity,
  computePlcAssignments,
  createDocumentState,
  exportPlcExchange,
  validatePlcExchange,
} from '../../src/index';
import { buildGoldenPlc } from '../../src/test-support/index';
import golden from '../fixtures/m7/foerderband.plc-exchange.expected.json';
import { def, must } from '../helpers';

const { snapshot, ids } = buildGoldenPlc();
const state = must(createDocumentState(snapshot));

const stateOf = (patch: (s: DocumentSnapshot) => DocumentSnapshot) =>
  must(createDocumentState(patch(snapshot)));

describe('buildPlcExchange', () => {
  it('ergibt für das Beispielprojekt das handgeschriebene Austauschmodell', () => {
    const model = buildPlcExchange(state);
    expect(model).toEqual(golden as PlcExchangeModel);
    expect(validatePlcExchange(model).ok).toBe(true);
    expect(must(exportPlcExchange(state))).toEqual(model);
  });

  it('nennt leere Stationen an ihrer Namensposition und Baugruppen ohne Station zuletzt', () => {
    const next = stateOf((s) => ({
      ...s,
      plcStations: [
        ...s.plcStations,
        {
          id: 'aaaaaaaa-0000-4000-8000-000000000001',
          name: 'Alt',
          description: '',
          controllerId: null,
        },
      ],
      plcModules: s.plcModules.map((m) =>
        m.id === ids.modules['A5'] ? { ...m, stationId: null } : m,
      ),
    }));
    expect(buildPlcExchange(next).stations.map((s) => [s.name, s.modules.length])).toEqual([
      ['Alt', 0],
      ['SPS1', 4],
      ['Feld1', 0],
      ['', 1],
    ]);
  });

  it('Export: Baugruppe ohne Produktkennzeichen ist ein verständlicher Fehler', () => {
    const module = def(state.plcModules.get(ids.modules['A5'] ?? ''));
    const next = stateOf((s) => ({
      ...s,
      devices: s.devices.map((d) => (d.id === module.deviceId ? { ...d, productCode: '' } : d)),
    }));
    const r = exportPlcExchange(next);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('VALIDATION_FAILED');
    expect(r.error.params).toEqual({
      reason: 'missingProductCode',
      count: 1,
      device: 'Eingänge Antrieb',
    });
  });

  it('Informationsspalten: Betriebsmittel und Seite/Pfad wie in der Belegungsliste', () => {
    const info = buildPlcExchangeInfo(
      state,
      computePlcAssignments(state, computeConnectivity(state)),
    );
    expect(info['=A1+S1-A2|0']).toEqual({ fieldDevices: '+M1-B1', path: '/3.1' });
    expect(info['=A1+S1-A3|0']).toEqual({ fieldDevices: '-P2', path: '/3.3' });
    expect(info['=A1+S1-A4|0']).toEqual({ fieldDevices: '+M1-B2', path: '/3.5' });
    expect(info['=A1+S1-A2|2']).toEqual({ fieldDevices: '', path: '' });
  });
});
