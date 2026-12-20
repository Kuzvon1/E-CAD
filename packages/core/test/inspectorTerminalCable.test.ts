import { describe, expect, it } from 'vitest';
import type { DocumentState, PropertyField, PropertyTarget } from '../src/index';
import {
  buildPropertySheet,
  createPropertyEditCommand,
  createStateDesignationFormatter,
} from '../src/index';
import { def, must } from './helpers';
import {
  cableId,
  entryByName,
  roundtrip,
  stripId,
  symbolInstances,
  tcEditor,
  wireNo,
} from './terminalsHelpers';

function sheet(state: DocumentState, target: PropertyTarget) {
  return buildPropertySheet(state, target, {
    formatDesignation: createStateDesignationFormatter(state),
  });
}

function fields(state: DocumentState, target: PropertyTarget): Map<string, PropertyField> {
  return new Map(
    sheet(state, target).groups.flatMap((g) => g.fields.map((f) => [f.key, f] as const)),
  );
}

function repOf(state: DocumentState, strip: string, name: string) {
  const entry = entryByName(state, stripId(strip as 'X1'), name);
  return def(
    symbolInstances(state).find((o) =>
      Object.values(o.stripAssignments ?? {}).some((r) => r.entryId === entry.id),
    ),
  );
}

describe('Eigenschaftenfenster für Klemmen und Kabel', () => {
  it('Klemmendarstellung: Klemmengruppe mit Name, Typ, Ebenen, Bemerkung', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const rep = repOf(s, 'X1', '1');
    const f = fields(s, { type: 'objects', ids: [rep.id] });
    expect(f.get('strip.entries')?.value).toBe('-X1:1'); // relativ zur Seite =A1+S1;
    expect(f.get('terminal.name')?.value).toBe('1');
    expect(f.get('terminal.levelCount')?.readOnly).toBe(true);
    const type = f.get('terminal.typeId');
    expect(type?.options?.some((o) => o.label === 'Durchgangsklemme 4 mm²')).toBe(true);
    expect(sheet(s, { type: 'objects', ids: [rep.id] }).groups.map((g) => g.id)).toContain(
      'terminal',
    );

    const target = { type: 'objects' as const, ids: [rep.id] };
    roundtrip(ed, must(createPropertyEditCommand(target, [{ key: 'terminal.name', value: '1a' }])));
    expect(entryByName(ed.getState(), stripId('X1'), '1a').id).toBe(
      entryByName(s, stripId('X1'), '1').id,
    );
    const dup = must(createPropertyEditCommand(target, [{ key: 'terminal.name', value: '2' }]));
    const r = ed.execute(dup);
    expect(!r.ok && r.error.params?.['reason']).toBe('terminals.duplicateEntryName');
    roundtrip(ed, must(createPropertyEditCommand(target, [{ key: 'terminal.typeId', value: '' }])));
    roundtrip(
      ed,
      must(
        createPropertyEditCommand(target, [
          { key: 'terminal.description', value: 'Einspeisung L1' },
        ]),
      ),
    );
  });

  it('Pin: Name und Bemerkung', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const rep = repOf(s, 'X10', '1');
    const f = fields(s, { type: 'objects', ids: [rep.id] });
    expect(f.get('pin.name')?.value).toBe('1');
    roundtrip(
      ed,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [rep.id] }, [
          { key: 'pin.name', value: '9' },
        ]),
      ),
    );
    expect(entryByName(ed.getState(), stripId('X10'), '9').kind).toBe('pin');
  });

  it('Leiste und Kabel am Betriebsmittel', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const dX1 = def(s.terminalStrips.get(stripId('X1'))).deviceId;
    const fs = fields(s, { type: 'device', id: dX1 });
    expect(fs.get('strip.kind')?.value).toBe('terminalStrip');
    expect(fs.get('strip.entryCount')?.value).toBe(5);
    const dW1 = def(s.cables.get(cableId('W1'))).deviceId;
    const fc = fields(s, { type: 'device', id: dW1 });
    expect(fc.get('cable.summary')?.value).toBe('4G1,5');
    expect(fc.get('cable.coreCount')?.value).toBe(4);
    roundtrip(
      ed,
      must(
        createPropertyEditCommand({ type: 'device', id: dW1 }, [
          { key: 'cable.length', value: 7_500 },
        ]),
      ),
    );
    expect(ed.getState().cables.get(cableId('W1'))?.length).toBe(7_500);
    // Kabeldefinitionslinie zeigt die Kabelgruppe ebenfalls
    const line = def(
      [...s.pageObjects.values()].find((o) => o.kind === 'cableDefinition' && o.deviceId === dW1),
    );
    const fl = fields(s, { type: 'objects', ids: [line.id] });
    expect(fl.get('cable.summary')?.value).toBe('4G1,5');
    expect(fl.get('cableDefinition.labelVisible')?.value).toBe(true);
    roundtrip(
      ed,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [line.id] }, [
          { key: 'cableDefinition.labelVisible', value: false },
        ]),
      ),
    );
    const after = ed.getState().pageObjects.get(line.id);
    expect(after?.kind === 'cableDefinition' && after.label?.visible).toBe(false);
  });

  it('Leitung: Ader auswählen und lösen', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const target = { type: 'objects' as const, ids: [wireNo(6)] };
    const f = fields(s, target).get('wire.cableCoreId');
    expect(f?.value).toBe('');
    expect(f?.options?.some((o) => o.label === '=A1+S1-W2: 4 (BK)')).toBe(true);
    const free = def(f?.options?.find((o) => o.label === '=A1+S1-W2: 4 (BK)'));
    roundtrip(
      ed,
      must(createPropertyEditCommand(target, [{ key: 'wire.cableCoreId', value: free.value }])),
    );
    const w = ed.getState().pageObjects.get(wireNo(6));
    expect(w?.kind === 'wire' && w.cableCoreId).toBe(free.value);
    roundtrip(
      ed,
      must(createPropertyEditCommand(target, [{ key: 'wire.cableCoreId', value: '' }])),
    );
  });
});
