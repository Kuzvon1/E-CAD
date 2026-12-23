import { describe, expect, it } from 'vitest';
import type {
  CustomRule,
  DocumentState,
  PotentialDefinition,
  RuleCheckEvaluation,
  RuleCheckInput,
  RuleCheckSettings,
  RuleCode,
  RuleException,
} from '../../../src/index';
import {
  computeConnectivity,
  createDeviceDesignationFormatter,
  createDocumentState,
  DefaultRuleCheckSettings,
  evaluateRules,
  NormRuleSources,
  ruleExceptionParams,
  toDocumentSnapshot,
} from '../../../src/index';
import { createSequentialIdGenerator, testSymbols } from '../../../src/test-support/index';
import de from '../../../../../apps/desktop/src/shared/i18n/locales/de.json';
import en from '../../../../../apps/desktop/src/shared/i18n/locales/en.json';
import { at, pin, Scenario } from './helpers';

declare const performance: { now(): number };

/** Regressionstests zum Review M10 (docs/reviews/M10-review.md): W5 und W6. */

const nextId = createSequentialIdGenerator('review');

const inputOf = (state: DocumentState): RuleCheckInput => ({
  state,
  connectivity: computeConnectivity(state),
  formatDevice: createDeviceDesignationFormatter(
    state.structureNodes,
    state.settings.designationStyle,
  ),
});

interface Entities {
  readonly settings?: RuleCheckSettings;
  readonly customRules?: readonly CustomRule[];
  readonly exceptions?: readonly RuleException[];
}

