import { expect, it } from 'vitest';
import type { DocumentState, PageDisplayList } from '@ecad/core';
import { computeCrossReferences, createDocumentState } from '@ecad/core';
import { freeContactsDocument } from '../../core/test/crossReference/freeContactsFixture';
import { def, must } from '../../core/test/helpers';
import { metrics } from '../../core/test/textPlacementFixture';
// Ohne Canvas-Teil: Die Tests von io laufen ohne DOM-Typen.
import { buildPageDisplayListWith } from '../../render/src/scene/index';
import { displayListToSvg } from '../../render/src/svg/index';
import { writeDxf, writePdf } from '../src/index';
import { parseTrueType } from '../src/pdf/truetype';
import { latin1, notoSans, parsePdf, pdfInput, streamOf } from './helpers';

/** Abnahme T6-5 (M14): PDF, DXF und SVG zeigen dieselben freien Kontakte. */

function page3(state: DocumentState): PageDisplayList {
  const page = def([...state.pages.values()].find((p) => p.number === 3));
  return buildPageDisplayListWith(
    page.id,
    {
      state,
      language: 'de',
      purpose: 'print',
      translate: (key) => key,
      projectInfo: {
        projectId: 'p',
        name: 'Frei',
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

/** Texte einer DXF-Datei (Gruppe 1 der TEXT-Elemente, Windows-1252). */
function dxfTexts(list: PageDisplayList): string[] {
  const bytes = must(writeDxf(list, { layerNames: {}, frameLayerName: 'Rahmen', scale: 1 }));
  const lines = new TextDecoder('windows-1252').decode(bytes).split(/\r?\n/);
  const out: string[] = [];
  let inText = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = def(lines[i]).trim();
    const value = def(lines[i + 1]);
    if (code === '0') inText = value === 'TEXT';
    else if (code === '1' && inText) {
      out.push(value);
    }
  }
  return out;
}

const svgTexts = (list: PageDisplayList): string[] =>
  [...displayListToSvg(list).matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => m[1] ?? '');

/** Glyphenfolgen aller Seiteninhalte als Hex, ohne Teilmenge der Schrift. */
function pdfContent(list: PageDisplayList): string {
  const pdf = parsePdf(must(writePdf(pdfInput([list], { bookmarks: [], subsetFont: false }))));
  const streams = [...pdf.objects.keys()]
    .filter((id) => pdf.objects.get(id)?.stream !== null)
    .map((id) => latin1(streamOf(pdf, id)));
  return def(streams.find((s) => s.includes(' Tm\n'))).toLowerCase();
}

it('freie Kontakte stehen in Display-Liste, SVG, DXF und PDF; im PDF ohne Verweis', () => {
  const list = page3(must(createDocumentState(freeContactsDocument(true))));
  const drawn = list.items
    .flatMap((i) => i.commands)
    .flatMap((c) => (c.op === 'text' && c.text.endsWith(' –') ? [c.text] : []));
  expect(drawn).toEqual([
    '7 8 –',
    '43 44 –',
    '71 74 –',
    '51 52 –',
    '61 62 –',
    '71 72 –',
    '21 22 –',
  ]);
  const free = (texts: string[]): string[] => texts.filter((t) => t.endsWith(' –'));
  expect(free(svgTexts(list))).toEqual(drawn);
  expect(free(dxfTexts(list))).toEqual(drawn);
  const font = parseTrueType(notoSans());
  const content = pdfContent(list);
  for (const text of drawn) {
    const glyphs = Array.from(text)
      .map((c) =>
        font
          .glyphForCodePoint(c.codePointAt(0) ?? 0)
          .toString(16)
          .padStart(4, '0'),
      )
      .join('');
    expect(content, text).toContain(glyphs);
  }
});
