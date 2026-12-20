import { expect } from 'vitest';
import type {
  DocumentEditor,
  DocumentState,
  EntityId,
  JunctionObject,
  Point,
  SymbolDefinition,
  SymbolInstanceObject,
  WireEnd,
  WireObject,
} from '../src/index';
import {
  createDocumentEditor,
  createDocumentState,
  layoutWire,
  placeSymbol,
  wirePoints,
} from '../src/index';
import { buildGoldenWiringDocument, createSequentialIdGenerator } from '../src/test-support/index';
import { def, must } from './helpers';
import { emptyEditor, place } from './m2helpers';

export function goldenWiringEditor(prefix = 'm3'): DocumentEditor {
  const state = must(createDocumentState(buildGoldenWiringDocument()));
  return createDocumentEditor(state, {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
  });
}

export function wires(state: DocumentState): WireObject[] {
  return [...state.pageObjects.values()].filter((o): o is WireObject => o.kind === 'wire');
}

export function junctions(state: DocumentState): JunctionObject[] {
  return [...state.pageObjects.values()].filter((o): o is JunctionObject => o.kind === 'junction');
}

export function wireOf(state: DocumentState, id: EntityId): WireObject {
  const o = state.pageObjects.get(id);
  if (o?.kind !== 'wire') throw new Error(`no wire ${id}`);
  return o;
}

/** Linienzug einer Leitung im Zustand. */
export function pointsOf(state: DocumentState, id: EntityId): Point[] {
  return wirePoints(state, wireOf(state, id));
}

/** Alle Segmente waagerecht oder senkrecht. */
export function expectOrthogonal(points: readonly Point[]): void {
  for (let i = 1; i < points.length; i++) {
    const a = def(points[i - 1]);
    const b = def(points[i]);
    expect(a.x === b.x || a.y === b.y, JSON.stringify(points)).toBe(true);
    expect(a.x === b.x && a.y === b.y).toBe(false);
  }
}

export function pin(o: { readonly id: EntityId }, connectionId: string): WireEnd {
  return { type: 'connection', objectId: o.id, connectionId };
}

export function free(x: number, y: number): WireEnd {
  return { type: 'free', point: { x, y } };
}

/** Leeres Projekt mit einer Seite; platziert Symbole an den Positionen und liefert die Instanzen. */
export function sceneWith(
  symbols: readonly { readonly def: SymbolDefinition; readonly x: number; readonly y: number }[],
  prefix = 'm3s',
): { editor: DocumentEditor; pageId: EntityId; instances: SymbolInstanceObject[] } {
  const { editor, page } = emptyEditor(prefix);
  const instances: SymbolInstanceObject[] = [];
  for (const s of symbols) {
    must(
      editor.execute(
        placeSymbol(
          place(
            page.id,
            s.def,
            { type: 'new' },
            {
              placement: { position: { x: s.x, y: s.y }, rotation: 0, mirrored: false },
            },
          ),
        ),
      ),
    );
    const st = editor.getState();
    const inst = [...st.pageObjects.values()].find(
      (o): o is SymbolInstanceObject =>
        o.kind === 'symbol' && o.position.x === s.x && o.position.y === s.y,
    );
    instances.push(def(inst));
  }
  return { editor, pageId: page.id, instances };
}

/** Die zuletzt neu entstandene Leitung (IDs, die vorher nicht existierten), nach ID sortiert. */
export function newWireIds(before: DocumentState, after: DocumentState): EntityId[] {
  return wires(after)
    .filter((w) => !before.pageObjects.has(w.id))
    .map((w) => w.id)
    .sort();
}

/** Prüft: jede Leitung gültig verankert (Layout ohne fehlende Enden). */
export function expectAnchored(state: DocumentState): void {
  for (const w of wires(state)) {
    expect(layoutWire(state, w).points.length).toBe(w.vertices.length + 2);
  }
}
