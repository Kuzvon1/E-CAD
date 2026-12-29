import { createDevice, createDocumentState, createPage, createPotential, ok } from '@ecad/core';
import {
  buildEmptySnapshot,
  buildGoldenArticle,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import type { EcadDocumentApi, RuleMessage } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { createI18n } from '../../shared/i18n';
import { DocumentAdapter } from '../document/DocumentAdapter';
import {
  checkProject,
  codesOf,
  DefaultRuleFilter,
  displayParams,
  groupRows,
  locationOf,
  messageText,
  setRuleTextLanguage,
  resolveJump,
  type RuleRow,
} from './ruleCheckView';

async function adapterWithPage(): Promise<DocumentAdapter> {
  const api = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(buildEmptySnapshot({ sessionId: 's1' }))),
    applyChanges: (request: { baseRevision: number }) =>
      Promise.resolve(ok({ revision: request.baseRevision + 1 })),
    flushCompleted: () => Promise.resolve(ok(null)),
  } as unknown as EcadDocumentApi;
  const adapter = new DocumentAdapter({
    api,
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
    onError: () => undefined,
  });
  await adapter.load();
  adapter.execute(createPage({ title: 'S1' }));
  return adapter;
}

const message = (over: Partial<RuleMessage>): RuleMessage => ({
  code: 'wire.openEnd',
  severity: 'error',
  messageKey: 'ruleCheck.wire.openEnd',
  params: { net: 'L1', ends: 1 },
  targets: [],
  key: 'k',
  ...over,
});

describe('Meldungsfenster: Texte, Filter, Sprungziele (M3 T9)', () => {
  it('übersetzt den rohen Objektart-Schlüssel anchorKind (de/en)', () => {
    const de = createI18n('de');
    const t = (key: string, params?: Record<string, unknown>) =>
      params === undefined ? de.t(key) : de.t(key, params);
    expect(displayParams(t, { anchorKind: 'symbol', anchor: '-K1:13' })).toEqual({
      anchorKind: 'Anschluss',
      anchor: '-K1:13',
    });
    // sonstige Objektarten über die Titel des Eigenschaftenfensters
    expect(displayParams(t, { anchorKind: 'wire' })['anchorKind']).toBe('Leitung');
    const m = message({
      code: 'wire.crossesAnchor',
      severity: 'warning',
      messageKey: 'ruleCheck.wire.crossesAnchor',
      params: { net: 'L1', anchorKind: 'potentialConnector', anchor: 'N' },
    });
    expect(messageText(t, m)).toBe(
      'Leitung im Netz „L1“ läuft über Potenzialverbinder N, ohne dort verbunden zu sein.',
    );
    const en = createI18n('en');
    expect(
      messageText((key, params) => (params === undefined ? en.t(key) : en.t(key, params)), m),
    ).toBe('Wire in net "L1" runs across potential connector N without being connected there.');
  });

  it('gruppiert nach Schwere und filtert nach Schwere, Code und Text', () => {
    const rows: RuleRow[] = [
      { index: 0, message: message({ key: 'a' }), text: 'Offenes Ende L1', location: '/1' },
      {
        index: 1,
        message: message({ key: 'b', code: 'connection.open', severity: 'warning' }),
        text: 'Anschluss -K1:13',
        location: '/2',
      },
      {
        index: 2,
        message: message({ key: 'c', code: 'net.potentialsMerged', severity: 'info' }),
        text: 'Netz mehrere Potenziale',
        location: '/2',
      },
    ];
    expect(groupRows(rows, DefaultRuleFilter).map((g) => [g.severity, g.rows.length])).toEqual([
      ['error', 1],
      ['warning', 1],
      ['info', 1],
    ]);
    expect(
      groupRows(rows, {
        ...DefaultRuleFilter,
        severities: new Set(['warning', 'info'] as const),
      }).map((g) => g.severity),
    ).toEqual(['warning', 'info']);
    expect(
      groupRows(rows, { ...DefaultRuleFilter, code: 'connection.open' }).flatMap((g) =>
        g.rows.map((r) => r.message.key),
      ),
    ).toEqual(['b']);
    expect(
      groupRows(rows, { ...DefaultRuleFilter, text: '/2' }).flatMap((g) =>
        g.rows.map((r) => r.message.key),
      ),
    ).toEqual(['b', 'c']);
    expect(
      groupRows(rows, { ...DefaultRuleFilter, text: 'k1' }).flatMap((g) =>
        g.rows.map((r) => r.message.key),
      ),
    ).toEqual(['b']);
    expect(codesOf(rows.map((r) => r.message))).toEqual([
      'connection.open',
      'wire.openEnd',
      'net.potentialsMerged',
    ]);
  });

  it('Sprungziele: Betriebsmittel → erste Darstellung, Potenzial, gelöschtes Ziel → null; Netzcodes heben hervor', async () => {
    const adapter = await adapterWithPage();
    const created = adapter.execute(
      createPotential({
        name: 'L1',
        type: 'L',
        voltage: '',
        description: '',
        defaultColor: null,
        defaultCrossSection: null,
      }),
    );
    if (!created.ok) throw new Error('Potenzial');
    const potentialId = created.value.changes.find((c) => c.kind === 'potential')?.id ?? '';
    const device = adapter.execute(
      createDevice({
        functionNodeId: null,
        locationNodeId: null,
        productCode: '',
        description: '',
        properties: {},
      }),
    );
    if (!device.ok) throw new Error('Betriebsmittel');
    const deviceId = device.value.changes.find((c) => c.kind === 'device')?.id ?? '';
    const state = adapter.state;
    const model = adapter.connectivity;
    if (state === null || model === null) throw new Error('kein Zustand');

    // unbenutztes Potenzial: Ziel ist das Potenzial
    const { report } = checkProject(state, model);
    const unused = report.messages.find((m) => m.code === 'potential.unused');
    if (unused === undefined) throw new Error('potential.unused erwartet');
    expect(resolveJump(state, unused)).toEqual({ type: 'potential', potentialId });
    expect(locationOf(state, unused, new Map())).toBe('L1');

    // Betriebsmittel ohne Darstellung: kein Sprungziel
    expect(resolveJump(state, message({ targets: [{ type: 'device', deviceId }] }))).toBeNull();
    // gelöschtes Objekt: nächstes auflösbares Ziel
    expect(
      resolveJump(
        state,
        message({
          code: 'net.shortCircuit',
          targets: [
            { type: 'object', pageId: 'x', objectId: 'weg' },
            { type: 'potential', potentialId },
          ],
        }),
      ),
    ).toEqual({ type: 'potential', potentialId });
    expect(
      resolveJump(state, message({ targets: [{ type: 'object', pageId: 'x', objectId: 'weg' }] })),
    ).toBeNull();
  });
});

