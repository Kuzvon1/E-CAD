import { describe, expect, it } from 'vitest';
import {
  insertMacro,
  planMacroInsert,
  resolveArticleUsages,
  type DocumentState,
  type SymbolInstanceObject,
  type WireObject,
} from '../../src/index';
import { canon, def, must } from '../helpers';
import expected1 from '../fixtures/m11/macros/motorabgang.expected-1.json';
import expected2 from '../fixtures/m11/macros/motorabgang.expected-2.json';
import { insert, motorMacro, netsOf, optionsFor, sortNets, targetProject } from './helpers';

const codes = (s: DocumentState): string[] =>
  [...s.devices.values()].map((d) => d.productCode).sort();
const device = (s: DocumentState, code: string) =>
  def([...s.devices.values()].find((d) => d.productCode === code));
const symbolsOf = (s: DocumentState, code: string): SymbolInstanceObject[] =>
  [...s.pageObjects.values()].filter(
    (o): o is SymbolInstanceObject => o.kind === 'symbol' && o.deviceId === device(s, code).id,
  );
const wires = (s: DocumentState): WireObject[] =>
  [...s.pageObjects.values()].filter((o): o is WireObject => o.kind === 'wire');

/** Adern je Kabel, an denen eine Leitung hängt. */
function assignedCores(s: DocumentState, cableCode: string): number {
  const cable = def(s.getCableByDevice(device(s, cableCode).id));
  const cores = new Set(s.getCableCoreIds(cable.id));
  return new Set(
    wires(s).flatMap((w) =>
      w.cableCoreId !== undefined && cores.has(w.cableCoreId) ? [w.cableCoreId] : [],
    ),
  ).size;
}

const usage = (s: DocumentState): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const u of resolveArticleUsages(s).usages) {
    const order = s.articles.get(u.articleId)?.orderNumber ?? '?';
    out[order] = (out[order] ?? 0) + u.quantity / 1000;
  }
  return out;
};

