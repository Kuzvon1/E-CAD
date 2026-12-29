import type {
  DocumentEditor,
  DocumentSnapshot,
  DocumentState,
  EntityId,
  MovableText,
  MovableTextRef,
  SymbolTextSlot,
} from '../src/index';
import {
  approximateTextMetrics,
  computeCrossReferences,
  createDocumentEditor,
  createDocumentState,
  drawWire,
  getMovableTexts,
  placeSymbol,
} from '../src/index';
import {
  buildGoldenCrossReferenceDocument,
  buildGoldenPlcDocument,
  buildGoldenTerminalCableDocument,
  createSequentialIdGenerator,
  testSymbols,
} from '../src/test-support/index';
import { def, must } from './helpers';
import { place } from './m2helpers';

/**
 * Testdokumente für verschiebbare Texte (M13 T3): Querverweise (Kennzeichen, Querverweis, Kontaktspiegel,
 * Verbinder) samt nummerierten Leitungen und Funktionstext, dazu SPS (umbrochene Texte) und Klemmen.
 */

export const metrics = approximateTextMetrics;

export function textEditor(
  snapshot = buildGoldenCrossReferenceDocument(),
  prefix = 'txt',
): DocumentEditor {
  return createDocumentEditor(must(createDocumentState(snapshot)), {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
  });
}

export function xrefEditor(): DocumentEditor {
  const editor = textEditor();
  const page = def([...editor.getState().pages.values()].find((p) => p.number === 7));
  const end = (x: number, y: number) => ({ type: 'free', point: { x, y } }) as const;
  // Waagerecht und senkrecht: beide Lagen der Leitungsnummer.
  must(
    editor.execute(
      drawWire({
        pageId: page.id,
        from: end(30_000, 24_000),
        to: end(34_000, 24_000),
        vertices: [],
        attributes: { number: '12' },
      }),
    ),
  );
  must(
    editor.execute(
      drawWire({
        pageId: page.id,
        from: end(36_000, 20_000),
        to: end(36_000, 26_000),
        vertices: [],
        attributes: { number: '13' },
      }),
    ),
  );
  must(
    editor.execute(
      placeSymbol(
        place(
          page.id,
          testSymbols.contactNO,
          { type: 'new', productCode: 'Q9', description: 'Lüfter' },
          { placement: { position: { x: 28_000, y: 8_000 }, rotation: 0, mirrored: false } },
        ),
      ),
    ),
  );
  return editor;
}

/** SPS-Beispiel, dessen Kanalsymbole zusätzlich Adresse, Symbolname und (umbrochenen) Kommentar zeigen. */
export function plcSnapshot(): DocumentSnapshot {
  const snap = buildGoldenPlcDocument();
  const slot = (
    field: 'address' | 'tagName' | 'comment',
    x: number,
    y: number,
  ): SymbolTextSlot => ({
    key: field,
    source: `plc.${field}.1`,
    position: { x, y },
    height: 250,
    rotation: 0,
    hAlign: 'left',
    vAlign: 'middle',
    keepUpright: true,
  });
  return {
    ...snap,
    plcChannels: snap.plcChannels.map((c) => ({
      ...c,
      tagName: c.tagName === '' ? 'Reserve' : c.tagName,
      comment: 'Lichtschranke am Ende der Zuführung, meldet ein erkanntes Teil',
    })),
    projectSymbols: snap.projectSymbols.map((p) =>
      p.definition.key.startsWith('plc.')
        ? {
            ...p,
            definition: {
              ...p.definition,
              textSlots: [
                ...p.definition.textSlots,
                slot('address', 900, 500),
                slot('tagName', 900, 900),
                slot('comment', 900, 1_300),
              ],
            },
          }
        : p,
    ),
  };
}

export function textDocuments(): { readonly name: string; readonly editor: DocumentEditor }[] {
  return [
    { name: 'xref', editor: xrefEditor() },
    { name: 'plc', editor: textEditor(plcSnapshot(), 'plc') },
    { name: 'terminal', editor: textEditor(buildGoldenTerminalCableDocument(), 'term') },
  ];
}

export function textsOfObject(state: DocumentState, objectId: EntityId): readonly MovableText[] {
  return getMovableTexts(state, computeCrossReferences(state), objectId, metrics);
}

export function allTexts(state: DocumentState): MovableText[] {
  const model = computeCrossReferences(state);
  return [...state.pageObjects.keys()]
    .sort()
    .flatMap((id) => getMovableTexts(state, model, id, metrics));
}

export const sameText =
  (ref: MovableTextRef) =>
  (t: MovableTextRef): boolean =>
    t.objectId === ref.objectId && t.kind === ref.kind && t.key === ref.key;
