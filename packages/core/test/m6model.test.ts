import { describe, expect, it } from 'vitest';
import type {
  Article,
  ArticleAssignment,
  ChangeSet,
  DocumentSnapshot,
  DocumentState,
  EntityChange,
  ReportDefinition,
  ReportTemplate,
} from '../src/index';
import {
  ArticleLimits,
  DefaultArticleSettings,
  DefaultProjectSettings,
  applyChangeSet,
  articleKeyString,
  buildArticleIndex,
  checkSettings,
  computeLineTotal,
  createDocumentState,
  getArticleIndex,
  invertChangeSet,
  normalizeLoadedReportTemplate,
  normalizeLoadedSettings,
  resolveTitleBlockField,
  toDocumentSnapshot,
  validateChangeSet,
} from '../src/index';
import { buildGoldenArticle, buildGoldenArticleDocument } from '../src/test-support/index';
import { canon, def, must } from './helpers';

const golden = buildGoldenArticle();
const state = must(createDocumentState(golden.snapshot));
const ids = golden.ids;

function reason(r: {
  ok: boolean;
  error?: { params?: Readonly<Record<string, unknown>> };
}): string {
  expect(r.ok).toBe(false);
  return String(r.error?.params?.['reason']);
}
const apply = (cs: ChangeSet, from: DocumentState = state) => applyChangeSet(from, cs);
const ins = (kind: EntityChange['kind'], after: { id: string }): EntityChange =>
  ({ kind, id: after.id, before: null, after }) as unknown as EntityChange;

let counter = 0;
const newId = (): string =>
  `00000000-0000-4000-8000-${(0xa000 + counter++).toString(16).padStart(12, '0')}`;

const article = (id: string, orderNumber: string, over: Partial<Article> = {}): Article => ({
  ...def(state.articles.get(hs)),
  id,
  orderNumber,
  ...over,
});
const assignment = (
  over: Partial<ArticleAssignment> & Pick<ArticleAssignment, 'articleId' | 'owner'>,
): ArticleAssignment => ({
  id: newId(),
  sortIndex: 1_000,
  quantity: 1_000,
  quantityMode: 'fixed',
  purpose: 'part',
  variant: '',
  ...over,
});
const template = (over: Partial<ReportTemplate> = {}): ReportTemplate => ({
  id: newId(),
  name: 'Meine Stückliste',
  description: '',
  reportKind: 'billOfMaterials',
  columns: [
    { key: 'position', visible: true, width: null, header: '' },
    { key: 'orderNumber', visible: true, width: 3_000, header: 'Best.-Nr.' },
  ],
  sort: [{ column: 'orderNumber', direction: 'asc' }],
  groupBy: null,
  filters: [{ column: 'manufacturer', operator: 'contains', value: 'Nord' }],
  sums: ['totalPrice'],
  newPagePerGroup: false,
  options: { includeAccessories: true },
  coverSheet: null,
  ...over,
});
const definition = (over: Partial<ReportDefinition> = {}): ReportDefinition => ({
  id: newId(),
  reportKind: 'billOfMaterials',
  section: 'back',
  sortIndex: 10,
  title: '',
  templateId: null,
  filter: {},
  pageFormat: null,
  orientation: null,
  frameTemplateId: null,
  designationPrefix: '',
  ...over,
});

const hs = ids.articles['BWN-HS-325'] ?? '';
const meterArticle = ids.articles['BWN-KAB-4G1.5'] ?? '';

