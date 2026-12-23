import { describe, expect, it } from 'vitest';
import type {
  CustomRule,
  CustomRuleCondition,
  CustomRuleObject,
  CustomRuleOperator,
  DocumentState,
  PageObject,
  RuleCheckInput,
  RuleCheckOptions,
  RuleCheckSettings,
  RuleException,
} from '../../../src/index';
import {
  computeConnectivity,
  createDeviceDesignationFormatter,
  BuiltinIds,
  createDocumentState,
  CustomRuleFields,
  CustomRuleOperators,
  DefaultRuleCheckSettings,
  evaluateRules,
  previewCustomRule,
  RuleConfigLimits,
  ruleExceptionParams,
  runRuleCheck,
  toDocumentSnapshot,
  serializeRuleFile,
  validateCustomRule,
  validateRuleFile,
} from '../../../src/index';
import {
  buildEmptySnapshot,
  buildGoldenCabinetDocument,
  createSequentialIdGenerator,
  testSymbols,
} from '../../../src/test-support/index';
import { createCheckContext } from '../../../src/rules/check/context';
import { evaluateCustomRules } from '../../../src/rules/custom/evaluate';
import { at, free, pin, plainParams, Scenario } from './helpers';

/** M10 (T2-4 bis 6): eigene Regeln, Ausnahmen, Grenzen, Regeldatei. */

const inputOf = (state: DocumentState): RuleCheckInput => ({
  state,
  connectivity: computeConnectivity(state),
  formatDevice: createDeviceDesignationFormatter(
    state.structureNodes,
    state.settings.designationStyle,
  ),
});

const cabinet = (() => {
  const r = createDocumentState(buildGoldenCabinetDocument());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return inputOf(r.value);
})();

const RuleId = '00000000-0000-4000-8000-00000000a001';
const OtherRuleId = '00000000-0000-4000-8000-00000000a002';

const cond = (
  field: string,
  operator: CustomRuleOperator,
  value = '',
  propertyKey = '',
): CustomRuleCondition => ({ field, operator, value, propertyKey });

const rule = (
  object: CustomRuleObject,
  conditions: readonly CustomRuleCondition[],
  extra: Partial<CustomRule> = {},
): CustomRule => ({
  id: RuleId,
  name: 'Regel',
  enabled: true,
  severity: 'warning',
  object,
  combine: 'all',
  conditions,
  message: '{designation} trifft zu',
  ...extra,
});

const nextId = createSequentialIdGenerator('custom-rules-test');

interface Config {
  readonly settings?: RuleCheckSettings;
  readonly customRules?: readonly CustomRule[];
  readonly exceptions?: readonly RuleException[];
}

