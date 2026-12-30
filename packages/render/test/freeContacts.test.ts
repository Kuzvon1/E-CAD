import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DocumentState, EntityId } from '@ecad/core';
import { freeContactsDocument } from '../../core/test/crossReference/freeContactsFixture';
import {
  buildPageDisplayList,
  displayListToJson,
  displayListToSvg,
  isCrossReferenceItem,
} from '../src/index';
import { nonIntegerNumbers, sceneContext, stateOf } from './helpers';

/** Abnahme T6-3 (M14): Spiegel mit freien Kontakten; ausgeschaltet gilt die vorhandene Golden-Datei. */

const dir = join(dirname(fileURLToPath(import.meta.url)), 'golden');

function expectGolden(name: string, actual: string): void {
  const file = join(dir, name);
  if (process.env['ECAD_UPDATE_GOLDEN'] === '1') {
    writeFileSync(file, actual, 'utf8');
    return;
  }
  expect(existsSync(file), `Golden-Datei fehlt: ${name} (ECAD_UPDATE_GOLDEN=1)`).toBe(true);
  expect(actual).toBe(readFileSync(file, 'utf8'));
}

function page3(state: DocumentState): EntityId {
  const page = [...state.pages.values()].find((p) => p.number === 3);
  if (page === undefined) throw new Error('Seite 3 fehlt');
  return page.id;
}

describe('Kontaktspiegel mit freien Kontakten', () => {
  it('Golden page-xref-free-3 (JSON + SVG), ganzzahlig', () => {
    const state = stateOf(freeContactsDocument(true));
    const list = buildPageDisplayList(page3(state), sceneContext(state));
    expect(nonIntegerNumbers(list)).toEqual([]);
    const texts = list.items
      .filter(isCrossReferenceItem)
      .flatMap((i) => i.commands)
      .flatMap((c) => (c.op === 'text' ? [c.text] : []));
    expect(texts.filter((t) => t.endsWith('–'))).toHaveLength(7);
    expectGolden('page-xref-free-3.displaylist.json', displayListToJson(list));
    expectGolden('page-xref-free-3.svg', displayListToSvg(list));
  });

  it('Einstellung aus, Artikel vorhanden: bytegleich mit page-xref-3', () => {
    const state = stateOf(freeContactsDocument(false));
    const list = buildPageDisplayList(page3(state), sceneContext(state));
    const golden = (name: string): string => readFileSync(join(dir, name), 'utf8');
    expect(displayListToJson(list)).toBe(golden('page-xref-3.displaylist.json'));
    expect(displayListToSvg(list)).toBe(golden('page-xref-3.svg'));
  });
});