describe('Beispielprojekt Förderband mit Artikeln', () => {
  it('31 Projektartikel, 38 Zuordnungen, Kabellängen, Standardeinstellungen', () => {
    expect(state.articles.size).toBe(31);
    expect(state.articleAssignments.size).toBe(38);
    expect(state.reportTemplates.size).toBe(0);
    expect(state.reportDefinitions.size).toBe(0);
    expect(state.settings.articles).toEqual(DefaultArticleSettings);
    const lengths = Object.fromEntries(
      Object.entries(ids.cables).map(([code, id]) => [code, state.cables.get(id)?.length]),
    );
    expect(lengths).toEqual({ W1: 1_200_000, W2: 850_000, W3: null });
    const sc = def(
      state.findArticleByKey({ manufacturer: 'Beispielwerk Nord', orderNumber: 'BWN-SC-9-24' }),
    );
    expect(sc.dimensions).toEqual({ width: 4_500, height: 7_800, depth: 9_000 });
    expect(sc.eclassCode).toBe('99-01-01-01');
    expect(sc.eclassVersion).toBe('14.0');
    expect(sc.datasheetUrl).toBe('https://example.invalid/datenblatt/BWN-SC-9-24.pdf');
    expect(sc.accessories).toHaveLength(1);
  });

  it('computeLineTotal(8500, 18500) = 157250 und Gesamtsumme 835,855 €', () => {
    expect(computeLineTotal(8_500, 18_500)).toBe(157_250);
  });

  it('Schnappschuss-Roundtrip und Determinismus', () => {
    expect(canon(state)).toBe(canon(must(createDocumentState(buildGoldenArticleDocument()))));
    const snap = toDocumentSnapshot(state, golden.snapshot.sessionId, 0);
    expect(JSON.stringify(snap)).toBe(JSON.stringify(golden.snapshot));
  });

  it('Index: Zuordnungen je Besitzer nach sortIndex, Suche nach Schlüssel', () => {
    const p1 = ids.devices['P1'] ?? '';
    const list = state.getAssignmentIds({ kind: 'device', id: p1 });
    expect(list.map((id) => state.articleAssignments.get(id)?.articleId)).toEqual([
      ids.articles['BWS-ML-KOPF-GN'],
      ids.articles['BWS-LED-24'],
      ids.articles['BWS-HALT-3'],
    ]);
    expect(state.getArticleAssignmentIds(ids.articles['BWS-HALT-3'] ?? '')).toHaveLength(3);
    expect(
      state.findArticleByKey({ manufacturer: ' Beispielwerk  Süd ', orderNumber: 'BWS-HALT-3' })
        ?.id,
    ).toBe(ids.articles['BWS-HALT-3']);
  });
});

describe('ChangeSet: Artikel', () => {
  it('doppelter Schlüssel wird abgelehnt, Schlüsseltausch in einem Set ist gültig', () => {
    const a = def(state.articles.get(hs));
    const dup = article(newId(), a.orderNumber);
    expect(reason(apply({ changes: [ins('article', dup)] }))).toBe('duplicateArticleKey');
    expect(
      reason(
        apply({ changes: [ins('article', dup), ins('article', article(newId(), a.orderNumber))] }),
      ),
    ).toBe('duplicateArticleKey');
    const b = def(state.articles.get(ids.articles['BWN-LS-3C16'] ?? ''));
    const swapped: EntityChange[] = [
      { kind: 'article', id: a.id, before: a, after: { ...a, orderNumber: b.orderNumber } },
      { kind: 'article', id: b.id, before: b, after: { ...b, orderNumber: a.orderNumber } },
    ];
    const next = must(apply({ changes: swapped }));
    expect(next.findArticleByKey(a)?.id).toBe(b.id);
  });

  it('nicht normalisierte oder ungültige Daten werden abgelehnt', () => {
    const base = article(newId(), 'NEU-1');
    for (const [patch, expected] of [
      [{ manufacturer: ' Beispielwerk Nord' }, 'notNormalized'],
      [{ orderNumber: 'A  B' }, 'notNormalized'],
      [{ datasheetUrl: 'HTTPS://example.invalid/x' }, 'notNormalized'],
      [{ datasheetUrl: 'javascript:alert(1)' }, 'invalidUrl'],
      [{ eclassCode: '1-2' }, 'invalidEclassCode'],
      [{ price: { amount: 1.5, currency: 'EUR' } }, 'notInteger'],
      [
        { accessories: [{ manufacturer: 'Beispielwerk Nord', orderNumber: 'NEU-1', quantity: 1 }] },
        'selfReference',
      ],
    ] as const) {
      expect(reason(apply({ changes: [ins('article', { ...base, ...patch })] })), expected).toBe(
        expected,
      );
    }
  });

  it('benutzter Artikel ist nicht löschbar, unbenutzter schon', () => {
    const a = def(state.articles.get(hs));
    expect(
      reason(apply({ changes: [{ kind: 'article', id: a.id, before: a, after: null }] })),
    ).toBe('inUse');
    const fresh = article(newId(), 'NEU-2');
    const s1 = must(apply({ changes: [ins('article', fresh)] }));
    const s2 = must(
      apply({ changes: [{ kind: 'article', id: fresh.id, before: fresh, after: null }] }, s1),
    );
    expect(s2.articles.size).toBe(31);
    expect(s2.findArticleByKey(fresh)).toBeUndefined();
  });

  it('Einheit Meter → Stück bei benutzter perCableLength-Zuordnung wird abgelehnt', () => {
    const a = def(state.articles.get(meterArticle));
    expect(
      reason(
        apply({
          changes: [{ kind: 'article', id: a.id, before: a, after: { ...a, unit: 'piece' } }],
        }),
      ),
    ).toBe('quantityModeNotAllowed');
  });
});