describe('Motorabgang einfügen', () => {
  it('ergibt nach ein- und zweimaligem Einfügen die von Hand aufgestellte Netzliste', () => {
    const target = targetProject();
    const macro = motorMacro();
    insert(target, macro, 0);
    expect(netsOf(target.editor.getState())).toEqual(sortNets(expected1.nets));
    insert(target, macro, 1);
    expect(netsOf(target.editor.getState())).toEqual(sortNets(expected2.nets));
  });

  it('vergibt Kennzeichen ohne Dopplung und ordnet Spule, Kontakte und Adern richtig zu', () => {
    const target = targetProject();
    insert(target, motorMacro(), 0);
    insert(target, motorMacro(), 1);
    const s = target.editor.getState();
    expect(codes(s)).toEqual([
      'A1',
      'A2',
      'A3',
      'F1',
      'F2',
      'K1',
      'K2',
      'M1',
      'M2',
      'Q1',
      'Q2',
      'W1',
      'W2',
      'X1',
    ]);
    for (const code of ['K1', 'K2']) {
      const symbols = symbolsOf(s, code);
      expect(symbols).toHaveLength(3);
      expect(symbols.filter((o) => o.role === 'main')).toHaveLength(1);
    }
    expect(assignedCores(s, 'W1')).toBe(4);
    expect(assignedCores(s, 'W2')).toBe(4);
    expect(s.cables.size).toBe(2);
    expect(s.cableCores.size).toBe(8);
    expect(wires(s).every((w) => w.attributes.number === '')).toBe(true);
  });

  it('Wertesatz setzt Querschnitt, Artikel und Text; die Stückliste stimmt', () => {
    const target = targetProject();
    const macro = motorMacro();
    const big = def(macro.valueSets.find((v) => v.name === '4 kW'));
    insert(target, macro, 0, { values: big.values });
    insert(target, macro, 1);
    const s = target.editor.getState();
    const sections = wires(s).map((w) => w.attributes.crossSection);
    // 12 Leitungen des Hauptstromkreises je Abgang tragen den Querschnitt des Wertesatzes
    expect(sections.filter((c) => c === 2500)).toHaveLength(
      macro.placeholders[2]?.bindings.length ?? 0,
    );
    expect(usage(s)).toEqual({ 'MS-4': 1, 'MS-2,2': 1 });
    const texts = [...s.pageObjects.values()].flatMap((o) =>
      o.kind === 'text' ? [o.content] : [],
    );
    expect(texts.sort()).toEqual(['Motorabgang 2,2 kW', 'Motorabgang 4 kW']);
    expect(device(s, 'M1').description).toBe('Pumpe');
  });

  it('ist ein Schritt: Undo stellt den Stand vor dem Einfügen her', () => {
    const target = targetProject();
    const before = canon(target.editor.getState());
    insert(target, motorMacro(), 0);
    must(target.editor.undo());
    expect(canon(target.editor.getState())).toBe(before);
  });

  it('der Plan nennt dieselben Kennzeichen wie das Ergebnis', () => {
    const target = targetProject();
    const macro = motorMacro();
    insert(target, macro, 0);
    const options = optionsFor(target, macro, 1, { values: { funktion: 'Lüfter' } });
    const plan = must(planMacroInsert(target.editor.getState(), macro, options));
    const before = new Set(target.editor.getState().devices.keys());
    must(target.editor.execute(insertMacro(macro, options)));
    const s = target.editor.getState();
    const created = [...s.devices.values()].filter((d) => !before.has(d.id));
    expect(
      plan.devices
        .filter((d) => d.action === 'new')
        .map((d) => d.designation)
        .sort(),
    ).toEqual(created.map((d) => `-${d.productCode}`).sort());
    expect(plan.devices.map((d) => `${d.designation} ${d.kind} ${d.action}`).sort()).toEqual([
      '-A3 plcModule new',
      '-F2 device new',
      '-K2 device new',
      '-M2 device new',
      '-Q2 device new',
      '-W2 cable new',
      '-X1 terminalStrip sameDesignation',
    ]);
    expect(plan.continuations).toEqual([
      { name: '24V', insertedName: '24V', action: 'joins' },
      { name: 'RM', insertedName: 'RM.2', action: 'renamed' },
    ]);
    expect(plan.potentials).toEqual(
      ['L1', 'L2', 'L3', 'N', 'PE'].map((name) => ({ name, action: 'existing' })),
    );
    expect(plan.articleConflicts).toEqual([]);
  });

  it('zählt Unterbrechungsstellen beim dritten Abgang weiter', () => {
    const target = targetProject();
    const macro = motorMacro();
    insert(target, macro, 0);
    insert(target, macro, 1);
    const plan = must(
      planMacroInsert(target.editor.getState(), macro, optionsFor(target, macro, 2)),
    );
    expect(plan.continuations[1]).toEqual({ name: 'RM', insertedName: 'RM.3', action: 'renamed' });
  });

  it('meldet abweichende Artikel des Projekts', () => {
    const target = targetProject();
    const macro = motorMacro();
    const changed = {
      ...macro,
      content: {
        ...macro.content,
        articles: (macro.content.articles ?? []).map((a) => ({ ...a, description: 'anders' })),
      },
    };
    insert(target, macro, 0);
    const plan = must(
      planMacroInsert(target.editor.getState(), changed, optionsFor(target, changed, 1)),
    );
    expect(plan.articleConflicts).toHaveLength(1);
  });

  it('nennt unbekannte Werte, Seiten und Ziele als Fehler und ändert nichts', () => {
    const target = targetProject();
    const macro = motorMacro();
    const s = target.editor.getState();
    const before = canon(s);
    const reason = (extra: Parameters<typeof optionsFor>[3]): unknown => {
      const r = target.editor.execute(insertMacro(macro, optionsFor(target, macro, 0, extra)));
      return r.ok ? 'ok' : r.error.params?.['reason'];
    };
    expect(reason({ values: { nix: 'x' } })).toBe('macroUnknownPlaceholder');
    expect(reason({ values: { querschnitt: '1,5' } })).toBe('macroInvalid');
    expect(reason({ values: { schutzschalter: 'unbekannt' } })).toBe('macroInvalid');
    expect(reason({ targetPageId: 'x' })).toBe('unknownPage');
    expect(reason({ deviceTargets: { x: 'y' } })).toBe('unknownDevice');
    expect(reason({ plcTargets: { x: target.moduleId } })).toBe('macroTargetNotAllowed');
    expect(canon(target.editor.getState())).toBe(before);
  });
});
