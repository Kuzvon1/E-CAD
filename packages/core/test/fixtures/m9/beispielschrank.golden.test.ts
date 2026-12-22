import { describe, expect, it } from 'vitest';
import { buildLabelExchange, createDocumentState, type LabelEntry } from '../../../src/index';
import { buildGoldenCabinetDocument } from '../../../src/test-support/index';
import { must } from '../../helpers';
import expected from './beispielschrank.labels.expected.json';

/** Handgeschriebene Erwartung (Herleitung: README.md). */
describe('Golden Beschriftungsmodell Beispielschrank', () => {
  const state = must(createDocumentState(buildGoldenCabinetDocument()));
  const { entries } = buildLabelExchange(state, 'de');

  it('53 Einträge in der erwarteten Reihenfolge', () => {
    expect(entries.map((e) => [e.kind, e.designation, e.info, e.text])).toEqual(expected.entries);
    expect(entries).toHaveLength(53);
  });

  it('jede ID zeigt auf die Entität mit diesem Text', () => {
    const textOf = (e: LabelEntry): string | undefined => {
      if (e.kind === 'device') return state.devices.get(e.id)?.description;
      if (e.kind === 'page') return state.pages.get(e.id)?.title;
      if (e.kind === 'structure') return state.structureNodes.get(e.id)?.description;
      const entry = state.stripEntries.get(e.id);
      return entry?.kind === 'accessory' ? entry.label : entry?.description;
    };
    for (const e of entries) expect(textOf(e)).toBe(e.text);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });
});
