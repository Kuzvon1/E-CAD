import { describe, expect, it } from 'vitest';
import type { ArticleAssignment, DocumentState } from '../src/index';
import { applyChangeSet, resolveArticleUsages } from '../src/index';
import { goldenArticles, goldenState } from './articlesHelpers';
import { def, must } from './helpers';

const g = goldenArticles();
const state = goldenState();
const orderOf = new Map([...state.articles.values()].map((a) => [a.id, a.orderNumber] as const));

/** Menge je Bestellnummer (Summe aller Verwendungen) in Stück bzw. m. */
function totals(s: DocumentState, variant?: string): Record<string, number> {
  const m = resolveArticleUsages(s, { variant });
  const out: Record<string, number> = {};
  for (const u of m.usages) {
    const k = s.articles.get(u.articleId)?.orderNumber ?? '?';
    out[k] = (out[k] ?? 0) + u.quantity / 1000;
  }
  return out;
}

describe('resolveArticleUsages – Förderband', () => {
  const t = totals(state);

  it('Klemmen erben über den Typ (einmal je Klemme), Endplatten über die vorangehende Klemme', () => {
    expect(t['BWN-DK-2.5']).toBe(9);
    expect(t['BWN-DK-4']).toBe(3);
    expect(t['BWN-DS-2.5']).toBe(1);
    expect(t['BWN-AP-2.5']).toBe(2);
    expect(t['BWN-AP-4']).toBe(1);
    expect(t['BWN-EW-35']).toBe(6);
    expect(t['BWN-TP-2.5']).toBe(1);
    expect(t['BWN-SB-10']).toBe(1);
  });
  it('Mehrfachartikel und gemeinsame Artikel', () => {
    expect(t['BWS-HALT-3']).toBe(3);
    expect(t['BWS-LED-24']).toBe(1);
    expect(t['BWN-SC-9-24']).toBe(1);
  });
  it('Zubehör (Hersteller leer = wie Hauptartikel) wird mitgezählt', () => {
    expect(t['BWN-HB-11']).toBe(1);
    expect(t['BWS-BW-M12']).toBe(1);
    const acc = resolveArticleUsages(state).usages.filter((u) => u.origin === 'accessory');
    expect(acc).toHaveLength(2);
    expect(acc.every((u) => u.accessoryOf !== null)).toBe(true);
  });
  it('Kabel nach Länge in m; fehlende Länge → Menge 0 und Warnung', () => {
    expect(t['BWN-KAB-4G1.5']).toBe(12);
    expect(t['BWN-KAB-4X0.75-C']).toBe(8.5);
    expect(t['BWS-KAB-3X0.34']).toBe(0);
    const m = resolveArticleUsages(state);
    expect(m.warnings.map((w) => [w.code, w.params['cable']])).toEqual([
      ['cableLengthMissing', '-W3'],
    ]);
    const cableUsages = m.usages.filter((u) => u.origin === 'cableType');
    expect(cableUsages).toHaveLength(3);
  });
  it('Variante USA ersetzt den Motor; Grundausführung ohne USA-Artikel', () => {
    expect(t['BWN-MOT-075']).toBe(1);
    expect(t['BWN-MOT-075-US']).toBeUndefined();
    const usa = totals(state, 'USA');
    expect(usa['BWN-MOT-075']).toBeUndefined();
    expect(usa['BWN-MOT-075-US']).toBe(1);
    expect(usa['BWN-HS-325']).toBe(1);
    expect(resolveArticleUsages(state, { variant: 'USA' }).variant).toBe('USA');
  });
  it('Projektvariante aus den Einstellungen', () => {
    const s = must(
      applyChangeSet(state, {
        changes: [
          {
            kind: 'settings',
            id: 'settings',
            before: state.settings,
            after: {
              ...state.settings,
              articles: { ...state.settings.articles, activeVariant: 'USA' },
            },
          } as never,
        ],
      }),
    );
    expect(resolveArticleUsages(s).variant).toBe('USA');
    expect(totals(s)['BWN-MOT-075-US']).toBe(1);
  });
  it('Zuordnung der Verwendungen zum Device der Leiste/des Kabels', () => {
    const m = resolveArticleUsages(state);
    const dk25 = m.usages.filter((u) => orderOf.get(u.articleId) === 'BWN-DK-2.5');
    expect(new Set(dk25.map((u) => u.deviceId))).toEqual(
      new Set([g.ids.devices['X2'], g.ids.devices['X3']]),
    );
    expect(dk25.every((u) => u.stripEntryId !== null)).toBe(true);
    const sb = m.usages.find((u) => orderOf.get(u.articleId) === 'BWN-SB-10');
    expect(sb?.bridgeId).not.toBeNull();
    const kab = m.usages.find((u) => orderOf.get(u.articleId) === 'BWN-KAB-4G1.5');
    expect(kab?.deviceId).toBe(g.ids.devices['W1']);
  });
  it('ist deterministisch und nach Contract sortiert', () => {
    expect(JSON.stringify(resolveArticleUsages(state))).toBe(
      JSON.stringify(resolveArticleUsages(goldenState())),
    );
  });
});