describe('Meldungsfenster: Sprungziel Artikel (M6)', () => {
  it('löst den Artikel auf, ohne Ort; gelöschter Artikel hat kein Ziel', () => {
    const state = createDocumentState(buildGoldenArticle().snapshot);
    if (!state.ok) throw new Error('state');
    const articleId = [...state.value.articles.keys()][0] ?? '';
    const m = message({
      code: 'article.unusedProjectArticle',
      targets: [{ type: 'article', articleId }],
    });
    expect(resolveJump(state.value, m)).toEqual({ type: 'article', articleId });
    expect(locationOf(state.value, m, new Map())).toBe('');
    const gone = message({ targets: [{ type: 'article', articleId: 'weg' }] });
    expect(resolveJump(state.value, gone)).toBeNull();
  });
});

describe('Schrankmeldungen (M8)', () => {
  it('setzen in deutscher Oberfläche ein Dezimalkomma', () => {
    const t = (key: string): string => (key === 'cabinet.decimalSeparator' ? ',' : key);
    const params = { name: 'Schrank 1.1', number: '2.5', numbers: '0.5 / 10' };
    expect(displayParams(t, params, 'cabinet.clearance')).toEqual({
      name: 'Schrank 1.1',
      number: '2,5',
      numbers: '0,5 / 10',
    });
    expect(displayParams(t, params, 'wireNumber.duplicate')).toEqual(params);
  });
});

describe('Meldungsfenster: Seite, Projekt, Schrifthöhe (M10 T8)', () => {
  it('springt zur Seite; Projektmeldungen haben kein Ziel', async () => {
    const adapter = await adapterWithPage();
    const state = adapter.state;
    const pageId = [...(state?.pages.keys() ?? [])][0];
    if (state === null || pageId === undefined) throw new Error('Seite erwartet');
    const m = message({
      code: 'page.empty',
      severity: 'info',
      targets: [{ type: 'page', pageId }],
    });
    expect(resolveJump(state, m)).toEqual({ type: 'page', pageId });
    expect(locationOf(state, m, new Map([[pageId, '/1']]))).toBe('/1');
    expect(resolveJump(state, message({ targets: [{ type: 'project' }] }))).toBeNull();
  });

  it('schreibt die Schrifthöhe in der Sprache mit Dezimalkomma', () => {
    const de = createI18n('de');
    const t = (key: string, params?: Record<string, unknown>) =>
      params === undefined ? de.t(key) : de.t(key, params);
    expect(displayParams(t, { number: 1.8, numbers: 2.5 }, 'norm.textHeight')).toMatchObject({
      number: '1,8',
      numbers: '2,5',
    });
  });
});

describe('messageText: je Meldung und Sprache nur einmal übersetzt', () => {
  it('merkt den Text, bis die Sprache wechselt; ohne gemeldete Sprache nie', () => {
    let calls = 0;
    const t = (prefix: string) => (key: string) => {
      calls++;
      return `${prefix}:${key}`;
    };
    const m = message({ params: {} });
    expect(messageText(t('a'), m)).toBe('a:ruleCheck.wire.openEnd');
    expect(messageText(t('b'), m)).toBe('b:ruleCheck.wire.openEnd');
    setRuleTextLanguage('de');
    try {
      expect(messageText(t('de'), m)).toBe('de:ruleCheck.wire.openEnd');
      calls = 0;
      expect(messageText(t('de'), m)).toBe('de:ruleCheck.wire.openEnd');
      expect(calls).toBe(0);
      setRuleTextLanguage('en');
      expect(messageText(t('en'), m)).toBe('en:ruleCheck.wire.openEnd');
    } finally {
      setRuleTextLanguage(null);
    }
  });
});
