import {
  articleCommandFactories,
  assignCabinetMaterial,
  createDocumentEditor,
  resolveArticleUsages,
  toDocumentSnapshot,
  type Article,
  type ArticleReportBuildContext,
  type BillOfMaterialsModel,
  type Command,
  type DocumentSnapshot,
  type DocumentState,
} from '@ecad/core';
import { buildGoldenCabinet } from '@ecad/core/test-support';
import { readProjectJson, writeProjectJson } from '@ecad/io';
import { describe, expect, it } from 'vitest';
import expected from '../../core/test/fixtures/m12/schrank-material.expected.json';
import {
  buildBillOfMaterials,
  buildProjectPageOrder,
  createReportBuildContext,
  formatReportTable,
  reportTableToCsv,
} from '../src/index';
import { projectInfo } from './articles';
import { stateOf } from './foerderband';

/**
 * M12 (ADR 0078): Schienen und Kanäle in der Stückliste. Erwartungswerte von Hand gerechnet
 * (`core/test/fixtures/m12`).
 */
const railId = '00000000-0000-4000-8000-00000000a001';
const ductId = '00000000-0000-4000-8000-00000000a002';

const article = (
  id: string,
  orderNumber: string,
  unit: Article['unit'],
  amount: number,
): Article => ({
  id,
  manufacturer: 'Beispielwerk Nord',
  orderNumber,
  typeDesignation: '',
  description: orderNumber,
  category: '',
  unit,
  price: { amount, currency: 'EUR' },
  dimensions: { width: null, height: null, depth: null },
  datasheetUrl: '',
  eclassCode: '',
  eclassVersion: '',
  accessories: [],
  properties: {},
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('fehlt im Beispielschrank');
  return value;
}

const context = (state: DocumentState): ArticleReportBuildContext => ({
  ...createReportBuildContext(state),
  usages: resolveArticleUsages(state),
  pageOrder: buildProjectPageOrder(state, new Map()),
  projectInfo,
});

function stateWith(
  units: readonly [Article['unit'], Article['unit']],
  assign: boolean,
  extend: (s: DocumentSnapshot) => DocumentSnapshot = (s) => s,
): DocumentState {
  const { snapshot } = buildGoldenCabinet();
  const editor = createDocumentEditor(
    stateOf(
      extend({
        ...snapshot,
        articles: [
          ...snapshot.articles,
          article(railId, 'M12-SCHIENE', units[0], 45_000),
          article(ductId, 'M12-KANAL', units[1], 120_000),
        ],
      }),
    ),
    { generateId: () => '12121212-0000-4000-8000-000000000001' },
  );
  if (assign) {
    const run = (command: Command): void => {
      const r = editor.execute(command);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
    };
    run(
      assignCabinetMaterial({ profile: { kind: 'rail', profileWidth: 3500 }, articleId: railId }),
    );
    run(
      assignCabinetMaterial({
        profile: { kind: 'duct', faceWidth: 4000, depth: 6000 },
        articleId: ductId,
      }),
    );
  }
  return editor.getState();
}

const bom = (state: DocumentState, grouping: 'none' | 'location' = 'location') =>
  buildBillOfMaterials(context(state), { grouping, includeAccessories: true });

const material = (model: BillOfMaterialsModel) =>
  model.groups.flatMap((g) => g.lines.filter((l) => l.orderNumber.startsWith('M12-')));

const total = (model: BillOfMaterialsModel): number =>
  model.totals.find((t) => t.currency === 'EUR')?.amount ?? 0;

describe('Stückliste mit Schienen und Kanälen (M12)', () => {
  it('nach Ort gruppiert, Meterware und Stück, mit Preis wie von Hand gerechnet', () => {
    const state = stateWith(['meter', 'piece'], true);
    const model = bom(state);
    const group = model.groups.find((g) => g.lines.some((l) => l.articleId === railId));
    expect(group?.key).toBe('+S1');
    expect(
      material(model).map((l) => ({
        orderNumber: l.orderNumber,
        unit: l.unit,
        quantity: l.quantity,
        totalPrice: l.totalPrice,
      })),
    ).toEqual([...expected.bom].sort((a, b) => a.orderNumber.localeCompare(b.orderNumber)));
    expect(total(model) - total(bom(stateWith(['meter', 'piece'], false)))).toBe(
      expected.materialTotal,
    );
    const rows = reportTableToCsv(
      formatReportTable(model, { language: 'de', decimalSeparator: ',' }),
    ).rows.filter((r) => r.some((c) => c === 'M12-SCHIENE'));
    expect(rows[0]).toContain('1,26');
    expect(rows[0]).toContain('5,67');
  });

  it('vertauschte Einheiten: Stückzahl bzw. Meter', () => {
    const model = bom(stateWith(['piece', 'meter'], true), 'none');
    expect(
      material(model).map((l) => ({
        orderNumber: l.orderNumber,
        quantity: l.quantity,
        totalPrice: l.totalPrice,
      })),
    ).toEqual(
      [...expected.swappedUnits].sort((a, b) => a.orderNumber.localeCompare(b.orderNumber)),
    );
  });

  it('zwei Schränke: je Ort eine eigene Zeile', () => {
    const second = (s: DocumentSnapshot): DocumentSnapshot => {
      const { ids } = buildGoldenCabinet();
      const motor = s.structureNodes.find((n) => n.aspect === 'location' && n.code === 'M1');
      const cabinet = required(s.cabinets[0]);
      const surface = required(s.cabinetSurfaces[0]);
      const rail = required(s.cabinetRails.find((r) => r.id === ids.rails['TS1']));
      const cabinetId = '00000000-0000-4000-8000-00000000b001';
      const surfaceId = '00000000-0000-4000-8000-00000000b002';
      return {
        ...s,
        cabinets: [
          ...s.cabinets,
          { ...cabinet, id: cabinetId, name: 'Klemmenkasten', locationNodeId: motor?.id ?? null },
        ],
        cabinetSurfaces: [...s.cabinetSurfaces, { ...surface, id: surfaceId, cabinetId }],
        cabinetRails: [
          ...s.cabinetRails,
          { ...rail, id: '00000000-0000-4000-8000-00000000b003', surfaceId, length: 20_000 },
        ],
      };
    };
    const model = bom(stateWith(['meter', 'piece'], true, second));
    const rails = model.groups.flatMap((g) =>
      g.lines.filter((l) => l.articleId === railId).map((l) => [g.key, l.quantity, l.totalPrice]),
    );
    // 200 mm = 0,200 m × 4,50 EUR = 0,90 EUR
    expect(rails).toEqual([
      ['+M1', 200, 9000],
      ['+S1', 1260, 56700],
    ]);
  });

  it('Zubehör eines Kanalartikels zählt mit; fehlendes wird gemeldet', () => {
    const withCover = (orderNumber: string) => (s: DocumentSnapshot) => ({
      ...s,
      articles: s.articles.map((a) =>
        a.id === ductId
          ? { ...a, accessories: [{ manufacturer: '', orderNumber, quantity: 1000 }] }
          : a,
      ),
    });
    const found = bom(stateWith(['meter', 'piece'], true, withCover('M12-SCHIENE')), 'none');
    // 1260 aus den Schienen und je Kanal eins: 5000
    expect(material(found).find((l) => l.articleId === railId)?.quantity).toBe(6260);
    const missing = bom(stateWith(['meter', 'piece'], true, withCover('FEHLT')), 'none');
    expect(missing.warnings).toContainEqual(
      expect.objectContaining({ messageKey: 'warnings.accessoryMissing' }),
    );
  });

  it('ohne Merkmal ist die Stückliste unverändert gegenüber einem Projekt ohne Schrank', () => {
    const state = stateWith(['meter', 'piece'], false);
    const bare = stateWith(['meter', 'piece'], false, (s) => ({
      ...s,
      cabinets: [],
      cabinetSurfaces: [],
      cabinetRails: [],
      cabinetDucts: [],
      cabinetPlacements: [],
      pageObjects: s.pageObjects.filter((o) => !('surfaceId' in o)),
    }));
    for (const grouping of ['none', 'location'] as const) {
      expect(JSON.stringify(bom(state, grouping))).toBe(JSON.stringify(bom(bare, grouping)));
    }
  });

  it('Projektvariante und JSON-Export mit Import ändern das Material nicht (M12 T10)', () => {
    const base = stateWith(['meter', 'piece'], true);
    const editor = createDocumentEditor(base, {
      generateId: () => '13131313-0000-4000-8000-000000000001',
    });
    const before = bom(base);
    const set = editor.execute(
      articleCommandFactories.setArticleSettings({ activeVariant: 'USA' }),
    );
    if (!set.ok) throw new Error(JSON.stringify(set.error));
    const variant = editor.getState();
    const lines = (model: BillOfMaterialsModel) =>
      material(model).map((l) => [l.orderNumber, l.quantity, l.totalPrice]);
    const variantBom = buildBillOfMaterials(
      { ...context(variant), usages: resolveArticleUsages(variant, { variant: 'USA' }) },
      { grouping: 'location', includeAccessories: true },
    );
    expect(lines(variantBom)).toEqual(lines(before));
    expect(lines(before).length).toBeGreaterThan(0);

    const written = writeProjectJson({
      name: 'Material',
      description: '',
      snapshot: toDocumentSnapshot(variant, 'x', 0),
    });
    if (!written.ok) throw new Error(JSON.stringify(written.error));
    const read = readProjectJson(written.value);
    if (!read.ok) throw new Error(JSON.stringify(read.error));
    const imported = stateOf(read.value.snapshot);
    expect(imported.settings.articles.activeVariant).toBe('USA');
    const importedBom = buildBillOfMaterials(
      { ...context(imported), usages: resolveArticleUsages(imported, { variant: 'USA' }) },
      { grouping: 'location', includeAccessories: true },
    );
    expect(importedBom).toEqual(variantBom);
  });
});