function evaluate(state: DocumentState, entities: Entities = {}): RuleCheckEvaluation {
  const base = toDocumentSnapshot(state, 'review', 0);
  const r = createDocumentState({
    ...base,
    settings: { ...base.settings, ruleCheck: entities.settings ?? DefaultRuleCheckSettings },
    customRules: [...(entities.customRules ?? [])],
    ruleExceptions: [...(entities.exceptions ?? [])],
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return evaluateRules(inputOf(r.value));
}

/** Nimmt den ersten Befund des Codes aus, so wie es die Oberfläche tut. */
function except(state: DocumentState, code: RuleCode, entities: Entities = {}): RuleException {
  const message = evaluate(state, entities).report.messages.find((m) => m.code === code);
  if (message === undefined) throw new Error(`kein Befund ${code}`);
  return {
    id: nextId(),
    key: message.key,
    code: message.code,
    params: ruleExceptionParams(message.params),
    reason: 'geprüft',
    author: '',
    createdOn: '2026-12-23',
  };
}

/** Die Ausnahme gilt vorher und gilt nach der Änderung nicht mehr; der Befund steht wieder da. */
function expectReopened(
  before: DocumentState,
  after: DocumentState,
  code: RuleCode,
  entities: Entities = {},
  changed: Entities = entities,
): void {
  const exception = except(before, code, entities);
  const still = evaluate(before, { ...entities, exceptions: [exception] });
  expect(still.excepted.map((e) => e.exceptionId)).toEqual([exception.id]);
  const r = evaluate(after, { ...changed, exceptions: [exception] });
  expect(r.changedExceptionIds).toEqual([exception.id]);
  expect(r.excepted).toEqual([]);
  expect(r.report.messages.some((m) => m.key === exception.key)).toBe(true);
}

/** Zwei Potenziale in einem Netz; das zweite wechselt Art und Spannung bei gleichem Namen. */
function short(
  first: PotentialDefinition['type'],
  second: PotentialDefinition['type'],
  voltage: string,
): DocumentState {
  const s = new Scenario('review-short');
  const page = s.page(1);
  const a = s.potential('A', first);
  const b = s.potential('B', second);
  s.potentials[1] = { ...b, voltage };
  s.wire(page, at(s.connector(page, a, 1000, 1000)), at(s.connector(page, b, 5000, 1000)));
  return s.state();
}

describe('W5: Ausnahmen verdecken keinen geänderten Befund', () => {
  it('Kurzschluss PE gegen 0 V wird durch eine andere Potenzialart zum Fehler', () => {
    expectReopened(short('PE', 'DCMinus', '0 V'), short('PE', 'L', '400 V AC'), 'net.shortCircuit');
  });

  it('gleiche Schwere, anderes Potenzial: Spannung oder Art geändert', () => {
    expectReopened(short('L', 'N', '24 V AC'), short('L', 'N', '400 V AC'), 'net.shortCircuit');
    expectReopened(short('L', 'N', ''), short('L', 'DCPlus', ''), 'net.shortCircuit');
  });

  it('nur die Schwere in den Einstellungen geändert', () => {
    const state = short('L', 'N', '');
    expectReopened(
      state,
      state,
      'net.shortCircuit',
      {},
      {
        settings: { minTextHeight: 250, rules: { 'net.shortCircuit': { severity: 'info' } } },
      },
    );
  });

  it('Grün-Gelb an einem Signal, das zum Außenleiter wird', () => {
    const build = (type: PotentialDefinition['type'], voltage: string): DocumentState => {
      const s = new Scenario('review-green');
      const page = s.page(1);
      const p = s.potential('X', type);
      s.potentials[0] = { ...p, voltage };
      const k = s.symbol(page, testSymbols.contactNO, s.device('K1'), 4000, 6000);
      s.wire(page, at(s.connector(page, p, 4000, 2000)), pin(k, 'c1'), [], { color: 'GNYE' });
      return s.state();
    };
    expectReopened(build('signal', ''), build('L', '400 V AC'), 'norm.greenYellowMisused');
  });

  it('eigene Regel: geänderter Wert eines Bedingungsfelds', () => {
    const build = (productCode: string): DocumentState => {
      const s = new Scenario('review-value');
      s.page(1);
      s.device(productCode);
      return s.state();
    };
    const rule: CustomRule = {
      id: nextId(),
      name: 'Regel',
      enabled: true,
      severity: 'warning',
      object: 'device',
      combine: 'all',
      conditions: [{ field: 'productCode', propertyKey: '', operator: 'startsWith', value: 'K' }],
      message: 'Bitte prüfen',
    };
    expectReopened(build('K1'), build('K2'), 'custom.rule', { customRules: [rule] });
  });

  it('eigene Regel: andere Bedingung oder Schwere bei gleichem Namen und Text', () => {
    const s = new Scenario('review-custom');
    s.page(1);
    s.device('K1');
    const state = s.state();
    const rule: CustomRule = {
      id: nextId(),
      name: 'Regel',
      enabled: true,
      severity: 'info',
      object: 'device',
      combine: 'all',
      conditions: [{ field: 'functionText', propertyKey: '', operator: 'isEmpty', value: '' }],
      message: 'Bitte prüfen',
    };
    const other: CustomRule = {
      ...rule,
      conditions: [{ field: 'productCode', propertyKey: '', operator: 'startsWith', value: 'K' }],
    };
    const before = { customRules: [rule] };
    expectReopened(state, state, 'custom.rule', before, { customRules: [other] });
    expectReopened(state, state, 'custom.rule', before, {
      customRules: [{ ...rule, severity: 'error' }],
    });
    expectReopened(state, state, 'custom.rule', before, {
      customRules: [{ ...other, severity: 'error' }],
    });
  });

  it('eigene Regel: die Ausnahme übersteht Speichern und Öffnen (andere Schlüsselreihenfolge)', () => {
    const s = new Scenario('review-order');
    s.page(1);
    s.device('K1');
    const state = s.state();
    const rule: CustomRule = {
      id: nextId(),
      name: 'Regel',
      enabled: true,
      severity: 'info',
      object: 'device',
      combine: 'all',
      conditions: [{ field: 'functionText', propertyKey: '', operator: 'isEmpty', value: '' }],
      message: 'Bitte prüfen',
    };
    const exception = except(state, 'custom.rule', { customRules: [rule] });
    // wie nach dem Laden aus der Datei: Schlüssel alphabetisch
    const loaded: CustomRule = {
      ...rule,
      conditions: [{ field: 'functionText', operator: 'isEmpty', propertyKey: '', value: '' }],
    };
    const result = evaluate(state, { customRules: [loaded], exceptions: [exception] });
    expect(result.excepted.map((e) => e.exceptionId)).toEqual([exception.id]);
  });
});

describe('W6: Rechengrenze eigener Regeln', () => {
  const texts = (count: number, content: string): DocumentState => {
    const s = new Scenario('review-load');
    const page = s.page(1);
    const base = toDocumentSnapshot(s.state(), 'review', 0);
    const gen = createSequentialIdGenerator('review-text');
    const r = createDocumentState({
      ...base,
      pageObjects: Array.from({ length: count }, (_, z) => ({
        id: gen(),
        pageId: page.id,
        layerId: '00000000-0000-4000-8000-000000000102',
        z,
        kind: 'text' as const,
        position: { x: 1000, y: 1000 },
        content,
        height: 350,
        rotation: 0,
        hAlign: 'left' as const,
        vAlign: 'baseline' as const,
        font: 'standard' as const,
        color: null,
      })),
    });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.value;
  };

  const rules = (
    operator: CustomRule['conditions'][number]['operator'],
    value: string,
    message = '{designation}',
  ): CustomRule[] => {
    const gen = createSequentialIdGenerator('review-rule');
    return Array.from({ length: 200 }, (_, i) => ({
      id: gen(),
      name: `R${String(i)}`,
      enabled: true,
      severity: 'info' as const,
      object: 'graphicText' as const,
      combine: 'all' as const,
      conditions: Array.from({ length: 10 }, () => ({
        field: 'content',
        propertyKey: '',
        operator,
        value,
      })),
      message,
    }));
  };

  const state = texts(2000, 'a'.repeat(2000));
  const input = inputOf(state);

  /** Alle Treffer der Regeln, die in einer Sekunde Platz haben, plus die Meldung „unvollständig“. */
  it.each([
    ['matches', 'x'],
    ['matches', `*${'a'.repeat(98)}b`],
    ['notMatches', '*@#'],
    ['contains', `${'a'.repeat(199)}b`],
    ['contains', `b${'a'.repeat(199)}`],
    ['notContains', 'x'],
    ['endsWith', 'a'],
    ['oneOf', 'x;y'],
    // Treffer auf jedem Objekt: begrenzt die Zahl der Meldungen über alle Regeln.
    ['isNotEmpty', ''],
    ['startsWith', 'a'],
  ] as const)(
    '200 Regeln, %s: unter 1 s und als unvollständig gemeldet',
    (operator, value) => {
      const all = rules(operator, value, '{content} {content} {content}');
      const base = toDocumentSnapshot(state, 'review', 0);
      const r = createDocumentState({ ...base, customRules: all });
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      const withRules = { ...input, state: r.value };
      const start = performance.now();
      const result = evaluateRules(withRules, { enabled: { 'page.symbolOverlap': false } });
      const ms = performance.now() - start;
      expect(result.incompleteRuleIds.length).toBeGreaterThan(0);
      expect(ms).toBeLessThan(1000);
    },
    120_000,
  );
});

describe('N7: Quelle der Grenze 50 V AC / 120 V DC', () => {
  it('nennt IEC 61140 für die Grenze und IEC 60204-1 für die Isolierung', () => {
    expect(NormRuleSources['norm.mixedVoltageInCable']).toBe('IEC 61140, IEC 60204-1');
    for (const locale of [de, en]) {
      const text = locale.ruleCheck.description.norm.mixedVoltageInCable;
      expect(text).toContain('50 V AC');
      expect(text).toContain('120 V DC');
      expect(text).toContain('IEC 61140');
      expect(text).toContain('IEC 60204-1');
    }
  });
});
