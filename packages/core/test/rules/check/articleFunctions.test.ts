import { describe, expect, it } from 'vitest';
import {
  ArticleFunctionRuleCodes,
  articleCommandFactories,
  createPage,
  createStrip,
  setArticleSettings,
  type ArticleFunctionRuleCode,
  type DocumentState,
  type EntityId,
  type RuleMessage,
} from '../../../src/index';
import {
  CO,
  NC,
  NO,
  article,
  assign,
  coil,
  deviceOf,
  drop,
  fn,
  main,
  rename,
} from '../../deviceFunctions/support';
import { def, must } from '../../helpers';
import { bench, type Bench } from '../../wiring/placementHelpers';
import { check, messagesOf } from './helpers';

/** Abnahme B3 (M14): Regeln zu Funktionen am Artikel, je Regel meldet / schweigt / unvollständiger Vorrat. */

const allOn = Object.fromEntries(ArticleFunctionRuleCodes.map((c) => [c, true]));
const codes: readonly string[] = ArticleFunctionRuleCodes;

/** Alle Meldungen der fünf Regeln, `Code Anschluss`; ab Werk ausgeschaltete eingeschaltet. */
function findings(state: DocumentState): RuleMessage[] {
  return check(state, { enabled: allOn }).messages.filter((m) => codes.includes(m.code));
}
const brief = (m: RuleMessage): string =>
  `${m.code.replace('article.', '')} ${String(m.params['connection'] ?? m.params['name'])}`;
const of = (b: Bench): string[] => findings(b.state()).map(brief).sort();

/** Spule K1 mit gezeichneten Kontakten `[Symbol, Namen]`. Artikel erst danach, sonst vergäbe das Programm die Namen. */
function scene(drawn: readonly (readonly [string, string])[]) {
  const b = bench('rules');
  const k1 = deviceOf(drop(b, 'coil.contactor'));
  const contacts = drawn.map(([key, names]) => {
    const o = drop(b, key, k1);
    rename(b, o.id, names);
    return o;
  });
  return { b, k1, contacts };
}
const articleId = (b: Bench, orderNumber: string): EntityId =>
  def([...b.state().articles.values()].find((a) => a.orderNumber === orderNumber)).id;

const contactor = [coil(), main('1/2 3/4 5/6'), ...NO('13/14'), ...NC('21/22')];

describe('article.contactsExceeded', () => {
  it('meldet den Kontakt, für den es keinen mehr gibt, und springt dorthin', () => {
    const { b, k1, contacts } = scene([
      ['contact.no', '13/14'],
      ['contact.no', '43/44'],
    ]);
    assign(b, k1, article('S', contactor));
    const [m, ...rest] = findings(b.state());
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ code: 'article.contactsExceeded', severity: 'warning' });
    expect(m?.params).toEqual({ device: '-K1', connection: '43/44' });
    expect(m?.targets[0]).toMatchObject({
      type: 'object',
      objectId: contacts[1]?.id,
      pageId: b.pageId,
    });
    expect(m?.targets[0]).toHaveProperty('point');
  });

  it('schweigt, wenn ein Hilfskontaktblock den Kontakt bringt', () => {
    const { b, k1 } = scene([
      ['contact.no', '13/14'],
      ['contact.no', '43/44'],
    ]);
    assign(b, k1, article('S', contactor));
    assign(b, k1, article('BLOCK', NO('43/44')));
    expect(of(b)).toEqual([]);
  });

  it('schweigt bei unvollständigem Vorrat: Schütz ohne Angabe, nur der Block hat Funktionen', () => {
    const { b, k1 } = scene([
      ['contactor.main.3p', '1/2/3/4/5/6'],
      ['contact.no', '13/14'],
      ['contact.no', '53/54'],
      ['contact.no', '63/64'],
    ]);
    assign(b, k1, article('S'));
    assign(b, k1, article('BLOCK', NO('53/54')));
    expect(of(b)).toEqual(['withoutFunctions Beispielwerk Nord S']);
  });

  it('schweigt, solange Zubehör im Projekt fehlt; ergänzt und nach Undo zieht die Regel mit', () => {
    const { b, k1 } = scene([
      ['contact.no', '13/14'],
      ['contact.no', '43/44'],
    ]);
    const accessories = [{ manufacturer: '', orderNumber: 'Z', quantity: 1000 }];
    assign(b, k1, article('S', contactor, { accessories }));
    const all = () => check(b.state(), { enabled: allOn }).messages.map((m) => m.code);
    const add = (functions: ReturnType<typeof NO>) =>
      must(
        b.editor.execute(articleCommandFactories.upsertProjectArticles([article('Z', functions)])),
      );
    expect(of(b)).toEqual([]);
    expect(all()).toContain('article.accessoryMissing');
    add([]);
    expect(of(b)).toEqual(['contactsExceeded 43/44']);
    expect(all()).not.toContain('article.accessoryMissing');
    must(b.editor.undo());
    expect(of(b)).toEqual([]);
    add(NO('53/54'));
    expect(of(b)).toEqual(['connectionNameUnknown 43/44']);
    must(b.editor.undo());
    expect(of(b)).toEqual([]);
  });

  it('schweigt bei abgeschnittenem Vorrat (mehr als 50 Stück)', () => {
    const { b, k1 } = scene([['contact.nc', '21/22']]);
    assign(b, k1, article('S', NO('13/14')), { quantity: 51_000 });
    expect(of(b).filter((x) => !x.startsWith('duplicate'))).toEqual([]);
  });

  it('dreipolige Hauptkontakte: je Kontakt eine Meldung', () => {
    const { b, k1 } = scene([['contactor.main.3p', '1/2/3/4/5/6']]);
    assign(b, k1, article('H', [coil(), ...NO('13/14')]));
    expect(of(b)).toEqual(['contactsExceeded 1/2', 'contactsExceeded 3/4', 'contactsExceeded 5/6']);
    expect(new Set(findings(b.state()).map((m) => m.key)).size).toBe(3);
  });
});

