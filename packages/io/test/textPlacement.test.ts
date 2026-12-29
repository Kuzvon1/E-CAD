import { describe, expect, it } from 'vitest';
import type { DocumentState, DrawCommand, MovableText, PageDisplayList } from '@ecad/core';
import {
  MovableTextKinds,
  StandardFontMetrics,
  computeCrossReferences,
  createDocumentState,
  moveText,
  toDocumentSnapshot,
} from '@ecad/core';
import { def, must } from '../../core/test/helpers';
import { allTexts, metrics, textDocuments } from '../../core/test/textPlacementFixture';
// Ohne Canvas-Teil: Die Tests von io laufen ohne DOM-Typen.
import { buildPageDisplayListWith } from '../../render/src/scene/index';
import { displayListToSvg } from '../../render/src/svg/index';
import { readProjectJson, writeDxf, writePdf, writeProjectJson } from '../src/index';
import { parseTrueType } from '../src/pdf/truetype';
import { latin1, notoSans, parsePdf, pdfInput, streamOf } from './helpers';

/**
 * Abnahme M13 T3-5: dieselbe Verschiebung in Display-Liste, SVG, PDF und DXF, je Textart in den
 * ausgegebenen Dateien nachgemessen.
 */

const Delta = { x: 350, y: -250 } as const;
type TextCommand = Extract<DrawCommand, { op: 'text' }>;
interface At {
  readonly x: number;
  readonly y: number;
}