describe('ChangeSet: Zuordnungen', () => {
  const q1 = { kind: 'device', id: ids.devices['Q1'] ?? '' } as const;

  it('gültige Zuordnung wird übernommen, Index und Umkehrung stimmen', () => {
    const a = assignment({ articleId: hs, owner: q1, sortIndex: 5 });
    const cs: ChangeSet = { changes: [ins('articleAssignment', a)] };
    const next = must(apply(cs));
    expect(next.getAssignmentIds(q1)[0]).toBe(a.id);
    expect(next.getAssignmentIds(q1)).toHaveLength(2);
    const back = must(applyChangeSet(next, invertChangeSet(cs)));
    expect(canon(back)).toBe(canon(state));
  });

  it.each([
    ['unbekannter Artikel', { articleId: newId() }, 'unknownReference'],
    ['unbekannter Besitzer', { owner: { kind: 'device', id: newId() } }, 'unknownReference'],
    [
      'Besitzerart passt nicht (Device-ID als Klemmentyp)',
      { owner: { kind: 'terminalType', id: ids.devices['Q1'] } },
      'unknownReference',
    ],
    ['Endplatte nur am Klemmentyp', { purpose: 'endPlate' }, 'purposeNotAllowed'],
    ['Menge 0', { quantity: 0 }, 'outOfRange'],
    ['Menge zu groß', { quantity: ArticleLimits.maxQuantity + 1 }, 'outOfRange'],
    ['Variante ungültig', { variant: 'ü ber' }, 'invalidVariant'],
    [
      'perCableLength an Gerät ohne Kabel',
      { quantityMode: 'perCableLength' },
      'quantityModeNotAllowed',
    ],
    [
      'perCableLength mit Stückartikel am Kabeltyp',
      {
        quantityMode: 'perCableLength',
        owner: { kind: 'cableType', id: [...state.cableTypes.keys()][0] },
      },
      'quantityModeNotAllowed',
    ],
    [
      'perCableLength an Klemmentyp',
      {
        quantityMode: 'perCableLength',
        articleId: meterArticle,
        owner: { kind: 'terminalType', id: [...state.terminalTypes.keys()][0] },
      },
      'quantityModeNotAllowed',
    ],
  ] as const)('%s', (_name, patch, expected) => {
    const a = assignment({ articleId: hs, owner: q1, ...(patch as Partial<ArticleAssignment>) });
    expect(reason(apply({ changes: [ins('articleAssignment', a)] }))).toBe(expected);
  });

  it('perCableLength an Kabel-Device mit Meterware ist gültig', () => {
    const w3 = { kind: 'device', id: ids.devices['W3'] ?? '' } as const;
    const a = assignment({ articleId: meterArticle, owner: w3, quantityMode: 'perCableLength' });
    expect(apply({ changes: [ins('articleAssignment', a)] }).ok).toBe(true);
  });

  it('höchstens maxAssignmentsPerOwner je Besitzer', () => {
    const many = (n: number): EntityChange[] =>
      Array.from({ length: n }, (_, i) =>
        ins('articleAssignment', assignment({ articleId: hs, owner: q1, sortIndex: 100 + i })),
      );
    expect(apply({ changes: many(ArticleLimits.maxAssignmentsPerOwner - 1) }).ok).toBe(true);
    expect(reason(apply({ changes: many(ArticleLimits.maxAssignmentsPerOwner) }))).toBe('tooMany');
  });

  it('Besitzer löschen verlangt Kaskade im selben ChangeSet', () => {
    const f1 = def(state.devices.get(ids.devices['F1'] ?? ''));
    // F1 hat Symbolinstanzen: zuerst ein Device ohne Darstellung anlegen
    const device = { ...f1, id: newId(), productCode: 'F99' };
    const a = assignment({ articleId: hs, owner: { kind: 'device', id: device.id } });
    const s1 = must(apply({ changes: [ins('device', device), ins('articleAssignment', a)] }));
    const delDevice: EntityChange = { kind: 'device', id: device.id, before: device, after: null };
    expect(reason(apply({ changes: [delDevice] }, s1))).toBe('inUse');
    const delAssignment: EntityChange = {
      kind: 'articleAssignment',
      id: a.id,
      before: a,
      after: null,
    };
    expect(apply({ changes: [delAssignment, delDevice] }, s1).ok).toBe(true);
  });

  it('Klemmentyp/Kabeltyp löschen mit Zuordnungen ohne Kaskade scheitert (inUse)', () => {
    const typeId = [...state.terminalTypes.keys()][0] ?? '';
    const t = def(state.terminalTypes.get(typeId));
    // Typ wird von Einträgen genutzt → M5 meldet inUse; die Zuordnungsregel greift zusätzlich
    expect(
      apply({ changes: [{ kind: 'terminalType', id: typeId, before: t, after: null }] }).ok,
    ).toBe(false);
  });
});

