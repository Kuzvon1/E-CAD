import type {
  CrossReferenceEngine,
  CrossReferenceModel,
  CrossReferenceUpdate,
  DocumentEditor,
  DocumentState,
  EntityId,
  ObjectCrossReferences,
  SymbolInstanceObject,
} from '../../src/index';
import {
  computeCrossReferences,
  createCrossReferenceEngine,
  createDocumentEditor,
  createDocumentState,
} from '../../src/index';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import { def, must } from '../helpers';

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Vergleichbare Form eines Modells (Maps sortiert, Anzeige und Ort je Seitenobjekt). */
export function canonicalModel(model: CrossReferenceModel, state: DocumentState): unknown {
  const sorted = <K extends string, V>(m: ReadonlyMap<K, V>): [K, V][] =>
    [...m.entries()].sort((a, b) => cmp(a[0], b[0]));
  const ids = [...state.pageObjects.keys()].sort(cmp);
  return {
    pathLayouts: sorted(model.pathLayouts),
    devices: sorted(model.devices),
    continuations: sorted(model.continuations),
    potentialConnectors: sorted(model.potentialConnectors),
    locations: ids.map((id) => [id, model.getLocation(id) ?? null]),
    refs: ids.map((id) => [id, model.getObjectReferences(id)]),
  };
}

/** Editor über dem Golden-Dokument mit mitlaufender Engine (wie im DocumentAdapter). */
export interface XrefHarness {
  readonly editor: DocumentEditor;
  readonly engine: CrossReferenceEngine;
  /** Ergebnis des letzten Engine-Updates (je Zustandsänderung). */
  last(): CrossReferenceUpdate;
  /** Vereinigung der Updates seit `mark()`. */
  since(): CrossReferenceUpdate;
  mark(): void;
  state(): DocumentState;
  model(): CrossReferenceModel;
}

export function createHarness(state?: DocumentState): XrefHarness {
  const initial = state ?? must(createDocumentState(buildGoldenCrossReferenceDocument()));
  const editor = createDocumentEditor(initial, {
    generateId: createSequentialIdGenerator('xref-test'),
    now: () => 0,
  });
  const engine = createCrossReferenceEngine(initial);
  let last: CrossReferenceUpdate = { all: true, changedObjectIds: new Set() };
  let acc = { all: false, ids: new Set<EntityId>() };
  editor.onStateChanged((e) => {
    last = engine.update(e.state, e.origin === 'reset' ? null : e.delta);
    acc.all ||= last.all;
    for (const id of last.changedObjectIds) acc.ids.add(id);
  });
  return {
    editor,
    engine,
    last: () => last,
    since: () => ({ all: acc.all, changedObjectIds: acc.ids }),
    mark: () => {
      acc = { all: false, ids: new Set() };
    },
    state: () => editor.getState(),
    model: () => engine.get(),
  };
}

/** Prüft Engine-Modell gegen die vollständige Berechnung. */
export function expectEngineMatchesFull(h: XrefHarness): boolean {
  const s = h.state();
  return (
    JSON.stringify(canonicalModel(h.model(), s)) ===
    JSON.stringify(canonicalModel(computeCrossReferences(s), s))
  );
}

/** Symbolinstanz nach Symbolschlüssel (und optional Seitennummer + Funktionscode). */
export function instanceByKey(
  state: DocumentState,
  key: string,
  page?: number,
  fn?: string,
): SymbolInstanceObject {
  const found = [...state.pageObjects.values()].filter((o): o is SymbolInstanceObject => {
    if (o.kind !== 'symbol') return false;
    const p = state.pages.get(o.pageId);
    const f =
      p?.functionNodeId === null ? undefined : state.structureNodes.get(p?.functionNodeId ?? '');
    return (
      state.projectSymbols.get(o.symbolId)?.definition.key === key &&
      (page === undefined || p?.number === page) &&
      (fn === undefined || f?.code === fn)
    );
  });
  return def(found[0]);
}

export function deviceByCode(state: DocumentState, code: string): EntityId {
  return def([...state.devices.values()].find((d) => d.productCode === code)).id;
}

export function pageByNumber(state: DocumentState, n: number, fn = 'A1'): EntityId {
  return def(
    [...state.pages.values()].find(
      (p) => p.number === n && state.structureNodes.get(p.functionNodeId ?? '')?.code === fn,
    ),
  ).id;
}

/** Spiegel als Textliste je Block/Spalte, z. B. `{ mainNo: ['1 2 /3.1', …] }`. */
export function mirrorTexts(
  refs: ObjectCrossReferences | null,
): { mainNo: string[]; mainNc: string[]; auxNo: string[]; auxNc: string[] } | null {
  const m = refs?.contactMirror ?? null;
  if (m === null) return null;
  const t = (l: readonly { connectionNames: readonly string[]; target: { text: string } }[]) =>
    l.map((e) => [...e.connectionNames, e.target.text].join(' '));
  return {
    mainNo: t(m.main.no),
    mainNc: t(m.main.nc),
    auxNo: t(m.auxiliary.no),
    auxNc: t(m.auxiliary.nc),
  };
}

export const targetTexts = (refs: ObjectCrossReferences | null): string[] =>
  refs?.targets.map((t) => t.text) ?? [];
