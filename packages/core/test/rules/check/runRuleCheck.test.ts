import { describe, expect, it } from 'vitest';
import {
  RuleCheckFunctions,
  RuleCodes,
  RuleDefinitions,
  ruleDescriptionKey,
  ruleMessageKey,
  ruleMessageKeyOf,
} from '../../../src/index';
import { testSymbols } from '../../../src/test-support/index';
import { at, check, free, pin, Scenario } from './helpers';

/** Seite 1: offenes Leitungsende (error) und offener Anschluss (warning); Seite 2: offenes Ende; dazu ein unbenutztes Potenzial. */
function mixed() {
  const s = new Scenario('runner');
  const p1 = s.page(1);
  const p2 = s.page(2);
  const pe = s.potential('PE', 'PE');
  const l1 = s.potential('L1');
  const k1 = s.symbol(p1, testSymbols.contactNO, s.device('K1'), 4000, 4000);
  s.wire(p1, at(s.connector(p1, l1, 4000, 2000)), pin(k1, 'c1'));
  const w1 = s.wire(p1, pin(k1, 'c2'), free(4000, 8000));
  const k2 = s.symbol(p2, testSymbols.contactNO, s.device('K2'), 4000, 4000);
  s.wire(p2, at(s.connector(p2, l1, 4000, 2000)), pin(k2, 'c1'));
  const w2 = s.wire(p2, pin(k2, 'c2'), free(4000, 8000));
  return { state: s.state(), p1, p2, pe, w1, w2, k1 };
}

/**
 * Die Kontakte in `mixed()` haben keine Spule (Scenario legt Nebendarstellungen an) und melden daher
 * `device.secondaryWithoutMain` (eigener Test in deviceSecondaryWithoutMain.test.ts). Für die
 * Ablauftests ausgeschaltet.
 */
const noXref = {
  'device.secondaryWithoutMain': false,
  // M10: Die Potenziale des Baukastens haben keine Spannungsangabe.
  'potential.voltageMissing': false,
} as const;

describe('runRuleCheck – Ablauf', () => {
  it('eine Prüffunktion je Code, Tabelle vollständig', () => {
    expect(Object.keys(RuleCheckFunctions).sort()).toEqual([...RuleCodes].sort());
    expect(RuleCodes).toHaveLength(76);
    for (const code of RuleCodes) expect(RuleDefinitions[code].code).toBe(code);
  });

  it('i18n-Schlüssel nach Contract', () => {
    expect(ruleMessageKey('wire.openEnd')).toBe('ruleCheck.wire.openEnd');
    expect(ruleDescriptionKey('wire.openEnd')).toBe('ruleCheck.description.wire.openEnd');
  });

  it('Schlüssel: Code + sortierte, eindeutige Ziel-IDs, unabhängig von der Zielreihenfolge', () => {
    const a = { type: 'object', pageId: 'p', objectId: 'b', connectionId: 'c1' } as const;
    const b = { type: 'device', deviceId: 'a' } as const;
    expect(ruleMessageKeyOf('wire.overlap', [a, b])).toBe('wire.overlap|a|b:c1');
    expect(ruleMessageKeyOf('wire.overlap', [b, a, a])).toBe('wire.overlap|a|b:c1');
  });

  it('sortiert nach Schwere, Seite, Code; Zähler stimmen; deterministisch', () => {
    const { state, w1, w2, pe } = mixed();
    const r = check(state, { enabled: noXref });
    expect(r.messages.map((m) => m.code)).toEqual([
      'wire.openEnd',
      'wire.openEnd',
      'potential.unused',
    ]);
    expect(r.messages[0]?.targets[0]).toMatchObject({ objectId: w1.id });
    expect(r.messages[1]?.targets[0]).toMatchObject({ objectId: w2.id });
    expect(r.messages[2]?.targets[0]).toEqual({ type: 'potential', potentialId: pe.id });
    expect(r.counts).toEqual({ error: 2, warning: 1, info: 0 });
    expect(check(state, { enabled: noXref })).toEqual(r);
  });

  it('Optionen: Regel abschalten, Schwere ändern', () => {
    const { state } = mixed();
    const r = check(state, {
      enabled: { ...noXref, 'wire.openEnd': false },
      severity: { 'potential.unused': 'info' },
    });
    expect(r.messages.map((m) => `${m.severity} ${m.code}`)).toEqual(['info potential.unused']);
    expect(r.counts).toEqual({ error: 0, warning: 0, info: 1 });
  });

  it('Seitenauswahl: nur Befunde der Seite, projektweite bleiben', () => {
    const { state, p2, w2 } = mixed();
    const r = check(state, { pageIds: [p2.id], enabled: noXref });
    expect(r.messages.map((m) => m.code)).toEqual(['wire.openEnd', 'potential.unused']);
    expect(r.messages[0]?.targets[0]).toMatchObject({ objectId: w2.id });
  });

  it('jede Meldung hat mindestens ein Ziel und den passenden i18n-Schlüssel', () => {
    const { state } = mixed();
    for (const m of check(state, {
      enabled: Object.fromEntries(RuleCodes.map((c) => [c, true])),
    }).messages) {
      expect(m.targets.length).toBeGreaterThan(0);
      expect(m.messageKey).toBe(`ruleCheck.${m.code}`);
      expect(m.key.startsWith(`${m.code}|`)).toBe(true);
    }
  });
});