describe('article.connectionNameUnknown', () => {
  it('meldet mit dem freien Kontakt', () => {
    const { b, k1, contacts } = scene([['contact.no', '43/44']]);
    assign(b, k1, article('S', contactor));
    const [m, ...rest] = findings(b.state());
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ code: 'article.connectionNameUnknown', severity: 'warning' });
    expect(m?.params).toEqual({ device: '-K1', connection: '43/44', name: '13/14' });
    expect(m?.targets[0]).toMatchObject({ type: 'object', objectId: contacts[0]?.id });
  });

  it('nennt zwei falschen Namen verschiedene freie Kontakte', () => {
    const { b, k1 } = scene([
      ['contact.no', '73/74'],
      ['contact.no', '83/84'],
    ]);
    assign(b, k1, article('S', [coil(), ...NO('13/14 33/34')]));
    expect(findings(b.state()).map((m) => m.params['name'])).toEqual(['13/14', '33/34']);
  });

  it('Wechsler in der Schreibweise des Artikels; ohne Namen die Anschlüsse des Symbols', () => {
    const co = scene([['contact.co', '41/42/44']]);
    assign(co.b, co.k1, article('S', [coil(), ...CO('11/12/14')]));
    expect(findings(co.b.state()).map((m) => m.params)).toEqual([
      { device: '-K1', connection: '41/42/44', name: '11/12/14' },
    ]);
    const empty = scene([['contact.no', '/']]);
    assign(empty.b, empty.k1, article('S', [coil(), ...NO('13/14')]));
    const [m] = findings(empty.b.state());
    expect(m?.code).toBe('article.connectionNameUnknown');
    expect(m?.params['connection']).toMatch(/^#.+\/#.+$/);
  });

  it('schweigt bei passendem Namen und bei unvollständigem Vorrat', () => {
    const good = scene([['contact.no', '13/14']]);
    assign(good.b, good.k1, article('S', contactor));
    expect(of(good.b)).toEqual([]);
    const partial = scene([['contact.no', '43/44']]);
    assign(partial.b, partial.k1, article('S', contactor));
    assign(partial.b, partial.k1, article('OHNE'));
    expect(of(partial.b)).toEqual(['withoutFunctions Beispielwerk Nord OHNE']);
  });
});