describe('resolveArticleUsages – Tabellenfälle', () => {
  const owner = (kind: ArticleAssignment['owner']['kind'], id: string) => ({ kind, id });
  const typeId = def(
    [...state.terminalTypes.values()].find((x) => x.name === 'Durchgangsklemme 2,5 mm²'),
  ).id;
  const entry = [...state.stripEntries.values()].find(
    (e) => e.kind === 'terminal' && e.terminalTypeId === typeId,
  );
  const dk4 = def(g.ids.articles['BWN-DK-4']);

  function withAssignment(
    a: Partial<ArticleAssignment> & Pick<ArticleAssignment, 'owner' | 'articleId'>,
  ) {
    const full: ArticleAssignment = {
      id: 'cccccccc-0000-4000-8000-000000000001',
      sortIndex: 10,
      quantity: 1000,
      quantityMode: 'fixed',
      purpose: 'part',
      variant: '',
      ...a,
    };
    return must(
      applyChangeSet(state, {
        changes: [{ kind: 'articleAssignment', id: full.id, before: null, after: full }],
      }),
    );
  }

  it('eigene Zuordnung ersetzt die geerbte vollständig', () => {
    expect(entry).toBeDefined();
    const s = withAssignment({
      owner: owner('stripEntry', def(entry).id),
      articleId: dk4,
      quantity: 2000,
    });
    const t = totals(s);
    expect(t['BWN-DK-2.5']).toBe(8);
    expect(t['BWN-DK-4']).toBe(5);
  });
  it('Variante: eigene Zuordnung der Variante gilt, sonst Grundausführung', () => {
    const s = withAssignment({
      owner: owner('stripEntry', def(entry).id),
      articleId: dk4,
      variant: 'USA',
    });
    expect(totals(s)['BWN-DK-2.5']).toBe(9); // Grundausführung: geerbt
    const usa = totals(s, 'USA');
    expect(usa['BWN-DK-2.5']).toBe(8);
    expect(usa['BWN-DK-4']).toBe(4);
  });
  it('Zubehör fehlt im Projekt → Warnung accessoryMissing', () => {
    const base = def(state.articles.get(def(g.ids.articles['BWN-SC-9-24'])));
    const s = must(
      applyChangeSet(state, {
        changes: [
          {
            kind: 'article',
            id: base.id,
            before: base,
            after: {
              ...base,
              accessories: [{ manufacturer: '', orderNumber: 'GIBT-ES-NICHT', quantity: 1000 }],
            },
          },
        ],
      }),
    );
    const m = resolveArticleUsages(s);
    expect(m.warnings.some((w) => w.code === 'accessoryMissing')).toBe(true);
    expect(totals(s)['BWN-HB-11']).toBeUndefined();
  });
  it('Zubehörmenge: Hauptmenge × Zubehörmenge, gerundet halb auf', () => {
    const base = def(state.articles.get(def(g.ids.articles['BWN-SC-9-24'])));
    const s0 = must(
      applyChangeSet(state, {
        changes: [
          {
            kind: 'article',
            id: base.id,
            before: base,
            after: {
              ...base,
              accessories: [{ manufacturer: '', orderNumber: 'BWN-HB-11', quantity: 1500 }],
            },
          },
        ],
      }),
    );
    expect(totals(s0)['BWN-HB-11']).toBe(1.5);
  });
  it('Rundung perCableLength: 1,5 × 1001 mm = 1,5015 → 1,502 m (halb auf)', () => {
    const w1 = def([...state.cables.values()].find((c) => c.deviceId === g.ids.devices['W1']));
    const t0 = must(
      applyChangeSet(state, {
        changes: [{ kind: 'cable', id: w1.id, before: w1, after: { ...w1, length: 1001 } }],
      }),
    );
    const typeAssign = def(
      [...t0.articleAssignments.values()].find(
        (a) => a.articleId === g.ids.articles['BWN-KAB-4G1.5'],
      ),
    );
    const t1 = must(
      applyChangeSet(t0, {
        changes: [
          {
            kind: 'articleAssignment',
            id: typeAssign.id,
            before: typeAssign,
            after: { ...typeAssign, quantity: 1500 },
          },
        ],
      }),
    );
    expect(totals(t1)['BWN-KAB-4G1.5']).toBe(1.502);
  });
  it('Endplatte ohne vorangehende Klemme mit Typ → Warnung endPlateWithoutType', () => {
    const strip = def(
      [...state.terminalStrips.values()].find((s) => s.deviceId === g.ids.devices['X2']),
    );
    const ids = state.getStripEntryIds(strip.id);
    const first = def(state.stripEntries.get(def(ids[0])));
    const plate = def(
      [...state.stripEntries.values()].find(
        (e) => e.kind === 'accessory' && e.accessory === 'endPlate' && e.stripId === strip.id,
      ),
    );
    // Endplatte an den Leistenanfang schieben
    const s = must(
      applyChangeSet(state, {
        changes: [
          {
            kind: 'stripEntry',
            id: plate.id,
            before: plate,
            after: { ...plate, sortIndex: first.sortIndex - 5 },
          },
        ],
      }),
    );
    const m = resolveArticleUsages(s);
    expect(m.warnings.filter((w) => w.code === 'endPlateWithoutType')).toHaveLength(1);
  });
  it('Warnung deviceWithoutArticle nur mit Einstellung', () => {
    const d = def([...state.devices.values()].find((x) => x.productCode === 'K1'));
    const own = [...state.articleAssignments.values()].filter(
      (a) => a.owner.kind === 'device' && a.owner.id === d.id,
    );
    const s = must(
      applyChangeSet(state, {
        changes: own.map((a) => ({ kind: 'articleAssignment', id: a.id, before: a, after: null })),
      } as never),
    );
    const m = resolveArticleUsages(s);
    expect(m.warnings.filter((w) => w.code === 'deviceWithoutArticle')).toEqual([
      { code: 'deviceWithoutArticle', deviceId: d.id, params: { device: '-K1' } },
    ]);
    const off = must(
      applyChangeSet(s, {
        changes: [
          {
            kind: 'settings',
            id: 'settings',
            before: s.settings,
            after: {
              ...s.settings,
              articles: { ...s.settings.articles, warnDevicesWithoutArticle: false },
            },
          } as never,
        ],
      }),
    );
    expect(resolveArticleUsages(off).warnings.some((w) => w.code === 'deviceWithoutArticle')).toBe(
      false,
    );
  });
});
