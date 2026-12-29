import { describe, expect, it } from 'vitest';
import type {
  Box,
  DocumentEditor,
  DocumentState,
  DrawCommand,
  EntityId,
  MovableText,
} from '@ecad/core';
import {
  DescenderFactor,
  computeCrossReferences,
  moveText,
  rotateVector,
  transformObjects,
} from '@ecad/core';
import {
  allTexts,
  metrics,
  textDocuments,
  textsOfObject,
} from '../../core/test/textPlacementFixture';
import { def, must } from '../../core/test/helpers';
import { buildPageDisplayListWith, movableTextOverlayCommands } from '../src/index';

type TextCommand = Extract<DrawCommand, { op: 'text' }>;

/** Fläche eines gezeichneten Textbefehls, unabhängig von der Berechnung in core nachgemessen. */
function drawnBox(c: TextCommand): Box {
  const width = metrics.measureLine(c.text, c.height, c.font) * c.scaleX;
  const left = c.hAlign === 'left' ? 0 : c.hAlign === 'center' ? -width / 2 : -width;
  const corners = [
    [left, -c.height],
    [left + width, -c.height],
    [left + width, DescenderFactor * c.height],
    [left, DescenderFactor * c.height],
  ].map(([x, y]) => rotateVector(x ?? 0, y ?? 0, c.rotation));
  return {
    minX: c.x + Math.min(...corners.map((p) => p.x)),
    minY: c.y + Math.min(...corners.map((p) => p.y)),
    maxX: c.x + Math.max(...corners.map((p) => p.x)),
    maxY: c.y + Math.max(...corners.map((p) => p.y)),
  };
}

/** Befehlskoordinaten sind gerundet, Flächen nach außen gerundet. */
const near = (a: Box, b: Box): boolean =>
  Math.abs(a.minX - b.minX) <= 2 &&
  Math.abs(a.minY - b.minY) <= 2 &&
  Math.abs(a.maxX - b.maxX) <= 2 &&
  Math.abs(a.maxY - b.maxY) <= 2;

function commandsOf(state: DocumentState, objectId: EntityId): DrawCommand[] {
  const pageId = def(state.pageObjects.get(objectId)).pageId;
  const list = buildPageDisplayListWith(
    pageId,
    {
      state,
      language: 'de',
      purpose: 'screen',
      translate: (key) => key,
      projectInfo: {
        projectId: 'p',
        name: 'Texte',
        description: '',
        createdAt: '2026-01-01T00:00:00.000Z',
        modifiedAt: '2026-01-01T00:00:00.000Z',
        createdWithAppVersion: '0.0.0',
      },
      crossReferences: computeCrossReferences(state),
    },
    { metrics },
  );
  return list.items.flatMap((item) =>
    item.source.type === 'object' && item.source.objectId === objectId ? item.commands : [],
  );
}

/** Jede Textzeile und jede Spiegellinie der Fläche steht so im Bild. */
function expectDrawn(state: DocumentState, text: MovableText, label: string): void {
  const commands = commandsOf(state, text.objectId);
  const texts = commands.flatMap((c) => (c.op === 'text' ? [drawnBox(c)] : []));
  const lines = commands.flatMap((c) =>
    c.op === 'line'
      ? [
          {
            minX: Math.min(c.x1, c.x2) - c.stroke.width / 2,
            minY: Math.min(c.y1, c.y2) - c.stroke.width / 2,
            maxX: Math.max(c.x1, c.x2) + c.stroke.width / 2,
            maxY: Math.max(c.y1, c.y2) + c.stroke.width / 2,
          },
        ]
      : [],
  );
  const drawn = text.kind === 'contactMirror' ? [...texts, ...lines] : texts;
  for (const area of text.areas) {
    expect(
      drawn.some((box) => near(box, area)),
      `${label}: ${JSON.stringify(area)}`,
    ).toBe(true);
  }
}

/** Ein Objekt je Objektart und Kombination seiner Textarten. */
function samples(editor: DocumentEditor): EntityId[] {
  const state = editor.getState();
  const byShape = new Map<string, EntityId>();
  for (const t of allTexts(state)) {
    const shape = textsOfObject(state, t.objectId)
      .map((x) => `${x.kind}:${x.key}:${String(x.areas.length)}`)
      .join();
    byShape.set(`${def(state.pageObjects.get(t.objectId)).kind} ${shape}`, t.objectId);
  }
  return [...byShape.values()];
}

describe('Umriss = gezeichneter Text (M13 T3)', () => {
  it('0/90/180/270 Grad, gespiegelt und verschoben, für jede Textart', () => {
    const kinds = new Set<string>();
    for (const { name, editor } of textDocuments()) {
      for (const id of samples(editor)) {
        textsOfObject(editor.getState(), id).forEach((t, i) => {
          must(editor.execute(moveText(t, { x: 150 + 100 * i, y: -250 })));
        });
        const pivot = def(textsOfObject(editor.getState(), id)[0]).anchor;
        const turn = () =>
          transformObjects({
            objectIds: [id],
            pivot,
            operation: { type: 'rotate', quarterTurns: 1 },
          });
        const mirror = () =>
          transformObjects({
            objectIds: [id],
            pivot,
            operation: { type: 'mirror', axis: 'vertical' },
          });
        const steps =
          def(editor.getState().pageObjects.get(id)).kind === 'wire' ? [null] : [null, mirror()];
        for (const step of steps) {
          if (step !== null) must(editor.execute(step));
          for (let quarter = 0; quarter < 4; quarter++) {
            const state = editor.getState();
            const o = def(state.pageObjects.get(id));
            const pose =
              o.kind === 'symbol' ? `${String(o.rotation)}/${String(o.mirrored)}` : String(quarter);
            for (const t of textsOfObject(state, id)) {
              expectDrawn(state, t, `${name} ${t.kind} ${t.key} ${pose}`);
              kinds.add(t.kind);
            }
            must(editor.execute(turn()));
          }
        }
      }
    }
    expect(kinds.size).toBe(5);
  });

  it('Rahmen und Hilfslinie wandern mit dem Versatz, der Bezugspunkt bleibt', () => {
    const { editor } = def(textDocuments()[0]);
    const text = def(allTexts(editor.getState()).find((t) => t.kind === 'contactMirror'));
    const still = movableTextOverlayCommands(text);
    const moved = movableTextOverlayCommands(text, {
      x: text.offset.x + 100,
      y: text.offset.y - 50,
    });
    expect(still).toHaveLength(text.areas.length + 1);
    const first = def(text.areas[0]);
    expect(moved[0]).toMatchObject({ op: 'rect', x: first.minX + 100, y: first.minY - 50 });
    expect(moved.at(-1)).toMatchObject({ op: 'line', x1: text.anchor.x, y1: text.anchor.y });
  });
});
