import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import type { PageDisplayList } from '@ecad/core';
import { writeDxf, writePdf } from '@ecad/io';
import { buildPageDisplayList } from '../../render/src/scene/index';
import { buildDisciplineProject } from '../../render/test/disciplinePages';
import { expectGoldenFile } from './helpers';
import { projectInfo } from './articles';

/**
 * M11 T11-1/T11-4: PDF und DXF je einer Seite Übersichtsplan, Fluidplan und Fließbild. „Bildexport“ (PNG im
 * Fenster) zeichnet dieselbe Display-Liste; das prüft `render/test/disciplines.golden.test.ts`.
 */
const here = dirname(fileURLToPath(import.meta.url));
const font = new Uint8Array(
  readFileSync(join(here, '../../../apps/desktop/src/renderer/assets/fonts/NotoSans-Regular.ttf')),
);

const project = buildDisciplineProject();
const names = ['singleLine', 'fluid', 'process'] as const;
const listOf = (name: (typeof names)[number]): PageDisplayList =>
  buildPageDisplayList(project.pages[name], {
    state: project.state,
    projectInfo,
    translate: (key) => key,
    language: 'de',
    purpose: 'print',
  });
const layerNames = Object.fromEntries(
  [...project.state.layers.values()].map((l) => [l.id, l.name]),
);

describe('Export der neuen Seitenarten', () => {
  it('PDF mit den drei Seiten (Golden)', () => {
    const r = writePdf({
      pages: names.map(listOf),
      metadata: {
        title: 'Seitenarten',
        author: '',
        subject: '',
        creator: 'ECAD Studio',
        creationDate: null,
      },
      font: { bytes: font },
      subsetFont: true,
      deflate: null,
      bookmarks: [],
    });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expectGoldenFile('m11.disciplines.pdf', r.value);
  });

  for (const name of names) {
    it(`DXF ${name} (Golden)`, () => {
      const r = writeDxf(listOf(name), { layerNames, frameLayerName: 'Rahmen', scale: 1 });
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      expectGoldenFile(`m11.disciplines.${name}.dxf`, r.value);
    });
  }
});