describe('article.contactKindMismatch', () => {
  it('meldet 21/22 als Schließer, auch bei unvollständigem Vorrat', () => {
    const { b, k1, contacts } = scene([['contact.no', '21/22']]);
    assign(b, k1, article('S', contactor));
    const [m, ...rest] = findings(b.state());
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ code: 'article.contactKindMismatch', severity: 'warning' });
    expect(m?.params).toEqual({ device: '-K1', connection: '21/22' });
    expect(m?.targets[0]).toMatchObject({ type: 'object', objectId: contacts[0]?.id });
    assign(b, k1, article('OHNE'));
    expect(of(b)).toContain('contactKindMismatch 21/22');
  });

  it('schweigt bei passender Art und bei halb belegtem Wechsler', () => {
    const { b, k1 } = scene([
      ['contact.nc', '21/22'],
      ['contact.no', '31/34'],
    ]);
    assign(b, k1, article('S', [...contactor, ...CO('31/32/34')]));
    expect(of(b)).toEqual([]);
  });

  it('schweigt, wenn es nicht um Kontakte geht oder der Artikel die Kontaktart nicht nennt', () => {
    const time = bench('time');
    const k = deviceOf(drop(time, 'coil.timer.ondelay'));
    assign(time, k, article('T', [coil('A1/A2', 'coil')]));
    expect(of(time)).toEqual([]);
    const breaker = bench('breaker');
    const f = deviceOf(drop(breaker, 'breaker.1p'));
    assign(breaker, f, article('F', [fn('circuitBreaker', '1/2')]));
    expect(of(breaker)).toEqual([]);
  });
});

describe('article.duplicateConnectionName', () => {
  it('Schütz und Block mit 13/14: eine Meldung je Kontakt, Ziel ist der Artikel', () => {
    const { b, k1 } = scene([['contact.no', '13/14']]);
    assign(b, k1, article('S', contactor));
    assign(b, k1, article('BLOCK', [...NO('13/14'), ...NC('21/22'), ...NO('33/34')]));
    const all = findings(b.state());
    expect(all.map(brief).sort()).toEqual([
      'duplicateConnectionName 13/14',
      'duplicateConnectionName 21/22',
    ]);
    expect(new Set(all.map((m) => m.key)).size).toBe(2);
    const m = def(all.find((x) => x.params['connection'] === '13/14'));
    expect(m.params).toEqual({ device: '-K1', connection: '13/14', count: 2 });
    expect(m.targets).toEqual([
      { type: 'article', articleId: articleId(b, 'S') },
      { type: 'article', articleId: articleId(b, 'BLOCK') },
      { type: 'device', deviceId: k1 },
    ]);
  });

  it('Menge 3 zählt dreimal; nur ein gemeinsamer Anschluss wird einzeln genannt', () => {
    const { b, k1 } = scene([]);
    assign(b, k1, article('BLOCK', NO('53/54')), { quantity: 3000 });
    expect(findings(b.state()).map((m) => m.params)).toEqual([
      { device: '-K1', connection: '53/54', count: 3 },
    ]);
    const other = scene([]);
    // Zwischen zwei Artikeln; innerhalb eines Stücks ist ein gemeinsamer Anschluss erlaubt (Wahlschalter).
    assign(other.b, other.k1, article('X', NO('13/14')));
    assign(other.b, other.k1, article('Y', CO('13/15/16')));
    expect(of(other.b)).toEqual(['duplicateConnectionName 13']);
  });

  it('schweigt bei eigenen Namen und meldet auch bei unvollständigem Vorrat', () => {
    const { b, k1 } = scene([]);
    assign(b, k1, article('S', contactor));
    assign(b, k1, article('BLOCK', NO('53/54')));
    expect(of(b)).toEqual([]);
    assign(b, k1, article('ZWEI', NO('53/54')));
    assign(b, k1, article('OHNE'));
    expect(of(b)).toEqual([
      'duplicateConnectionName 53/54',
      'withoutFunctions Beispielwerk Nord OHNE',
    ]);
  });
});