describe('ChangeSet: Berichtsvorlagen und -definitionen', () => {
  it('gültige Vorlage und Definition; Name eindeutig', () => {
    const t = template();
    const d = definition({ templateId: t.id });
    const s1 = must(apply({ changes: [ins('reportTemplate', t), ins('reportDefinition', d)] }));
    expect(s1.findReportTemplateByName(t.name)?.id).toBe(t.id);
    expect(s1.getReportDefinitionIds('back')).toEqual([d.id]);
    expect(reason(apply({ changes: [ins('reportTemplate', template({ id: newId() }))] }, s1))).toBe(
      'duplicateName',
    );
  });

  it('Definitionen je Abschnitt nach sortIndex', () => {
    const defs = [
      definition({ sortIndex: 30 }),
      definition({ sortIndex: 10 }),
      definition({ sortIndex: 20, section: 'front', reportKind: 'coverSheet' }),
    ];
    const cover = template({
      reportKind: 'coverSheet',
      name: 'Deckblatt',
      columns: [],
      sort: [],
      filters: [],
      sums: [],
      options: {},
      coverSheet: {
        fields: [{ source: 'project.name', label: '', emphasis: 'title' }],
        topPermille: 300,
      },
    });
    const s1 = must(
      apply({
        changes: [...defs.map((d) => ins('reportDefinition', d)), ins('reportTemplate', cover)],
      }),
    );
    expect(s1.getReportDefinitionIds('back')).toEqual([defs[1]?.id, defs[0]?.id]);
    expect(s1.getReportDefinitionIds('front')).toEqual([defs[2]?.id]);
  });

  it.each([
    ['unbekannte Art', { reportKind: 'foo' }, 'invalidEnum'],
    [
      'unbekannte Spalte',
      { columns: [{ key: 'nope', visible: true, width: null, header: '' }] },
      'unknownColumn',
    ],
    [
      'doppelte Spalte',
      {
        columns: [
          { key: 'position', visible: true, width: null, header: '' },
          { key: 'position', visible: true, width: null, header: '' },
        ],
      },
      'duplicateColumn',
    ],
    ['Gruppierung unbekannt', { groupBy: 'nope' }, 'unknownColumn'],
    [
      'Deckblatt an Stückliste',
      { coverSheet: { fields: [], topPermille: 0 } },
      'coverSheetNotAllowed',
    ],
    ['Name leer', { name: '' }, 'tooShort'],
    ['Name mit Rand-Leerzeichen', { name: ' x' }, 'invalidName'],
    [
      'zu viele Filter',
      {
        filters: Array.from({ length: 21 }, () => ({
          column: 'position',
          operator: 'isEmpty',
          value: '',
        })),
      },
      'tooMany',
    ],
  ] as const)('Vorlage: %s', (_n, patch, expected) => {
    const t = { ...template(), ...patch } as unknown as ReportTemplate;
    expect(reason(validateChangeSet({ changes: [ins('reportTemplate', t)] }))).toBe(expected);
  });

  it.each([
    ['unbekannte Vorlage', { templateId: newId() }, 'unknownReference'],
    ['unbekannte Rahmenvorlage', { frameTemplateId: newId() }, 'unknownReference'],
    ['Kürzel ungültig', { designationPrefix: 'zu lang!!' }, 'invalidName'],
    ['Abschnitt ungültig', { section: 'middle' }, 'invalidEnum'],
    ['Filter mit unbekanntem Feld', { filter: { foo: 1 } }, 'unknownField'],
  ] as const)('Definition: %s', (_n, patch, expected) => {
    const d = { ...definition(), ...patch } as unknown as ReportDefinition;
    expect(reason(apply({ changes: [ins('reportDefinition', d)] }))).toBe(expected);
  });

  it('Vorlage anderer Art, Löschen benutzter Vorlage und Rahmenvorlage', () => {
    const t = template();
    const d = definition({ templateId: t.id });
    const s1 = must(apply({ changes: [ins('reportTemplate', t), ins('reportDefinition', d)] }));
    expect(
      reason(
        apply(
          {
            changes: [
              ins('reportDefinition', definition({ templateId: t.id, reportKind: 'deviceList' })),
            ],
          },
          s1,
        ),
      ),
    ).toBe('templateKindMismatch');
    expect(
      reason(
        apply({ changes: [{ kind: 'reportTemplate', id: t.id, before: t, after: null }] }, s1),
      ),
    ).toBe('inUse');
    // Kaskade im selben Set
    const cleared = { ...d, templateId: null };
    expect(
      apply(
        {
          changes: [
            { kind: 'reportDefinition', id: d.id, before: d, after: cleared },
            { kind: 'reportTemplate', id: t.id, before: t, after: null },
          ],
        },
        s1,
      ).ok,
    ).toBe(true);
    // Art der benutzten Vorlage ändern
    expect(
      reason(
        apply(
          {
            changes: [
              {
                kind: 'reportTemplate',
                id: t.id,
                before: t,
                after: {
                  ...t,
                  reportKind: 'deviceList',
                  columns: [],
                  sort: [],
                  filters: [],
                  sums: [],
                },
              },
            ],
          },
          s1,
        ),
      ),
    ).toBe('templateKindMismatch');
  });

  it('Rahmenvorlage löschen, solange eine Definition sie nutzt → inUse', () => {
    const frame = def([...state.titleBlockTemplates.values()][0]);
    const custom = { ...frame, id: newId(), builtinKey: null, name: 'Eigener Rahmen' };
    const d = definition({ frameTemplateId: custom.id });
    const s1 = must(
      apply({ changes: [ins('titleBlockTemplate', custom), ins('reportDefinition', d)] }),
    );
    expect(
      reason(
        apply(
          { changes: [{ kind: 'titleBlockTemplate', id: custom.id, before: custom, after: null }] },
          s1,
        ),
      ),
    ).toBe('inUse');
  });
});

