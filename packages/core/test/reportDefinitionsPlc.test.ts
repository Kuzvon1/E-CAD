import { describe, expect, it } from 'vitest';
import {
  createDocumentState,
  reportDefinitionCommandFactories as R,
  type DocumentSnapshot,
} from '../src/index';
import {
  buildEmptySnapshot,
  buildGoldenCabinetDocument,
  buildGoldenPlcDocument,
  createSequentialIdGenerator,
} from '../src/test-support/index';
import { must } from './helpers';

/** M7 T6: „Standardberichte anlegen“ ergänzt die SPS-Berichte nur bei passenden Daten. */
function createdKinds(snapshot: DocumentSnapshot): string[] {
  const state = must(createDocumentState(snapshot));
  const cs = must(
    R.createDefaultDefinitions().prepare({
      state,
      generateId: createSequentialIdGenerator('plc-defaults'),
    }),
  );
  return cs.changes.flatMap((c) =>
    c.kind === 'reportDefinition' && c.after !== null ? [c.after.reportKind] : [],
  );
}

const m6Back = ['deviceList', 'billOfMaterials', 'terminalPlan', 'cablePlan', 'connectionList'];
const m6 = ['coverSheet', 'tableOfContents', ...m6Back];

describe('createDefaultDefinitions mit SPS', () => {
  it('Baugruppen und Netzwerk: drei SPS-Berichte hinten angehängt', () => {
    expect(createdKinds(buildGoldenPlcDocument())).toEqual([
      ...m6,
      'plcAssignmentList',
      'plcAddressOverview',
      'busNodeList',
    ]);
  });

  it('ohne Netzwerk keine Busteilnehmer', () => {
    const snapshot = { ...buildGoldenPlcDocument(), busNetworks: [], busNodes: [] };
    expect(createdKinds(snapshot)).toEqual([...m6, 'plcAssignmentList', 'plcAddressOverview']);
  });

  it('ohne Baugruppen und Netzwerk: Reihe wie in M6', () => {
    expect(createdKinds(buildEmptySnapshot())).toEqual(m6);
  });
});

describe('createDefaultDefinitions mit Schaltschrank (M8)', () => {
  it('Verdrahtungs- und Beschriftungsliste hinten angehängt, keine Kanalbelegung', () => {
    expect(createdKinds(buildGoldenCabinetDocument())).toEqual([
      ...m6,
      'plcAssignmentList',
      'plcAddressOverview',
      'busNodeList',
      'cabinetWiringList',
      'cabinetLabelList',
    ]);
  });
});
