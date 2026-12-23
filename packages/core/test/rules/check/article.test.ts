import { describe, expect, it } from 'vitest';
import type {
  Article,
  ArticleAssignment,
  ArticleRuleCode,
  DocumentSnapshot,
  DocumentState,
  EntityId,
} from '../../../src/index';
import {
  ArticleRuleCodes,
  createDocumentState,
  resolveArticleUsages,
  RuleDefinitions,
} from '../../../src/index';
import { buildGoldenArticle } from '../../../src/test-support/index';
import { CIRCUITS, circuitState } from '../../connectivity/circuitHelpers';
import { check } from './helpers';

/**
 * Regelprüfung Artikel (M6 T9): je Regel positiv/negativ, Beispielprojekt „Förderband mit Artikeln“,
 * M3-Schaltungen (ohne Artikel).
 */

const never = (): never => {
  throw new Error('keine Schaltung');
};
const golden = buildGoldenArticle();
const { ids } = golden;

const allOn = Object.fromEntries(ArticleRuleCodes.map((c) => [c, true])) as Record<
  ArticleRuleCode,
  boolean
>;

function build(edit: (s: DocumentSnapshot) => DocumentSnapshot): DocumentState {
  const r = createDocumentState(edit(golden.snapshot));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const articleMessages = (state: DocumentState, code?: ArticleRuleCode) =>
  check(state, { enabled: allOn }).messages.filter((m) =>
    code === undefined ? (ArticleRuleCodes as readonly string[]).includes(m.code) : m.code === code,
  );

const withSettings =
  (patch: { activeVariant?: string; warnDevicesWithoutArticle?: boolean }) =>
  (s: DocumentSnapshot): DocumentSnapshot => ({
    ...s,
    settings: { ...s.settings, articles: { ...s.settings.articles, ...patch } },
  });

const withoutAssignments =
  (pred: (a: ArticleAssignment) => boolean) =>
  (s: DocumentSnapshot): DocumentSnapshot => ({
    ...s,
    articleAssignments: s.articleAssignments.filter((a) => !pred(a)),
  });

describe('Regeldefinitionen Artikel', () => {
  it('Kategorie article, Standard-Schwere und aktiv', () => {
    for (const code of ArticleRuleCodes) {
      expect(RuleDefinitions[code].category).toBe('article');
      expect(RuleDefinitions[code].enabledByDefault).toBe(true);
    }
    expect(RuleDefinitions['article.accessoryMissing'].defaultSeverity).toBe('warning');
    for (const code of ArticleRuleCodes.filter((c) => c !== 'article.accessoryMissing')) {
      expect(RuleDefinitions[code].defaultSeverity).toBe('info');
    }
  });
});

describe('Beispielprojekt „Förderband mit Artikeln“', () => {
  const base = build((s) => s);

  it('meldet genau article.cableLengthMissing für -W3 (alle Regeln, Standardeinstellung)', () => {
    // M10: Die schwarz gezeichnete N-Leitung des F�rderbands ist ein berechtigter Norm-Hinweis.
    const all = check(base, { enabled: allOn }).messages.filter(
      (m) => m.code !== 'norm.neutralConductorColor',
    );
    expect(all.map((m) => m.code)).toEqual(['article.cableLengthMissing']);
    expect(all[0]?.severity).toBe('info');
    expect(all[0]?.params).toEqual({ device: '=A1+S1-W3' });
    expect(all[0]?.targets).toEqual([{ type: 'device', deviceId: ids.devices['W3'] }]);
  });

  it('auch mit eingeschalteter Warnung „Betriebsmittel ohne Artikel“ kein weiterer Befund', () => {
    const state = build(withSettings({ warnDevicesWithoutArticle: true }));
    expect(articleMessages(state).map((m) => m.code)).toEqual(['article.cableLengthMissing']);
  });
});

describe('article.cableLengthMissing', () => {
  it('positiv: Länge entfernt', () => {
    const state = build((s) => ({
      ...s,
      cables: s.cables.map((c) => (c.deviceId === ids.devices['W1'] ? { ...c, length: null } : c)),
    }));
    const m = articleMessages(state, 'article.cableLengthMissing');
    expect(m.map((x) => x.params['device'])).toEqual(['=A1+S1-W1', '=A1+S1-W3']);
  });

  it('negativ: Länge gesetzt, oder Artikel nicht nach Länge', () => {
    const withLength = build((s) => ({
      ...s,
      cables: s.cables.map((c) => (c.length === null ? { ...c, length: 1_000 } : c)),
    }));
    expect(articleMessages(withLength, 'article.cableLengthMissing')).toEqual([]);
    const fixed = build((s) => ({
      ...s,
      articleAssignments: s.articleAssignments.map((a) =>
        a.quantityMode === 'perCableLength' ? { ...a, quantityMode: 'fixed' } : a,
      ),
    }));
    expect(articleMessages(fixed, 'article.cableLengthMissing')).toEqual([]);
  });
});

describe('article.deviceWithoutArticle', () => {
  const noMotor = withoutAssignments(
    (a) => a.owner.kind === 'device' && a.owner.id === ids.devices['M1'],
  );

  it('positiv: Motor ohne Artikel, Einstellung an', () => {
    const state = build((s) => withSettings({ warnDevicesWithoutArticle: true })(noMotor(s)));
    const m = articleMessages(state, 'article.deviceWithoutArticle');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({
      severity: 'info',
      params: { device: '=A1+M1-M1' },
      targets: [{ type: 'device', deviceId: ids.devices['M1'] }],
    });
  });

  it('negativ: Einstellung aus; Leisten und Kabel nie', () => {
    const off = build((s) => withSettings({ warnDevicesWithoutArticle: false })(noMotor(s)));
    expect(articleMessages(off, 'article.deviceWithoutArticle')).toEqual([]);
    // Leiste -X1 ohne alle Zuordnungen: kein Befund dieser Regel (nur -M1 fehlt)
    const state = build((s) => withSettings({ warnDevicesWithoutArticle: true })(noMotor(s)));
    const devices = articleMessages(state, 'article.deviceWithoutArticle').map(
      (x) => x.params['device'],
    );
    expect(devices).toEqual(['=A1+M1-M1']);
  });

  it('Variante: ohne Grundausführung nur mit aktiver Variante „USA“ versorgt', () => {
    // M1 hat Grund- und USA-Zuordnung; nur Grundausführung entfernt, Variante inaktiv → ohne Artikel.
    const state = build((s) =>
      withSettings({ warnDevicesWithoutArticle: true })(
        withoutAssignments((a) => a.owner.id === ids.devices['M1'] && a.variant === '')(s),
      ),
    );
    expect(articleMessages(state, 'article.deviceWithoutArticle')).toHaveLength(1);
    const usa = build((s) =>
      withSettings({ warnDevicesWithoutArticle: true, activeVariant: 'USA' })(
        withoutAssignments((a) => a.owner.id === ids.devices['M1'] && a.variant === '')(s),
      ),
    );
    expect(articleMessages(usa, 'article.deviceWithoutArticle')).toEqual([]);
  });
});

describe('article.accessoryMissing', () => {
  const missingHb = (s: DocumentSnapshot): DocumentSnapshot => ({
    ...s,
    articles: s.articles.filter((a: Article) => a.orderNumber !== 'BWN-HB-11'),
    articleAssignments: s.articleAssignments.filter(
      (a) => a.articleId !== ids.articles['BWN-HB-11'],
    ),
  });

  it('positiv: Hilfsschalterblock fehlt unter den Projektartikeln (Warnung)', () => {
    const m = articleMessages(build(missingHb), 'article.accessoryMissing');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({
      severity: 'warning',
      params: { device: '=A1+S1-K1', count: 1, name: 'BWN-SC-9-24 → BWN-HB-11' },
      targets: [{ type: 'device', deviceId: ids.devices['K1'] }],
    });
  });

  it('mehrere fehlende Zubehörartikel eines Betriebsmittels: ein Befund, Anzahl', () => {
    const state = build((s) => ({
      ...missingHb(s),
      articles: missingHb(s).articles.map((a) =>
        a.orderNumber === 'BWN-SC-9-24'
          ? {
              ...a,
              accessories: [
                ...a.accessories,
                { manufacturer: '', orderNumber: 'BWN-XX-1', quantity: 1_000 },
              ],
            }
          : a,
      ),
    }));
    const m = articleMessages(state, 'article.accessoryMissing');
    expect(m).toHaveLength(1);
    expect(m[0]?.params).toMatchObject({ count: 2 });
  });

  it('negativ: Zubehör vorhanden (Beispielprojekt)', () => {
    expect(
      articleMessages(
        build((s) => s),
        'article.accessoryMissing',
      ),
    ).toEqual([]);
  });
});

describe('article.endPlateWithoutArticle', () => {
  const stripOf = (code: string): EntityId => {
    const state = build((s) => s);
    const strip = [...state.terminalStrips.values()].find((x) => x.deviceId === ids.devices[code]);
    if (strip === undefined) throw new Error(`Leiste ${code}`);
    return strip.id;
  };

  it('positiv: Endplatten-Artikel am Klemmentyp entfernt → Befund je Leiste', () => {
    const state = build(withoutAssignments((a) => a.purpose === 'endPlate'));
    const m = articleMessages(state, 'article.endPlateWithoutArticle');
    expect(m.length).toBeGreaterThan(0);
    for (const x of m) {
      expect(x.severity).toBe('info');
      expect(x.targets[0]?.type).toBe('device');
      expect(x.params['count']).toBeGreaterThan(0);
    }
    // je Leiste höchstens ein Befund
    expect(new Set(m.map((x) => x.key)).size).toBe(m.length);
  });

  it('negativ: Beispielprojekt (alle Endplatten über den Typ versorgt)', () => {
    expect(
      articleMessages(
        build((s) => s),
        'article.endPlateWithoutArticle',
      ),
    ).toEqual([]);
    expect(stripOf('X1')).toBeTruthy();
  });

  it('negativ: Projekt ganz ohne Leistenartikel meldet nicht je Endplatte', () => {
    const state = build(
      withoutAssignments((a) => a.owner.kind !== 'device' && a.owner.kind !== 'cableType'),
    );
    expect(articleMessages(state, 'article.endPlateWithoutArticle')).toEqual([]);
  });

  it('negativ: Endplatte mit eigener Zuordnung', () => {
    const base = build((s) => s);
    const plates = [...base.stripEntries.values()].filter(
      (e) => e.kind === 'accessory' && e.accessory === 'endPlate',
    );
    expect(plates.length).toBeGreaterThan(0);
    const usages = resolveArticleUsages(base).usages;
    for (const p of plates) expect(usages.some((u) => u.stripEntryId === p.id)).toBe(true);
  });
});

describe('article.unusedProjectArticle', () => {
  const extra: Article = {
    id: '4a22afca-0000-4000-8000-0000000fff01',
    manufacturer: 'Beispielwerk Nord',
    orderNumber: 'BWN-ZZ-1',
    typeDesignation: '',
    description: 'Unbenutzt',
    category: '',
    unit: 'piece',
    price: { amount: 10_000, currency: 'EUR' },
    dimensions: { width: null, height: null, depth: null },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories: [],
    properties: {},
  };

  it('positiv: Artikel ohne Zuordnung', () => {
    const state = build((s) => ({ ...s, articles: [...s.articles, extra] }));
    const m = articleMessages(state, 'article.unusedProjectArticle');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({
      severity: 'info',
      params: { name: 'Beispielwerk Nord BWN-ZZ-1', description: 'Unbenutzt' },
      key: 'article.unusedProjectArticle|4a22afca-0000-4000-8000-0000000fff01',
      targets: [{ type: 'article', articleId: '4a22afca-0000-4000-8000-0000000fff01' }],
    });
  });

  it('negativ: Zubehörartikel ohne eigene Zuordnung gilt als verwendet; Beispielprojekt ohne Befund', () => {
    const base = build((s) => s);
    expect(base.getArticleAssignmentIds(ids.articles['BWN-HB-11'] ?? '')).toEqual([]);
    expect(articleMessages(base, 'article.unusedProjectArticle')).toEqual([]);
  });

  it('Zuordnung nur in nicht aktiver Variante: nicht „unbenutzt“', () => {
    const base = build((s) => s);
    expect(base.getArticleAssignmentIds(ids.articles['BWN-MOT-075-US'] ?? '')).toHaveLength(1);
    expect(articleMessages(base, 'article.unusedProjectArticle')).toEqual([]);
  });

  it('wird der letzte Verweis entfernt, wird der Artikel unbenutzt', () => {
    const state = build(withoutAssignments((a) => a.articleId === ids.articles['BWN-OR-6']));
    const m = articleMessages(state, 'article.unusedProjectArticle');
    expect(m.map((x) => x.params['name'])).toEqual(['Beispielwerk Nord BWN-OR-6']);
  });
});

describe('Schaltungen ohne Artikel (M3)', () => {
  it('article.deviceWithoutArticle meldet jedes Betriebsmittel, nur wenn die Einstellung an ist', () => {
    const state = circuitState(
      CIRCUITS.find((c) => c.name === 'motor-starter') ?? CIRCUITS[0] ?? never(),
    );
    expect(state.devices.size).toBeGreaterThan(0);
    const m = check(state, { enabled: { 'article.deviceWithoutArticle': true } }).messages.filter(
      (x) => x.code === 'article.deviceWithoutArticle',
    );
    expect(m.length).toBe(
      state.settings.articles.warnDevicesWithoutArticle ? state.devices.size : 0,
    );
    for (const x of m) expect(x.severity).toBe('info');
  });

  it('keine anderen Artikelregeln in Schaltungen ohne Artikel', () => {
    for (const c of CIRCUITS) {
      const m = articleMessages(circuitState(c)).filter(
        (x) => x.code !== 'article.deviceWithoutArticle',
      );
      expect(m, c.name).toEqual([]);
    }
  });
});