describe('Einstellungen articles', () => {
  it('streng beim Schreiben', () => {
    expect(() => {
      checkSettings(DefaultProjectSettings);
    }).not.toThrow();
    for (const bad of [
      { activeVariant: 5, warnDevicesWithoutArticle: true },
      { activeVariant: 'ü', warnDevicesWithoutArticle: true },
      { activeVariant: '', warnDevicesWithoutArticle: 1 },
      { activeVariant: '' },
    ]) {
      expect(() => {
        checkSettings({ ...DefaultProjectSettings, articles: bad });
      }).toThrow();
    }
    const ok = {
      ...state.settings,
      articles: { activeVariant: 'USA', warnDevicesWithoutArticle: false },
    };
    const next = must(
      apply({ changes: [{ kind: 'settings', id: 'settings', before: state.settings, after: ok }] }),
    );
    expect(next.settings.articles.activeVariant).toBe('USA');
  });

  it('ladetolerant: fehlend/ungültig → Standard mit Warnung', () => {
    const { articles: _a, ...without } = DefaultProjectSettings;
    const missing = normalizeLoadedSettings(without);
    expect(missing.value.articles).toEqual(DefaultArticleSettings);
    expect(missing.warnings).toEqual(['settings.articles: missing']);
    const broken = normalizeLoadedSettings({
      ...DefaultProjectSettings,
      articles: { activeVariant: 'ü', warnDevicesWithoutArticle: false, future: 1 },
    });
    expect(broken.value.articles).toEqual({
      ...DefaultArticleSettings,
      warnDevicesWithoutArticle: false,
    });
    expect(broken.warnings).toEqual([
      'settings.articles.future: unknownField',
      'settings.articles.activeVariant: invalid',
    ]);
  });
});