/** Zustand mit echten Entitäten `customRule`/`ruleException` und Einstellungen; das Modell prüft sie. */
function withEntities(input: RuleCheckInput, config: Config): RuleCheckInput {
  const snapshot = toDocumentSnapshot(input.state, 'rules', 0);
  const byId = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
    [...xs].sort((a, b) => (a.id < b.id ? -1 : 1));
  const r = createDocumentState({
    ...snapshot,
    settings: { ...snapshot.settings, ruleCheck: config.settings ?? DefaultRuleCheckSettings },
    customRules: byId(config.customRules ?? []),
    ruleExceptions: byId(config.exceptions ?? []),
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return inputOf(r.value);
}

const evaluate = (input: RuleCheckInput, config: Config, options?: RuleCheckOptions) =>
  evaluateRules(withEntities(input, config), options);

const count = (r: CustomRule, input = cabinet): number =>
  previewCustomRule(input.state, input, r).count;

/** Ein Betriebsmittel `-M1` ohne Funktionstext, `-K1` mit. */
function small() {
  const s = new Scenario('custom');
  const page = s.page(1);
  const m = s.device('M1');
  const k = {
    ...s.device('K1'),
    description: 'Förderband EIN',
    properties: { remark: '<b>x</b>' },
  };
  s.devices[1] = k;
  const a = s.symbol(page, testSymbols.contactNO, m, 4000, 4000);
  const b = s.symbol(page, testSymbols.contactNO, k, 8000, 4000);
  s.wire(page, pin(a, 'c2'), pin(b, 'c2'), [], {
    color: 'BK',
    number: '12',
    numberSource: 'manual',
    crossSection: 1500,
  });
  s.wire(page, pin(a, 'c1'), free(4000, 1000));
  return inputOf(s.state());
}

describe('eigene Regeln: Felder', () => {
  it('jedes Feld jeder Objektart liefert Treffer mit isNotEmpty/isEmpty bzw. isTrue/isFalse', () => {
    for (const [object, fields] of Object.entries(CustomRuleFields)) {
      for (const [field, type] of Object.entries(fields)) {
        const key = field === 'property' ? 'remark' : '';
        const [a, b]: readonly CustomRuleOperator[] =
          type === 'boolean' ? ['isTrue', 'isFalse'] : ['isEmpty', 'isNotEmpty'];
        const total = [a, b].reduce(
          (sum, op) =>
            sum + count(rule(object as CustomRuleObject, [cond(field, op ?? 'isEmpty', '', key)])),
          0,
        );
        // Beide Antworten zusammen erfassen jedes Objekt genau einmal.
        const all = count(
          rule(
            object as CustomRuleObject,
            [cond(field, a ?? 'isEmpty', '', key), cond(field, b ?? 'isEmpty', '', key)],
            { combine: 'any' },
          ),
        );
        expect(total, `${object}.${field}`).toBe(all);
        if (object !== 'graphicText') expect(all, `${object}.${field}`).toBeGreaterThan(0);
      }
    }
  });

  it('Werte: Kennzeichen, Querschnitt in mm², Anzahl', () => {
    const input = small();
    expect(count(rule('device', [cond('designation', 'equals', '-m1')]), input)).toBe(1);
    expect(count(rule('device', [cond('representationCount', 'equals', '1')]), input)).toBe(2);
    expect(count(rule('wire', [cond('crossSection', 'equals', '1.5')]), input)).toBe(1);
    expect(count(rule('page', [cond('designation', 'equals', '/1')]), input)).toBe(1);
  });
});

describe('eigene Regeln: Operatoren', () => {
  it('jeder Textoperator', () => {
    const input = small();
    const cases: Record<(typeof CustomRuleOperators.text)[number], [string, number]> = {
      equals: ['förderband ein', 1],
      notEquals: ['förderband ein', 1],
      contains: ['BAND', 1],
      notContains: ['band', 1],
      startsWith: ['förder', 1],
      endsWith: ['ein', 1],
      oneOf: ['x; Förderband EIN ;y', 1],
      matches: ['*band ???', 1],
      notMatches: ['*band*', 1],
      isEmpty: ['', 1],
      isNotEmpty: ['', 1],
    };
    for (const op of CustomRuleOperators.text) {
      const [value, expected] = cases[op];
      expect(count(rule('device', [cond('functionText', op, value)]), input), op).toBe(expected);
    }
  });

  it('jeder Zahl- und Wahrheitsoperator; fehlende Zahl trifft nur isEmpty', () => {
    const input = small();
    const numbers: Record<(typeof CustomRuleOperators.number)[number], [string, number]> = {
      equals: ['1.5', 1],
      notEquals: ['2', 1],
      greaterThan: ['1', 1],
      lessThan: ['2', 1],
      isEmpty: ['', 1],
      isNotEmpty: ['', 1],
    };
    for (const op of CustomRuleOperators.number) {
      const [value, expected] = numbers[op];
      expect(count(rule('wire', [cond('crossSection', op, value)]), input), op).toBe(expected);
    }
    expect(count(rule('wire', [cond('hasCableCore', 'isTrue')]), input)).toBe(0);
    expect(count(rule('wire', [cond('hasCableCore', 'isFalse')]), input)).toBe(2);
  });

  it('alle bzw. eine Bedingung; Meldung als reiner Text mit Platzhaltern', () => {
    const input = small();
    const conditions = [
      cond('productCode', 'equals', 'K1'),
      cond('property', 'contains', '<b>', 'remark'),
    ];
    expect(count(rule('device', conditions), input)).toBe(1);
    expect(count(rule('device', conditions, { combine: 'any' }), input)).toBe(1);
    const [m] = previewCustomRule(
      input.state,
      input,
      rule('device', conditions, { message: '<i>{designation}</i> {property} $& {productCode}' }),
    ).samples;
    expect(m?.customRule?.text).toBe('<i>-K1</i> <b>x</b> $& K1');
    expect(plainParams(m?.params ?? {})).toEqual({
      name: 'Regel',
      description: '<i>-K1</i> <b>x</b> $& K1',
    });
    expect(m?.code).toBe('custom.rule');
    expect(m?.key.startsWith(`custom.rule|${RuleId}|`)).toBe(true);
  });
});

describe('validateCustomRule', () => {
  const good = rule('device', [cond('functionText', 'isEmpty')]);
  const reason = (raw: unknown): unknown => {
    const r = validateCustomRule(raw);
    return r.ok ? 'ok' : r.error.params?.['reason'];
  };

  it('nimmt eine gültige Regel an und verwirft unbekannte Eigenschaften', () => {
    const r = validateCustomRule({ ...good, script: 'alert(1)' });
    expect(r.ok && r.value).toEqual(good);
  });

  it('lehnt unbekannte Felder, falsche Operatoren, Werte und Platzhalter ab', () => {
    const bad = (c: Partial<CustomRuleCondition>) =>
      reason({ ...good, conditions: [{ ...good.conditions[0], ...c }] });
    expect(bad({ field: 'colour' })).toBe('field');
    expect(bad({ field: 'constructor' })).toBe('field');
    expect(bad({ operator: 'greaterThan' })).toBe('operator');
    expect(bad({ value: 'x' })).toBe('value');
    expect(bad({ field: 'articleCount', operator: 'equals', value: '1,5' })).toBe('value');
    expect(bad({ field: 'property' })).toBe('propertyKey');
    expect(bad({ operator: 'matches', value: 'a'.repeat(101) })).toBe('pattern');
    expect(reason({ ...good, message: '{nope}' })).toBe('placeholder');
    expect(reason({ ...good, object: 'toString' })).toBe('object');
    expect(reason({ ...good, conditions: [] })).toBe('conditions');
    expect(reason({ ...good, conditions: Array(11).fill(good.conditions[0]) })).toBe('conditions');
    expect(reason({ ...good, name: ' ' })).toBe('name');
    expect(reason(null)).toBe('id');
  });
});

describe('Ausnahmen', () => {
  const ExceptionId = nextId();
  const UnusedId = nextId();

  const build = (connectionName: string) => {
    const s = new Scenario('exception');
    const page = s.page(1);
    const p = s.potential('L1');
    const k = s.symbol(page, testSymbols.contactNO, s.device('K1'), 4000, 4000, {
      c2: connectionName,
    });
    s.wire(page, at(s.connector(page, p, 4000, 2000)), pin(k, 'c1'));
    return inputOf(s.state());
  };

  it('gilt für genau einen Befund, verfällt bei geändertem Befund, meldet unbenutzte', () => {
    const before = evaluate(build('14'), {});
    const open = before.report.messages.find((m) => m.code === 'connection.open');
    if (open === undefined) throw new Error('kein Befund');
    const exception: RuleException = {
      id: ExceptionId,
      key: open.key,
      code: open.code,
      params: ruleExceptionParams(open.params),
      reason: 'Reserve',
      author: 'T',
      createdOn: '2026-12-23',
    };
    const unused = { ...exception, id: UnusedId, key: 'connection.open|weg' };
    const applied = evaluate(build('14'), { exceptions: [exception, unused] });
    expect(applied.report.messages.map((m) => m.key)).not.toContain(open.key);
    expect(applied.report.counts.warning).toBe(before.report.counts.warning - 1);
    expect(applied.excepted.map((e) => [e.exceptionId, e.message.key])).toEqual([
      [ExceptionId, open.key],
    ]);
    expect(applied.unusedExceptionIds).toEqual([UnusedId]);
    expect(applied.changedExceptionIds).toEqual([]);

    const renamed = evaluate(build('24'), { exceptions: [exception] });
    expect(renamed.report.messages.map((m) => m.key)).toContain(open.key);
    expect(renamed.changedExceptionIds).toEqual([ExceptionId]);
    expect(renamed.excepted).toEqual([]);

    // Ausgeschaltete Regel: ein fehlender Befund sagt nichts über die Ausnahme.
    const off = evaluate(
      build('14'),
      { exceptions: [exception] },
      {
        enabled: { 'connection.open': false },
      },
    );
    expect(off.unusedExceptionIds).toEqual([]);
  });

  it('kanonische Parameter unabhängig von der Reihenfolge', () => {
    expect(ruleExceptionParams({ b: 1, a: 'x' })).toBe('{"a":"x","b":1}');
  });
});

describe('Einstellungen', () => {
  it('Einstellungen schalten und stufen um, Aufrufoptionen haben Vorrang', () => {
    const settings = {
      minTextHeight: 250,
      rules: {
        'connection.open': { severity: 'error' as const },
        'wire.openEnd': { enabled: false },
      },
    };
    const input = small();
    const a = evaluate(input, { settings });
    expect(a.report.messages.some((m) => m.code === 'wire.openEnd')).toBe(false);
    expect(a.report.messages.find((m) => m.code === 'connection.open')?.severity).toBe('error');
    const b = evaluate(input, { settings }, { enabled: { 'wire.openEnd': true } });
    expect(b.report.messages.some((m) => m.code === 'wire.openEnd')).toBe(true);
  });
});

describe('Grenzen', () => {
  const many = (devices: number) => {
    const s = new Scenario('limits');
    s.page(1);
    for (let i = 0; i < devices; i++) s.device(`K${String(i)}`);
    return inputOf(s.state());
  };

  it('zu viele Treffer je Regel: unvollständig, nie still bestanden', () => {
    const input = many(RuleConfigLimits.maxFindingsPerRule + 1);
    const r = evaluate(input, { customRules: [rule('device', [cond('functionText', 'isEmpty')])] });
    expect(r.incompleteRuleIds).toEqual([RuleId]);
    expect(r.report.messages.filter((m) => m.code === 'custom.rule')).toHaveLength(
      RuleConfigLimits.maxFindingsPerRule,
    );
  });

  it('erschöpftes Vergleichsbudget nennt alle betroffenen Regeln', () => {
    const input = many(3);
    const pattern = rule('device', [cond('productCode', 'matches', '*9')]);
    const r = evaluateCustomRules(
      createCheckContext(input, undefined),
      [pattern, { ...pattern, id: OtherRuleId, name: 'b' }],
      undefined,
      1,
    );
    expect(r.incompleteRuleIds).toEqual([RuleId, OtherRuleId]);
  });

  it('ausgeschaltete Regeln werden nicht ausgewertet', () => {
    const r = evaluate(many(1), {
      customRules: [rule('device', [cond('functionText', 'isEmpty')], { enabled: false })],
    });
    expect(r.report.messages.filter((m) => m.code === 'custom.rule')).toEqual([]);
    expect(r.incompleteRuleIds).toEqual([]);
  });
});

describe('Regeldatei', () => {
  const settings = {
    minTextHeight: 300,
    rules: { 'page.empty': { enabled: false, severity: 'warning' as const } },
  };
  const custom = rule('device', [cond('functionText', 'isEmpty')]);
  const file = JSON.parse(serializeRuleFile(settings, [custom])) as Record<string, unknown>;

  it('Schreiben und Lesen', () => {
    const r = validateRuleFile(file);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const { id: _id, ...body } = custom;
    expect(r.value.file.settings).toEqual(settings);
    expect(r.value.file.customRules).toEqual([body]);
    expect(r.value.warnings).toEqual([]);
  });

  it('gelesene Regeln erfüllen auch die Prüfung des Modells', () => {
    const r = validateRuleFile(file);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const customRules = r.value.file.customRules.map((x) => ({ id: nextId(), ...x }));
    const result = evaluate(small(), { settings: r.value.file.settings, customRules });
    expect(result.report.messages.some((m) => m.code === 'custom.rule')).toBe(true);
  });

  it('unbekannte Felder und Codes entfallen mit Warnung', () => {
    const r = validateRuleFile({
      ...file,
      extra: 1,
      settings: { minTextHeight: 250, rules: { 'no.such': { enabled: true } } },
    });
    expect(r.ok && r.value.warnings.length).toBe(2);
    expect(r.ok && r.value.file.settings.rules).toEqual({});
  });

  it('ungültige Regel, doppelter Name, falsches Format und neue Version sind Fehler', () => {
    const rules = file['customRules'] as Record<string, unknown>[];
    const bad = validateRuleFile({ ...file, customRules: [{ ...rules[0], object: 'x' }] });
    expect(!bad.ok && bad.error.params).toMatchObject({ reason: 'object', name: 'Regel' });
    expect(validateRuleFile({ ...file, customRules: [rules[0], rules[0]] }).ok).toBe(false);
    expect(validateRuleFile({ ...file, format: 'x' }).ok).toBe(false);
    expect(validateRuleFile({ ...file, formatVersion: 2 }).ok).toBe(false);
  });
});

describe('evaluateRules aus dem Zustand', () => {
  it('Ausnahme mit unbekanntem Code gilt als unbenutzt', () => {
    const id = nextId();
    const r = evaluate(small(), {
      exceptions: [
        {
          id,
          key: 'future.rule|x',
          code: 'future.rule' as RuleException['code'],
          params: '{}',
          reason: 'r',
          author: '',
          createdOn: '2026-12-23',
        },
      ],
    });
    expect(r.unusedExceptionIds).toEqual([id]);
  });

  it('minTextHeight kommt aus den Einstellungen, auch bei runRuleCheck', () => {
    const snapshot = buildEmptySnapshot({ sessionId: 'height' });
    const base = small();
    const text: PageObject = {
      id: nextId(),
      pageId: toDocumentSnapshot(base.state, 'rules', 0).pages[0]?.id ?? '',
      layerId: BuiltinIds.layers.text,
      z: 99,
      kind: 'text',
      position: { x: 1000, y: 1000 },
      content: 'klein',
      height: 300,
      rotation: 0,
      hAlign: 'left',
      vAlign: 'baseline',
      font: 'standard',
      color: null,
    };
    const full = toDocumentSnapshot(base.state, 'rules', 0);
    const make = (minTextHeight: number): RuleCheckInput => {
      const r = createDocumentState({
        ...full,
        settings: { ...snapshot.settings, ruleCheck: { rules: {}, minTextHeight } },
        pageObjects: [...full.pageObjects, text].sort((a, b) => (a.id < b.id ? -1 : 1)),
      });
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return inputOf(r.value);
    };
    const heights = (input: RuleCheckInput) =>
      runRuleCheck(input).messages.filter((m) => m.code === 'norm.textHeight').length;
    expect(heights(make(250))).toBe(0);
    expect(heights(make(350))).toBe(1);
  });
});
