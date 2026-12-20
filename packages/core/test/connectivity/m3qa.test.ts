import { describe, expect, it } from 'vitest';
import {
  applyChangeSet,
  computeConnectivity,
  createDeviceDesignationFormatter,
  createDocumentEditor,
  createDocumentState,
  numberWires,
  runRuleCheck,
  serializeNetlist,
  validateNetlistFile,
} from '../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  testSymbols,
} from '../../src/test-support/index';
import { must } from '../helpers';
import { netlistOf } from './circuitHelpers';
import { at, pin, Scenario } from './scenario';

/**
 * M3-Gesamtabnahme (T10), Randfälle der QA-Rolle: leeres Projekt, Umlaute und Sonderzeichen in
 * Potenzial-, Unterbrechungsstellen- und Betriebsmittelnamen über Seiten, Namen mit Zeilenumbruch.
 */

describe('Randfälle M3 (T10)', () => {
  it('leeres Projekt: keine Netze, leere Netzliste, keine Meldung, Nummerieren ändert nichts', () => {
    const state = must(createDocumentState(buildEmptySnapshot()));
    const model = computeConnectivity(state);
    expect(model.nets).toEqual([]);
    expect(model.unconnectedPins).toEqual([]);
    const text = serializeNetlist(netlistOf(state));
    const parsed = validateNetlistFile(JSON.parse(text));
    expect(parsed.ok).toBe(true);
    const check = runRuleCheck({
      state,
      connectivity: model,
      formatDevice: createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    });
    expect(check.messages).toEqual([]);
    const editor = createDocumentEditor(state, {
      generateId: createSequentialIdGenerator('m3qa-empty'),
    });
    const r = editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'all' }));
    if (r.ok) expect(r.value.changes).toEqual([]);
    expect(editor.getState().pageObjects.size).toBe(0);
  });

  it('Umlaute und Sonderzeichen: Potenzial, Unterbrechungsstelle über Seiten (Kennzeichen erlauben keine Umlaute, M2)', () => {
    const s = new Scenario('umlaut');
    const p1 = s.page(1);
    const p2 = s.page(2);
    const pot = s.potential('Ü-24V/Δ', 'DCPlus');
    const a = s.symbol(p1, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    const b = s.symbol(p2, testSymbols.contactNO, s.device('K2'), 4000, 4000);
    const c1 = s.connector(p1, pot, 4000, 2000);
    s.wire(p1, at(c1), pin(a, 'c1'));
    const x1 = s.continuation(p1, 'Ä/1 „ö“', 4000, 8000);
    const x2 = s.continuation(p2, 'Ä/1 „ö“', 4000, 1200);
    s.wire(p1, pin(a, 'c2'), at(x1));
    s.wire(p2, at(x2), pin(b, 'c1'));
    const state = s.state();
    const model = computeConnectivity(state);
    expect(model.nets.map((n) => n.name).sort()).toEqual(['Ä/1 „ö“', 'Ü-24V/Δ']);
    const crossing = model.nets.find((n) => n.name === 'Ä/1 „ö“');
    expect(crossing?.pageIds).toEqual([p1.id, p2.id]);
    // weitergegeben über den Schließer (oben → unten)
    expect(crossing?.propagatedPotentialIds).toEqual([pot.id]);
    const text = serializeNetlist(netlistOf(state));
    expect(text).toContain('Ä/1 „ö“');
    expect(text).toContain('Ü-24V/Δ');
    const parsed = validateNetlistFile(JSON.parse(text));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(serializeNetlist(parsed.value)).toBe(text);
  });

  it('Zeilenumbruch oder Randleerzeichen im Potenzial-/Unterbrechungsstellennamen → abgelehnt', () => {
    const s = new Scenario('names');
    const p = s.page(1);
    const pot = s.potential('L1');
    const xAnchor = s.continuation(p, 'X1', 4000, 4000);
    s.connector(p, pot, 8000, 4000);
    const state = s.state();
    const x = state.pageObjects.get(xAnchor.id);
    if (x?.kind !== 'continuation') throw new Error('Unterbrechungsstelle fehlt');
    for (const name of ['L\n1', ' L1', 'L1 ', '']) {
      const r = applyChangeSet(state, {
        changes: [{ kind: 'potential', id: pot.id, before: pot, after: { ...pot, name } }],
      });
      expect(r.ok, JSON.stringify(name)).toBe(false);
    }
    for (const name of ['X\n1', ' X1', '']) {
      const r = applyChangeSet(state, {
        changes: [{ kind: 'pageObject', id: x.id, before: x, after: { ...x, name } }],
      });
      expect(r.ok, JSON.stringify(name)).toBe(false);
    }
  });
});
