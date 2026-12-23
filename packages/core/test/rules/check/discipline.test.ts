/**
 * Regeln je Fachrichtung (M11 T6, ADR 0066): Jede Regel außerhalb `RulesOnEveryPage` sieht nur elektrische
 * Seiten und Darstellungen.
 */
import { describe, expect, it } from 'vitest';
import type {
  CustomRule,
  DocumentState,
  PageKind,
  RuleCode,
  SymbolDefinition,
  SymbolInstanceObject,
} from '../../../src/index';
import {
  computeConnectivity,
  createDeviceDesignationFormatter,
  evaluateRules,
  resolveContactPoles,
  RuleCodes,
  RulesOnEveryPage,
  runRuleCheck,
} from '../../../src/index';
import { buildGoldenArticle, testSymbols } from '../../../src/test-support/index';
import { otherSymbols } from '../../discipline/helpers';
import { def } from '../../helpers';
import { createCheckContext } from '../../../src/rules/check/context';
import { check, free, messagesOf, Scenario } from './helpers';

const everyRule = Object.fromEntries(RuleCodes.map((c) => [c, true])) as Record<RuleCode, boolean>;

const pageOfKind = (s: Scenario, number: number, kind: PageKind, title = `Seite ${number}`) => {
  const page = { ...s.page(number), kind, title };
  s.pages[s.pages.length - 1] = page;
  return page;
};

const main = (
  s: Scenario,
  page: ReturnType<typeof pageOfKind>,
  definition: SymbolDefinition,
  code: string,
  x: number,
  y: number,
): SymbolInstanceObject => {
  const o = { ...s.symbol(page, definition, s.device(code), x, y), role: 'main' as const };
  s.objects[s.objects.length - 1] = o;
  return o;
};

const inputOf = (state: DocumentState) => ({
  state,
  connectivity: computeConnectivity(state),
  formatDevice: createDeviceDesignationFormatter(
    state.structureNodes,
    state.settings.designationStyle,
  ),
});

/** Eine Seite der Fachrichtung mit allem, was die Seitenregeln auslösen kann. */
function faulty(kind: 'fluid' | 'process' | 'singleLine'): DocumentState {
  const s = new Scenario(`t6-${kind}`);
  const page = pageOfKind(s, 1, kind, '');
  const definition = {
    fluid: otherSymbols.fluid,
    process: otherSymbols.process,
    singleLine: otherSymbols.single,
  }[kind];
  // Gleicher Produktcode in zwei Strukturen gibt es hier nicht; dafür: ohne Kennzeichen, falscher Buchstabe,
  // zwei Symbole übereinander, neben dem Raster.
  main(s, page, definition, '', 4_000, 4_000);
  main(s, page, definition, 'ZZ1', 8_000, 8_000);
  main(s, page, definition, 'ZZ2', 8_000, 8_000);
  main(s, page, definition, 'ZZ3', 12_130, 8_000);
  // Zwei freie, überdeckende Leitungen, eine schräg; eine Unterbrechungsstelle ohne Partner.
  s.wire(page, free(20_000, 4_000), free(28_000, 4_000));
  s.wire(page, free(22_000, 4_000), free(30_000, 4_000));
  s.wire(page, free(20_000, 8_000), free(24_000, 9_000));
  s.continuation(page, 'P1', 20_000, 12_000);
  s.junction(page, 90_000, 4_000);
  return s.state();
}