function displayList(state: DocumentState, pageId: string): PageDisplayList {
  return buildPageDisplayListWith(
    pageId,
    {
      state,
      language: 'de',
      purpose: 'print',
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
}

const textsIn = (list: PageDisplayList): TextCommand[] =>
  list.items.flatMap((i) => i.commands).flatMap((c) => (c.op === 'text' ? [c] : []));

/** Textbefehle in SVG-Reihenfolge: Lage aus `translate(x y)`. */
function svgPositions(list: PageDisplayList): At[] {
  return [
    ...displayListToSvg(list).matchAll(/<text transform="translate\(([-\d.]+) ([-\d.]+)\)/g),
  ].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
}

/** Anker je Textbefehl im PDF: Textmatrix, um die Ausrichtung (Breite der Schrift) zurückgerechnet. */
function pdfPositions(list: PageDisplayList): At[] {
  const bytes = must(writePdf(pdfInput([list], { bookmarks: [], subsetFont: false })));
  const pdf = parsePdf(bytes);
  const streams = [...pdf.objects.keys()]
    .filter((id) => pdf.objects.get(id)?.stream !== null)
    .map((id) => latin1(streamOf(pdf, id)));
  const content = def(streams.find((s) => s.includes(' Tm\n')));
  const matrices = [...content.matchAll(/^(\S+) (\S+) \S+ \S+ (\S+) (\S+) Tm$/gm)];
  const font = parseTrueType(notoSans());
  const commands = textsIn(list).filter((c) => c.text.length > 0);
  expect(matrices).toHaveLength(commands.length);
  return matrices.map((m, i) => {
    const c = def(commands[i]);
    let advance = 0;
    for (const char of c.text) {
      advance += font.advances[font.glyphForCodePoint(char.codePointAt(0) ?? 0)] ?? 0;
    }
    const width = (advance / font.unitsPerEm) * (c.height / StandardFontMetrics.capHeightRatio);
    const shift = c.hAlign === 'left' ? 0 : c.hAlign === 'center' ? -width / 2 : -width;
    return { x: Number(m[3]) - Number(m[1]) * shift, y: Number(m[4]) - Number(m[2]) * shift };
  });
}

/** Einfügepunkte der TEXT-Elemente im DXF (mm, y nach oben) in 1/100 mm der Seite. */
function dxfPositions(list: PageDisplayList): At[] {
  const bytes = must(writeDxf(list, { layerNames: {}, frameLayerName: 'Rahmen', scale: 1 }));
  const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
  const out: At[] = [];
  let entity: Map<string, string> | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = def(lines[i]).trim();
    const value = def(lines[i + 1]);
    if (code === '0') {
      if (entity !== null) {
        out.push({
          x: Number(entity.get('10')) * 100,
          y: list.sheetHeight - Number(entity.get('20')) * 100,
        });
      }
      entity = value === 'TEXT' ? new Map() : null;
    } else if (entity !== null && !entity.has(code)) entity.set(code, value);
  }
  return out;
}

/** Indizes der Textbefehle, deren Lage sich zwischen zwei Listen geändert hat. */
function movedIndices(before: At[], after: At[]): number[] {
  expect(after).toHaveLength(before.length);
  return before.flatMap((p, i) => {
    const q = def(after[i]);
    return Math.abs(q.x - p.x) > 0.5 || Math.abs(q.y - p.y) > 0.5 ? [i] : [];
  });
}

/** Je Textart ein Text; bei Platzhaltern auch ein mehrzeiliger. */
function cases() {
  return textDocuments().flatMap(({ name, editor }) => {
    const picked = new Map<string, MovableText>();
    for (const t of allTexts(editor.getState())) {
      const key = `${t.kind}:${String(t.areas.length > 1)}`;
      if (!picked.has(key)) picked.set(key, t);
    }
    return [...picked.values()].map((text) => ({ name, editor, text }));
  });
}

describe('Gleiche Lage in allen Ausgaben (M13 T3)', () => {
  it('Display-Liste, SVG, PDF und DXF verschieben jede Textart um denselben Betrag', () => {
    const kinds = new Set<string>();
    for (const { name, editor, text } of cases()) {
      const label = `${name} ${text.kind} ${text.key}`;
      const pageId = def(editor.getState().pageObjects.get(text.objectId)).pageId;
      const before = displayList(editor.getState(), pageId);
      must(
        editor.execute(moveText(text, { x: text.offset.x + Delta.x, y: text.offset.y + Delta.y })),
      );
      const after = displayList(editor.getState(), pageId);
      must(editor.undo());

      const list = (l: PageDisplayList): At[] => textsIn(l).map((c) => ({ x: c.x, y: c.y }));
      const moved = movedIndices(list(before), list(after));
      expect(moved.length, label).toBeGreaterThan(0);
      for (const [output, positions] of [
        ['Display-Liste', list],
        ['SVG', svgPositions],
        ['PDF', pdfPositions],
        ['DXF', dxfPositions],
      ] as const) {
        const a = positions(before);
        const b = positions(after);
        expect(movedIndices(a, b), `${label} ${output}`).toEqual(moved);
        for (const i of moved) {
          const p = def(a[i]);
          const q = def(b[i]);
          expect(q.x - p.x, `${label} ${output} x`).toBeCloseTo(Delta.x, 0);
          expect(q.y - p.y, `${label} ${output} y`).toBeCloseTo(Delta.y, 0);
          // Nicht nur gleich verschoben, sondern an derselben Stelle wie im Bild.
          const drawn = def(list(after)[i]);
          expect(Math.abs(q.x - drawn.x), `${label} ${output} absolut x`).toBeLessThan(1);
          expect(Math.abs(q.y - drawn.y), `${label} ${output} absolut y`).toBeLessThan(1);
        }
      }
      kinds.add(text.kind);
    }
    expect([...kinds].sort()).toEqual([...MovableTextKinds].sort());
  });

  it('JSON-Ordner: Schreiben und Lesen behält jeden Versatz', () => {
    for (const { editor } of textDocuments()) {
      allTexts(editor.getState()).forEach((t, i) => {
        must(editor.execute(moveText(t, { x: 100 + i, y: -100 - i })));
      });
      const snapshot = toDocumentSnapshot(editor.getState(), '', 0);
      const files = must(writeProjectJson({ name: 'Texte', description: '', snapshot }));
      const state = must(createDocumentState(must(readProjectJson(files)).snapshot));
      expect(allTexts(state)).toEqual(allTexts(editor.getState()));
    }
  });
});