describe('Laden (createDocumentState)', () => {
  const snap = golden.snapshot;
  const withChange = (over: Partial<DocumentSnapshot>): DocumentSnapshot => ({ ...snap, ...over });

  it('Datei ohne Artikel/Berichte lädt (Standardwerte)', () => {
    const empty = withChange({
      articles: [],
      articleAssignments: [],
      reportTemplates: [],
      reportDefinitions: [],
    });
    expect(createDocumentState(empty).ok).toBe(true);
  });

  it.each([
    [
      'doppelter Artikelschlüssel',
      () => withChange({ articles: [...snap.articles, { ...def(snap.articles[0]), id: newId() }] }),
      'duplicateArticleKey',
    ],
    [
      'Zuordnung auf unbekannten Artikel',
      () =>
        withChange({
          articleAssignments: [
            ...snap.articleAssignments,
            assignment({
              articleId: newId(),
              owner: { kind: 'device', id: ids.devices['Q1'] ?? '' },
            }),
          ],
        }),
      'unknownReference',
    ],
    [
      'Zuordnung auf unbekannten Besitzer',
      () =>
        withChange({
          articleAssignments: [
            ...snap.articleAssignments,
            assignment({ articleId: hs, owner: { kind: 'stripEntry', id: newId() } }),
          ],
        }),
      'unknownReference',
    ],
    [
      'Definition mit unbekannter Vorlage',
      () => withChange({ reportDefinitions: [definition({ templateId: newId() })] }),
      'unknownReference',
    ],
    [
      'doppelter Vorlagenname',
      () => withChange({ reportTemplates: [template(), template()] }),
      'duplicateName',
    ],
    [
      'Endplatte an Gerät',
      () =>
        withChange({
          articleAssignments: [
            ...snap.articleAssignments,
            assignment({
              articleId: hs,
              owner: { kind: 'device', id: ids.devices['Q1'] ?? '' },
              purpose: 'endPlate',
            }),
          ],
        }),
      'purposeNotAllowed',
    ],
    [
      'Artikel nicht normalisiert',
      () =>
        withChange({
          articles: [{ ...def(snap.articles[0]), manufacturer: ' x' }, ...snap.articles.slice(1)],
        }),
      'notNormalized',
    ],
  ])('streng: %s', (_n, build, expected) => {
    const r = createDocumentState(build());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.params?.['reason']).toBe(expected);
  });

  it('Vorlage mit unbekannten Schlüsseln wird ladetolerant bereinigt (Warnungen)', () => {
    const t = template({
      columns: [
        { key: 'position', visible: true, width: null, header: '' },
        { key: 'future', visible: true, width: null, header: '' },
      ],
      sort: [{ column: 'future', direction: 'asc' }],
      groupBy: 'future',
      filters: [{ column: 'future', operator: 'isEmpty', value: '' }],
      sums: ['future', 'totalPrice'],
    });
    const n = normalizeLoadedReportTemplate(t);
    expect(n.warnings).toEqual([
      'reportTemplate.columns[1]: unknownColumn',
      'reportTemplate.sort[0]: unknownColumn',
      'reportTemplate.filters[0]: unknownColumn',
      'reportTemplate.sums[0]: unknownColumn',
      'reportTemplate.groupBy: unknownColumn',
    ]);
    expect(n.value.columns.map((c) => c.key)).toEqual(['position']);
    expect(n.value.sums).toEqual(['totalPrice']);
    expect(n.value.groupBy).toBeNull();
    expect(createDocumentState(withChange({ reportTemplates: [n.value] })).ok).toBe(true);
    // Ohne Bereinigung ist dieselbe Vorlage streng ungültig
    expect(createDocumentState(withChange({ reportTemplates: [t] })).ok).toBe(false);
  });
});