describe('Regeln je Fachrichtung', () => {
  it.each(['fluid', 'process', 'singleLine'] as const)(
    '%s: nur Regeln aus RulesOnEveryPage melden',
    (kind) => {
      const messages = check(faulty(kind), {
        enabled: { ...everyRule, 'article.deviceWithoutArticle': false },
      }).messages;
      const codes = [...new Set(messages.map((m) => m.code))].sort();
      const expected: RuleCode[] = [
        'connection.offGrid',
        'continuation.unpaired',
        'device.missingDesignation',
        'page.objectOutsideSheet',
        'page.symbolOverlap',
        'page.titleMissing',
        'wire.notOrthogonal',
        'wire.overlap',
      ];
      // Freie Enden: im Übersichtsplan erlaubt, sonst Warnung.
      if (kind !== 'singleLine') expected.push('wire.openEnd');
      for (const code of expected) expect(codes, code).toContain(code);
      const allowed: readonly RuleCode[] = RulesOnEveryPage;
      expect(codes.filter((c) => !allowed.includes(c))).toEqual([]);
      expect(codes.includes('wire.openEnd')).toBe(kind !== 'singleLine');
      for (const m of messages.filter((x) => x.code === 'wire.openEnd'))
        expect(m.severity).toBe('warning');
    },
  );

  it('wire.openEnd: elektrisch Fehler, Fluid Warnung; ausdrückliche Schwere gilt überall', () => {
    const s = new Scenario('t6-open');
    const schematic = pageOfKind(s, 1, 'schematic');
    const overview = pageOfKind(s, 2, 'overview');
    const fluid = pageOfKind(s, 3, 'fluid');
    for (const page of [schematic, overview, fluid])
      s.wire(page, free(4_000, 4_000), free(8_000, 4_000));
    const state = s.state();
    expect(messagesOf(state, 'wire.openEnd').map((m) => m.severity)).toEqual([
      'error',
      'error',
      'warning',
    ]);
    expect(
      messagesOf(state, 'wire.openEnd', { severity: { 'wire.openEnd': 'info' } }).map(
        (m) => m.severity,
      ),
    ).toEqual(['info', 'info', 'info']);
  });

  it('continuation.unpaired: gleicher Name auf Fluid- und Stromlaufseite zählt getrennt', () => {
    const s = new Scenario('t6-cont');
    const schematic = pageOfKind(s, 1, 'schematic');
    const fluid = pageOfKind(s, 2, 'fluid');
    s.continuation(schematic, 'X1', 4_000, 4_000);
    s.continuation(fluid, 'X1', 4_000, 4_000);
    expect(messagesOf(s.state(), 'continuation.unpaired')).toHaveLength(2);
    s.continuation(fluid, 'X1', 8_000, 4_000);
    const rest = messagesOf(s.state(), 'continuation.unpaired');
    expect(rest).toHaveLength(1);
    expect(rest[0]?.targets[0]).toMatchObject({ pageId: schematic.id });
  });

  it('eigene Regel mit Objektart Leitung sieht nur Leitungen elektrischer Seiten', () => {
    const s = new Scenario('t6-custom');
    const schematic = pageOfKind(s, 1, 'schematic');
    const wire = s.wire(schematic, free(4_000, 4_000), free(8_000, 4_000));
    for (const [i, kind] of (['singleLine', 'fluid', 'process'] as const).entries())
      s.wire(pageOfKind(s, i + 2, kind), free(4_000, 4_000), free(8_000, 4_000));
    const rule: CustomRule = {
      id: '00000000-0000-4000-9000-000000000006',
      name: 'Leitung ohne Nummer',
      enabled: true,
      severity: 'warning',
      object: 'wire',
      combine: 'all',
      conditions: [{ field: 'number', propertyKey: '', operator: 'isEmpty', value: '' }],
      message: 'ohne Nummer',
    };
    const state = s.state();
    const withRule = { ...state, customRules: new Map([[rule.id, rule]]) };
    const report = evaluateRules(inputOf(withRule), {
      enabled: Object.fromEntries(RuleCodes.map((c) => [c, c === 'custom.rule'])),
    }).report;
    expect(report.messages.map((m) => m.targets[0])).toEqual([
      expect.objectContaining({ objectId: wire.id }),
    ]);
  });

  it('Betriebsmittel nur im Fluidplan: keine Buchstabenmeldung; elektrisch weiter', () => {
    const s = new Scenario('t6-letter');
    main(s, pageOfKind(s, 1, 'fluid'), otherSymbols.fluid, 'ZZ1', 4_000, 4_000);
    const electrical = main(
      s,
      pageOfKind(s, 2, 'schematic'),
      testSymbols.coil,
      'ZZ2',
      4_000,
      4_000,
    );
    expect(messagesOf(s.state(), 'norm.letterCode').map((m) => m.targets[0])).toEqual([
      { type: 'device', deviceId: electrical.deviceId },
    ]);
  });

  it.each([
    ['fluid', otherSymbols.fluid],
    ['singleLine', otherSymbols.single],
  ] as const)('Gerät nur auf %s: die Artikelregeln melden wie elektrisch', (kind, definition) => {
    const s = new Scenario(`t6-article-${kind}`);
    const page = pageOfKind(s, 1, kind);
    const bare = main(s, page, definition, 'ZZ1', 4_000, 4_000);
    const withArticle = main(s, page, definition, 'ZZ2', 8_000, 8_000);
    const golden = buildGoldenArticle().snapshot;
    const [template, second] = golden.articles;
    const [first] = golden.articleAssignments;
    if (template === undefined || second === undefined || first === undefined) {
      throw new Error('golden');
    }
    const deviceId = def(withArticle.deviceId ?? undefined);
    const used = {
      ...template,
      accessories: [{ manufacturer: template.manufacturer, orderNumber: 'FEHLT', quantity: 1 }],
    };
    const unused = { ...template, id: second.id, orderNumber: 'UNBENUTZT' };
    const assignment = {
      ...first,
      articleId: used.id,
      target: { kind: 'device' as const, id: deviceId },
    };
    const state = {
      ...s.state(),
      articles: new Map([used, unused].map((a) => [a.id, a])),
      articleAssignments: new Map([[assignment.id, assignment]]),
      getAssignmentIds: (target: { id: string }) =>
        target.id === withArticle.deviceId ? [assignment.id] : [],
      getArticleAssignmentIds: (id: string) => (id === used.id ? [assignment.id] : []),
    };
    expect(messagesOf(state, 'article.deviceWithoutArticle').map((m) => m.targets[0])).toEqual([
      { type: 'device', deviceId: bare.deviceId },
    ]);
    expect(messagesOf(state, 'article.accessoryMissing').map((m) => m.targets[0])).toEqual([
      { type: 'device', deviceId: withArticle.deviceId },
    ]);
    expect(messagesOf(state, 'article.unusedProjectArticle').map((m) => m.targets[0])).toEqual([
      { type: 'article', articleId: unused.id },
    ]);
  });

  it('ohne andere Fachrichtung ist die elektrische Sicht der Kontext selbst', () => {
    const s = new Scenario('t6-identity');
    pageOfKind(s, 1, 'overview');
    const ctx = createCheckContext(inputOf(s.state()), undefined);
    expect(ctx.electrical()).toBe(ctx);
    pageOfKind(s, 2, 'fluid');
    const mixed = createCheckContext(inputOf(s.state()), undefined);
    expect(mixed.electrical()).not.toBe(mixed);
    expect(mixed.electrical().pages.map((p) => p.kind)).toEqual(['overview']);
    expect(mixed.electrical().electrical()).toBe(mixed.electrical());
  });

  it('Druckschalter als pressureSwitch mit einem Anschluss: kein Kontaktpol', () => {
    const definition: SymbolDefinition = {
      ...testSymbols.coil,
      key: 'test.fluid.pressure.switch',
      representation: 'fluid',
      functionKind: 'pressureSwitch',
      connections: testSymbols.coil.connections.slice(0, 1),
    };
    expect(resolveContactPoles(definition)).toEqual([]);
    const s = new Scenario('t6-pressure');
    main(s, pageOfKind(s, 1, 'fluid'), definition, 'BP1', 4_000, 4_000);
    const report = runRuleCheck(inputOf(s.state()), { enabled: everyRule });
    const allowed: readonly RuleCode[] = RulesOnEveryPage;
    expect(report.messages.filter((m) => !allowed.includes(m.code))).toEqual([]);
  });
});
