import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { SymbolDefinition } from '@ecad/core';
import {
  buildingLibrary,
  builtinLibrary,
  catalogToSvg,
  fluidLibrary,
  processLibrary,
  symbolToSvg,
} from '../src/index';

const goldenDir = join(fileURLToPath(new URL('.', import.meta.url)), 'golden');
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';

function compare(name: string, actual: string): void {
  const file = join(goldenDir, name);
  if (update) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, actual);
    return;
  }
  expect(existsSync(file), `Golden fehlt: ${name} (ECAD_UPDATE_GOLDEN=1 setzen)`).toBe(true);
  expect(actual, name).toBe(readFileSync(file, 'utf8'));
}

const bySingleLine = (single: boolean) =>
  builtinLibrary.symbols.filter((s) => (s.categoryId === 'single-line') === single);

describe('SVG-Golden je Symbol', () => {
  for (const def of builtinLibrary.symbols) {
    it(def.key, () => {
      compare(`${def.key}.svg`, symbolToSvg(def));
    });
  }

  it('Übersicht aller Symbole', () => {
    // catalog.svg zeigt unverändert die allpoligen Symbole; der Übersichtsplan hat seine eigene Übersicht.
    compare('catalog.svg', catalogToSvg(bySingleLine(false)));
  });

  it('Übersicht der einpoligen Symbole', () => {
    compare('catalog-single-line.svg', catalogToSvg(bySingleLine(true)));
  });
});

describe.each([
  ['building', buildingLibrary],
  ['fluid', fluidLibrary],
  ['process', processLibrary],
])('SVG-Golden %s', (folder, library) => {
  for (const def of library.symbols) {
    it(def.key, () => {
      compare(`${folder}/${def.key}.svg`, symbolToSvg(def));
    });
  }

  it('Übersicht aller Symbole', () => {
    compare(`${folder}/catalog.svg`, catalogToSvg(library.symbols));
  });
});

describe('symbolToSvg', () => {
  const def: SymbolDefinition = {
    key: 't.test',
    revision: 1,
    name: { de: 'T', en: 'T' },
    description: { de: '', en: '' },
    categoryId: 'general',
    functionKind: 'graphic',
    representation: 'multiLine',
    graphics: [
      {
        kind: 'arc',
        center: { x: 0, y: 0 },
        radius: 100,
        startAngle: 0,
        sweepAngle: 90_000,
        stroke: { width: 50, lineType: 'dashed' },
      },
      {
        kind: 'text',
        position: { x: 0, y: 0 },
        content: 'a<b&"c"',
        height: 200,
        rotation: 90_000,
        hAlign: 'left',
        vAlign: 'top',
        keepUpright: true,
      },
    ],
    connections: [],
    textSlots: [],
    keywords: [],
  };

  it('zeichnet Bögen im Uhrzeigersinn (y nach unten), Strichmuster und maskierten Text', () => {
    const svg = symbolToSvg(def);
    expect(svg).toContain('d="M100 0A100 100 0 0 1 0 100"');
    expect(svg).toContain('stroke-dasharray="600 300"');
    expect(svg).toContain('a&lt;b&amp;&quot;c&quot;');
    expect(svg).toContain('rotate(90 0 0)');
  });

  it('ist deterministisch', () => {
    expect(symbolToSvg(def)).toBe(symbolToSvg(def));
  });

  it('blendet Anschlüsse und Textplatzhalter auf Wunsch aus', () => {
    const contact = builtinLibrary.symbols.find((s) => s.key === 'contact.no') ?? def;
    const bare = symbolToSvg(contact, { showConnections: false, showTextSlots: false });
    expect(bare).not.toContain('#cc0000');
    expect(bare).not.toContain('#888888');
    expect(symbolToSvg(contact)).toContain('#cc0000');
  });
});