describe('article.withoutFunctions', () => {
  it('ab Werk aus; je Artikel einmal, auch an mehreren Geräten', () => {
    const { b, k1 } = scene([]);
    const k2 = deviceOf(drop(b, 'coil.contactor'));
    for (const id of [k1, k2]) assign(b, id, article('OHNE'));
    expect(check(b.state()).messages.filter((m) => codes.includes(m.code))).toEqual([]);
    const [m, ...rest] = findings(b.state());
    expect(rest).toEqual([]);
    expect(m).toMatchObject({
      code: 'article.withoutFunctions',
      severity: 'info',
      params: { name: 'Beispielwerk Nord OHNE' },
      targets: [{ type: 'article', articleId: articleId(b, 'OHNE') }],
    });
  });

  it('schweigt bei leerer Angabe, an Leisten und für Artikel einer anderen Variante', () => {
    const { b, k1 } = scene([]);
    assign(b, k1, article('KEINE', []));
    must(
      b.editor.execute(
        createStrip({
          kind: 'terminalStrip',
          device: { functionNodeId: null, locationNodeId: null },
        }),
      ),
    );
    const strip = def([...b.state().terminalStrips.values()][0]);
    assign(b, strip.deviceId, article('LEISTE'));
    assign(b, k1, article('B'), { variant: 'B' });
    expect(of(b)).toEqual([]);
    must(b.editor.execute(setArticleSettings({ activeVariant: 'B' })));
    expect(of(b)).toEqual(['withoutFunctions Beispielwerk Nord B']);
  });
});

describe('Gemeinsames', () => {
  it('je Kontakt höchstens eine der ersten drei Regeln', () => {
    const { b, k1, contacts } = scene([
      ['contact.no', '13/14'],
      ['contact.no', '13/14'],
      ['contact.no', '21/22'],
      ['contact.no', '43/44'],
      ['contact.no', '53/54'],
      ['contact.nc', '61/62'],
    ]);
    assign(b, k1, article('S', [...contactor, ...NO('33/34')]));
    const perContact = contacts.map((c) =>
      findings(b.state())
        .filter((m) => m.targets.some((t) => t.type === 'object' && t.objectId === c.id))
        .map(brief),
    );
    expect(perContact).toEqual([
      [],
      [], // doppelt gezeichnet: das meldet device.duplicateConnectionName
      ['contactKindMismatch 21/22'],
      ['connectionNameUnknown 43/44'],
      ['contactsExceeded 53/54'],
      ['contactsExceeded 61/62'],
    ]);
  });

  it('nur die aktive Variante zählt', () => {
    const { b, k1 } = scene([['contact.no', '43/44']]);
    assign(b, k1, article('S', [coil(), ...NO('43/44')]));
    assign(b, k1, article('B', [coil(), ...NC('21/22')]), { variant: 'B' });
    expect(of(b)).toEqual([]);
    must(b.editor.execute(setArticleSettings({ activeVariant: 'B' })));
    expect(of(b)).toEqual(['contactsExceeded 43/44']);
  });

  it('Kontakte auf einer Übersichtsseite zählen nicht', () => {
    const { b, k1 } = scene([['contact.no', '13/14']]);
    must(b.editor.execute(createPage({ kind: 'singleLine' })));
    const page = def([...b.state().pages.values()].find((p) => p.kind === 'singleLine')).id;
    rename(b, drop({ ...b, pageId: page }, 'contact.no', k1).id, '43/44');
    assign(b, k1, article('S', contactor));
    expect(of(b)).toEqual([]);
  });

  it('Seitenauswahl: Befunde anderer Seiten entfallen', () => {
    const { b, k1 } = scene([['contact.no', '43/44']]);
    assign(b, k1, article('S', [...contactor, ...NC('21/22')]));
    assign(b, k1, article('OHNE'), { variant: 'X' });
    must(b.editor.execute(createPage({})));
    const other = def([...b.state().pages.keys()].find((id) => id !== b.pageId));
    const on = (pageId: EntityId, code: ArticleFunctionRuleCode) =>
      messagesOf(b.state(), code, { pageIds: [pageId] }).length;
    for (const code of [
      'article.connectionNameUnknown',
      'article.duplicateConnectionName',
    ] as const) {
      expect(on(b.pageId, code), code).toBe(1);
      expect(on(other, code), code).toBe(0);
    }
  });

  it('Bestand ohne Funktionen meldet nichts', () => {
    const { b, k1 } = scene([
      ['contact.no', '13/14'],
      ['contact.no', '99/98'],
    ]);
    assign(b, k1, article('ALT'));
    expect(check(b.state()).messages.filter((m) => codes.includes(m.code))).toEqual([]);
  });
});
