import { describe, expect, it } from 'vitest';
import type { DocumentState, EntityId } from '../src/index';
import {
  buildTerminalCableTree,
  createStateDesignationFormatter,
  terminalCommandFactories as T,
} from '../src/index';
import { def, must } from './helpers';
import { stripId, tcEditor } from './terminalsHelpers';

function tree(state: DocumentState, filter = '') {
  return buildTerminalCableTree(state, {
    filter,
    formatDesignation: createStateDesignationFormatter(state),
    formatPageLabel: (id: EntityId) => String(state.pages.get(id)?.number ?? '?'),
  });
}

describe('Navigator Klemmenleisten und Kabel', () => {
  it('Leisten und Kabel nach Kennzeichen; Einträge mit Seite.Pfad', () => {
    const s = tcEditor().getState();
    const t = tree(s);
    expect(t.strips.map((x) => x.label)).toEqual([
      '=A1+M1-X10',
      '=A1+S1-X1',
      '=A1+S1-X2',
      '=A1+S1-X3',
    ]);
    const x1 = def(t.strips.find((x) => x.label === '=A1+S1-X1'));
    expect(x1.entries.map((e) => e.label)).toEqual(['', '1', '2', '3', 'N', 'PE', '', '']);
    expect(x1.entries.map((e) => e.accessory)).toEqual([
      'endBracket',
      null,
      null,
      null,
      null,
      null,
      'endPlate',
      'endBracket',
    ]);
    const t1 = def(x1.entries[1]);
    expect(t1.reserve).toBe(false);
    expect(t1.representations.map((r) => r.pageLabel)).toEqual(['1.1']);
    // Doppelstockklemme X3:5 mit zwei Ebenen in einer Darstellung
    const x3 = def(t.strips.find((x) => x.stripId === stripId('X3')));
    const t5 = def(x3.entries.find((e) => e.label === '5'));
    expect(t5.levelCount).toBe(2);
    expect(t5.representations.map((r) => [r.pageLabel, r.level])).toEqual([
      ['2.4', 1],
      ['2.4', 2],
    ]);
    // Kabel
    expect(t.cables.map((c) => [c.label, c.summary, c.typeName])).toEqual([
      ['=A1+S1-W1', '4G1,5', 'Motorleitung 4G1,5'],
      ['=A1+S1-W2', '4x0,75+SH', 'Steuerleitung 4x0,75 geschirmt'],
      ['=A1+S1-W3', '3x0,34', 'Sensorleitung 3x0,34'],
    ]);
    const w1 = def(t.cables[0]);
    expect(w1.definitionIds).toHaveLength(1);
    expect(w1.cores.map((c) => c.designation)).toEqual(['1', '2', '3', 'GNYE']);
    expect(w1.cores[0]?.targets).toEqual(['=A1+S1-X2:1 – =A1+M1-M1:U1']);
    const w2 = def(t.cables[1]);
    expect(w2.cores.map((c) => c.reserve)).toEqual([false, false, false, true, true]);
  });

  it('Reserveklemmen und Filter', () => {
    const ed = tcEditor();
    must(ed.execute(T.addEntries(stripId('X1'), [{ kind: 'terminal', name: '9' }], null)));
    const t = tree(ed.getState());
    const x1 = def(t.strips.find((x) => x.stripId === stripId('X1')));
    expect(x1.entries.find((e) => e.label === '9')?.reserve).toBe(true);
    const f = tree(ed.getState(), 'x1');
    expect(f.strips.map((x) => x.label)).toEqual(['=A1+M1-X10', '=A1+S1-X1']);
    expect(f.cables).toEqual([]);
    expect(tree(ed.getState(), 'motor').cables.map((c) => c.label)).toEqual(['=A1+S1-W1']);
  });
});