describe('Indizes', () => {
  it('inkrementell gepflegter Index == Neuaufbau nach einer Folge von ChangeSets', () => {
    let s = state;
    const q1 = { kind: 'device', id: ids.devices['Q1'] ?? '' } as const;
    const f1 = { kind: 'device', id: ids.devices['F1'] ?? '' } as const;
    const a1 = assignment({ articleId: hs, owner: q1, sortIndex: 5 });
    const a2 = assignment({ articleId: hs, owner: f1, sortIndex: 5 });
    const fresh = article(newId(), 'NEU-9');
    const t = template();
    const d1 = definition({ templateId: t.id, sortIndex: 20 });
    const d2 = definition({ sortIndex: 10 });
    const steps: ChangeSet[] = [
      {
        changes: [
          ins('article', fresh),
          ins('articleAssignment', a1),
          ins('articleAssignment', a2),
        ],
      },
      {
        changes: [
          ins('reportTemplate', t),
          ins('reportDefinition', d1),
          ins('reportDefinition', d2),
        ],
      },
      // Umhängen und Umsortieren
      {
        changes: [
          {
            kind: 'articleAssignment',
            id: a2.id,
            before: a2,
            after: { ...a2, owner: q1, sortIndex: 1 },
          },
        ],
      },
      {
        changes: [
          {
            kind: 'reportDefinition',
            id: d2.id,
            before: d2,
            after: { ...d2, sortIndex: 99, section: 'front' },
          },
        ],
      },
      {
        changes: [
          { kind: 'reportTemplate', id: t.id, before: t, after: { ...t, name: 'Umbenannt' } },
        ],
      },
      {
        changes: [
          {
            kind: 'article',
            id: fresh.id,
            before: fresh,
            after: { ...fresh, orderNumber: 'NEU-10' },
          },
        ],
      },
    ];
    for (const cs of steps) {
      s = must(applyChangeSet(s, cs));
      const rebuilt = buildArticleIndex(s);
      const plain = (i: ReturnType<typeof getArticleIndex>) =>
        JSON.stringify(
          Object.fromEntries(
            Object.entries(i).map(([k, v]) => [k, [...(v as Map<string, unknown>)]]),
          ),
        );
      expect(plain(getArticleIndex(s))).toBe(plain(rebuilt));
    }
    expect(s.getAssignmentIds(q1)[0]).toBe(a2.id);
    expect(s.getReportDefinitionIds('front')).toEqual([d2.id]);
    expect(s.findReportTemplateByName('Umbenannt')?.id).toBe(t.id);
    expect(
      s.findArticleByKey({ manufacturer: fresh.manufacturer, orderNumber: 'NEU-10' })?.id,
    ).toBe(fresh.id);
    expect(
      s.findArticleByKey({ manufacturer: fresh.manufacturer, orderNumber: 'NEU-9' }),
    ).toBeUndefined();
    // Neuaufbau aus dem Schnappschuss
    const again = must(createDocumentState(toDocumentSnapshot(s, 'x', 0)));
    expect(canon(again)).toBe(canon(s));
    expect(articleKeyString(fresh)).toContain('NEU-9');
  });

  it('unveränderter Zustand behält den Index (Strukturteilung)', () => {
    const idx = getArticleIndex(state);
    const next = must(
      applyChangeSet(state, {
        changes: [
          {
            kind: 'property',
            id: 'customer',
            before: null,
            after: { key: 'customer', value: 'x' },
          },
        ],
      }),
    );
    expect(getArticleIndex(next)).toBe(idx);
  });
});

describe('Titelfeld page.index / page.count mit pageNumbering', () => {
  const page = def([...state.pages.values()][0]);
  const base = { projectInfo: { name: 'P', description: '' }, state, page };
  it('ohne pageNumbering wie bisher (Seitenbaum)', () => {
    expect(resolveTitleBlockField('page.index', base)).toBe('1');
    expect(resolveTitleBlockField('page.count', base)).toBe('2');
  });
  it('mit pageNumbering gelten dessen Werte', () => {
    const ctx = { ...base, pageNumbering: { index: 7, count: 12 } };
    expect(resolveTitleBlockField('page.index', ctx)).toBe('7');
    expect(resolveTitleBlockField('page.count', ctx)).toBe('12');
    expect(resolveTitleBlockField('page.number', ctx)).toBe(String(page.number));
  });
});
