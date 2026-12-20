import { describe, expect, it } from 'vitest';
import type { DocumentState, SymbolInstanceObject } from '../../../src/index';
import { createDocumentState, RuleDefinitions } from '../../../src/index';
import { buildGoldenCrossReferenceDocument, testSymbols } from '../../../src/test-support/index';
import { CIRCUITS, circuitState } from '../../connectivity/circuitHelpers';
import { check, messagesOf, Scenario } from './helpers';

const CODE = 'device.secondaryWithoutMain';

function golden(): DocumentState {
  const r = createDocumentState(buildGoldenCrossReferenceDocument());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** Scenario legt Nebendarstellungen an; diese Hilfe macht eine Instanz zur Hauptdarstellung. */
function makeMain(s: Scenario, o: SymbolInstanceObject): void {
  const i = s.objects.findIndex((x) => x.id === o.id);
  s.objects[i] = { ...o, role: 'main' };
}

describe('device.secondaryWithoutMain', () => {
  it('Definition: info, Kategorie device, standardmäßig an', () => {
    expect(RuleDefinitions[CODE]).toEqual({
      code: CODE,
      category: 'device',
      defaultSeverity: 'info',
      enabledByDefault: true,
    });
  });

  it('Golden-Dokument: genau -K2 meldet (Schließer ohne Spule), -K1 und -S1 nicht', () => {
    const state = golden();
    const ms = check(state).messages.filter((m) => m.code === CODE);
    expect(ms).toHaveLength(1);
    const m = ms[0];
    expect(m?.severity).toBe('info');
    expect(m?.messageKey).toBe('ruleCheck.device.secondaryWithoutMain');
    expect(m?.params).toEqual({ device: '=A1+S1-K2', description: 'Hilfsrelais', count: 1 });
    const k2 = [...state.devices.values()].find((d) => d.productCode === 'K2');
    const k2Objects = k2 === undefined ? [] : state.getDeviceObjectIds(k2.id);
    expect(k2Objects).toHaveLength(1);
    expect(m?.targets).toEqual([
      expect.objectContaining({ type: 'object', objectId: k2Objects[0] }),
    ]);
  });

  it('positiv: mehrere Kontakte ohne Spule → eine Meldung, Ziele alle Nebendarstellungen sortiert', () => {
    const s = new Scenario('xref-pos');
    const p1 = s.page(1);
    const p2 = s.page(2);
    const k1 = s.device('K1');
    const c = s.symbol(p2, testSymbols.contactNC, k1, 4000, 4000);
    const b = s.symbol(p1, testSymbols.contactNO, k1, 8000, 4000);
    const a = s.symbol(p1, testSymbols.contactNO, k1, 4000, 4000, { c1: '23', c2: '24' });
    const ms = messagesOf(s.state(), CODE);
    expect(ms).toHaveLength(1);
    expect(ms[0]?.params).toEqual({ device: '-K1', description: '', count: 3 });
    expect(ms[0]?.targets).toEqual([
      { type: 'object', pageId: p1.id, objectId: a.id },
      { type: 'object', pageId: p1.id, objectId: b.id },
      { type: 'object', pageId: p2.id, objectId: c.id },
    ]);
  });

  it('negativ: Spule als Hauptdarstellung vorhanden (auch auf anderer Seite)', () => {
    const s = new Scenario('xref-neg-main');
    const k1 = s.device('K1');
    s.symbol(s.page(5), testSymbols.contactNO, k1, 4000, 4000);
    makeMain(s, s.symbol(s.page(3), testSymbols.coil, k1, 4000, 4000));
    expect(messagesOf(s.state(), CODE)).toEqual([]);
  });

  it('negativ: Nebendarstellungen ohne Kontaktpole (Spule nur als Nebendarstellung)', () => {
    const s = new Scenario('xref-neg-poles');
    const k1 = s.device('K1');
    s.symbol(s.page(1), testSymbols.coil, k1, 4000, 4000);
    expect(messagesOf(s.state(), CODE)).toEqual([]);
  });

  it('Seitenauswahl: Meldung bleibt, wenn eine geprüfte Seite eine Nebendarstellung trägt', () => {
    const s = new Scenario('xref-pages');
    const p1 = s.page(1);
    const p2 = s.page(2);
    const p3 = s.page(3);
    const k1 = s.device('K1');
    s.symbol(p1, testSymbols.contactNO, k1, 4000, 4000);
    s.symbol(p2, testSymbols.contactNC, k1, 4000, 4000);
    const state = s.state();
    expect(messagesOf(state, CODE, { pageIds: [p2.id] })).toHaveLength(1);
    expect(messagesOf(state, CODE, { pageIds: [p3.id] })).toEqual([]);
  });

  it('abschaltbar', () => {
    expect(
      check(golden(), { enabled: { [CODE]: false } }).messages.map((m) => m.code),
    ).not.toContain(CODE);
  });

  it('M3-Testschaltungen: keine Meldung', () => {
    for (const c of CIRCUITS) {
      expect(messagesOf(circuitState(c), CODE), c.name).toEqual([]);
    }
  });
});
