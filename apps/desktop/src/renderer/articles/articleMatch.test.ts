import {
  articleCommandFactories,
  createDocumentEditor,
  createDocumentState,
  createPage,
  parseFunctionNotation,
  placeSymbol,
  swapArticle,
} from '@ecad/core';
import type {
  ArticleData,
  Command,
  DocumentEditor,
  EntityId,
  SwapArticleInput,
} from '@ecad/core/contracts';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import { builtinLibrary } from '@ecad/symbols';
import { describe, expect, it } from 'vitest';
import { assignmentOptions, countByKind, previewSwap, requiredFor } from './articleMatch';

const newId = createSequentialIdGenerator('00000000-0000-4000-8000-');

function article(orderNumber: string, notation = '', accessories: string[] = []): ArticleData {
  const parsed = parseFunctionNotation(notation);
  if (!parsed.ok) throw new Error(parsed.error.reason);
  return {
    manufacturer: 'Beispiel AG',
    orderNumber,
    typeDesignation: '',
    description: '',
    category: '',
    unit: 'piece',
    price: null,
    dimensions: { width: null, height: null, depth: null },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories: accessories.map((o) => ({ manufacturer: '', orderNumber: o, quantity: 1_000 })),
    properties: {},
    ...(parsed.functions === null ? {} : { functions: parsed.functions }),
  };
}

class Bench {
  readonly editor: DocumentEditor;
  constructor() {
    const state = createDocumentState(buildEmptySnapshot({ sessionId: 's' }));
    if (!state.ok) throw new Error('state');
    this.editor = createDocumentEditor(state.value, { generateId: newId, now: () => 0 });
    this.run(createPage({ title: 'S' }));
  }
  get state() {
    return this.editor.getState();
  }
  run(command: Command): void {
    const r = this.editor.execute(command);
    if (!r.ok) throw new Error(`${command.labelKey}: ${JSON.stringify(r.error)}`);
  }
  /** Schaltzeichen an ein neues oder vorhandenes Gerät; liefert das Gerät. */
  place(key: string, deviceId?: EntityId): EntityId {
    const definition = builtinLibrary.symbols.find((s) => s.key === key);
    const pageId = [...this.state.pages.keys()][0];
    if (definition === undefined || pageId === undefined) throw new Error(key);
    const before = new Set(this.state.devices.keys());
    this.run(
      placeSymbol({
        pageId,
        source: {
          type: 'library',
          libraryId: builtinLibrary.libraryId,
          libraryVersion: builtinLibrary.version,
          connectionGrid: builtinLibrary.connectionGrid,
          definition,
        },
        placement: {
          position: { x: 4_000 + this.state.pageObjects.size * 2_000, y: 10_000 },
          rotation: 0,
          mirrored: false,
        },
        device: deviceId === undefined ? { type: 'new' } : { type: 'existing', deviceId },
      }),
    );
    return deviceId ?? [...this.state.devices.keys()].find((id) => !before.has(id)) ?? '';
  }
  assign(deviceId: EntityId, data: ArticleData, variant = ''): EntityId {
    const before = new Set(this.state.articleAssignments.keys());
    this.run(
      articleCommandFactories.assignArticle({
        owners: [{ kind: 'device', id: deviceId }],
        article: data,
        quantity: 1_000,
        variant,
      }),
    );
    return [...this.state.articleAssignments.keys()].find((id) => !before.has(id)) ?? '';
  }
  preview(input: Omit<SwapArticleInput, 'accessories'>) {
    const r = previewSwap(this.state, { ...input, accessories: [] }, newId);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.value;
  }
}

function relay(b: Bench): EntityId {
  const k1 = b.place('coil.relay');
  b.place('contact.no', k1);
  b.place('contact.nc', k1);
  return k1;
}

describe('Bedarf', () => {
  it('zusätzlich: was die Artikel nicht haben; Tausch: ohne den ersetzten Artikel', () => {
    const b = new Bench();
    const k1 = relay(b);
    expect(countByKind(requiredFor(b.state, k1, null))).toEqual([
      { kind: 'relayCoil', count: 1 },
      { kind: 'contactNO', count: 1 },
      { kind: 'contactNC', count: 1 },
    ]);
    const base = b.assign(k1, article('R', 'Relaisspule A1/A2; S 13/14'));
    expect(countByKind(requiredFor(b.state, k1, null))).toEqual([{ kind: 'contactNC', count: 1 }]);
    expect(requiredFor(b.state, k1, base)).toHaveLength(3);
  });

  it('Zuordnung einer nicht aktiven Variante zählt nicht zum Vorrat', () => {
    const b = new Bench();
    const k1 = relay(b);
    b.assign(k1, article('R', 'Relaisspule A1/A2; S 13/14; Ö 21/22'));
    const other = b.assign(k1, article('V'), 'V1');
    expect(assignmentOptions(b.state, k1).map((o) => [o.variant, o.effective])).toEqual([
      ['', true],
      ['V1', false],
    ]);
    expect(requiredFor(b.state, k1, null)).toEqual([]);
    expect(requiredFor(b.state, k1, other)).toHaveLength(3);
  });
});

describe('Vorschau', () => {
  it('meldet einen Artikel ohne Angabe am selben Gerät als unvollständig', () => {
    const b = new Bench();
    const k1 = relay(b);
    const base = b.assign(k1, article('OHNE'));
    const next = article('R', 'Relaisspule A1/A2; S 43/44; Ö 31/32');
    expect(b.preview({ deviceId: k1, assignmentId: null, article: next }).incomplete).toBe(true);
    // Wird genau dieser Artikel ersetzt, ist der Vorrat danach vollständig.
    const swap = b.preview({ deviceId: k1, assignmentId: base, article: next });
    expect(swap.incomplete).toBe(false);
    expect(swap.plan.rows.map((r) => r.action)).toEqual(['kept', 'renamed', 'renamed']);
  });

  it('nennt andere Geräte, deren Projektkopie erstmals Funktionen bekommt', () => {
    const b = new Bench();
    const k1 = relay(b);
    const k2 = relay(b);
    const k3 = relay(b);
    b.assign(k2, article('R'));
    b.assign(k3, article('MIT', 'S 13/14', ['R']));
    const data = article('R', 'Relaisspule A1/A2; S 13/14; Ö 21/22');
    const p = b.preview({ deviceId: k1, assignmentId: null, article: data });
    expect(p.otherDevices).toBe(2);
    expect(p.projectDiffers).toBe(false);
    b.run(swapArticle({ deviceId: k1, assignmentId: null, article: data, accessories: [] }));
    expect(b.preview({ deviceId: k1, assignmentId: null, article: data }).otherDevices).toBe(0);
  });

  it('sagt, wenn das Projekt andere Funktionen zu diesem Artikel hat', () => {
    const b = new Bench();
    const k1 = relay(b);
    b.assign(relay(b), article('R', 'S 13/14'));
    const p = b.preview({ deviceId: k1, assignmentId: null, article: article('R', 'Ö 21/22') });
    expect(p.projectDiffers).toBe(true);
    expect(p.otherDevices).toBe(0);
  });
});
