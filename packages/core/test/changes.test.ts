import { describe, expect, it } from 'vitest';
import type { ChangeSet, DocumentState } from '../src/index';
import {
  applyChangeSet,
  canonicalEquals,
  composeChangeSets,
  createDocumentState,
  invertChangeSet,
} from '../src/index';
import {
  buildGoldenDocument,
  createRng,
  createSequentialIdGenerator,
  generateRandomChangeSet,
} from '../src/test-support/index';
import { canon, must } from './helpers';

function startState(): DocumentState {
  return must(createDocumentState(buildGoldenDocument()));
}

describe('ChangeSet-Funktionen', () => {
  it('invert vertauscht Vorher/Nachher und kehrt die Reihenfolge um', () => {
    const cs: ChangeSet = {
      changes: [
        { kind: 'property', id: 'a', before: null, after: { key: 'a', value: '1' } },
        {
          kind: 'property',
          id: 'b',
          before: { key: 'b', value: '1' },
          after: { key: 'b', value: '2' },
        },
      ],
    };
    const inv = invertChangeSet(cs);
    expect(inv.changes.map((c) => c.id)).toEqual(['b', 'a']);
    expect(inv.changes[1]).toEqual({
      kind: 'property',
      id: 'a',
      before: { key: 'a', value: '1' },
      after: null,
    });
    expect(invertChangeSet(inv)).toEqual(cs);
  });

  it('compose: Anlegen+Löschen hebt sich auf, Vorher aus a, Nachher aus b', () => {
    const p1 = { key: 'k', value: '1' };
    const p2 = { key: 'k', value: '2' };
    const a: ChangeSet = { changes: [{ kind: 'property', id: 'k', before: null, after: p1 }] };
    const b: ChangeSet = { changes: [{ kind: 'property', id: 'k', before: p1, after: p2 }] };
    expect(composeChangeSets(a, b).changes).toEqual([
      { kind: 'property', id: 'k', before: null, after: p2 },
    ]);
    const del: ChangeSet = { changes: [{ kind: 'property', id: 'k', before: p1, after: null }] };
    expect(composeChangeSets(a, del).changes).toEqual([]);
    // Zurückändern entfällt
    const back: ChangeSet = { changes: [{ kind: 'property', id: 'k', before: p2, after: p1 }] };
    expect(composeChangeSets(b, back).changes).toEqual([]);
  });

  it('applyChangeSet verlangt passendes `before`', () => {
    const s = startState();
    const cs: ChangeSet = {
      changes: [
        {
          kind: 'property',
          id: 'customer',
          before: { key: 'customer', value: 'falsch' },
          after: null,
        },
      ],
    };
    expect(applyChangeSet(s, cs).ok).toBe(false);
  });
});

describe('Property-Tests (fester Seed, 1 000 ChangeSets)', () => {
  it('apply(apply(s, cs), invert(cs)) ≡ s und Revision zählt hoch', () => {
    const rng = createRng(20_261_218);
    const gen = createSequentialIdGenerator('prop-invert');
    let state = startState();
    let applied = 0;
    for (let i = 0; i < 1_000; i++) {
      const cs = generateRandomChangeSet(state, rng, gen);
      if (cs.changes.length === 0) continue;
      const startCanon = canon(state);
      const next = must(applyChangeSet(state, cs));
      const back = must(applyChangeSet(next, invertChangeSet(cs)));
      const backCanon = canon(back);
      expect(backCanon).toBe(startCanon); // inklusive: Original `state` wurde nicht verändert
      expect(next.revision).toBe(state.revision + 1);
      // Weiter auf dem neuen Zustand, damit die Folge wächst
      state = next;
      applied++;
    }
    expect(applied).toBeGreaterThan(900);
  });

  it('apply(s, compose(a, b)) ≡ apply(apply(s, a), b)', () => {
    const rng = createRng(42);
    const gen = createSequentialIdGenerator('prop-compose');
    let state = startState();
    let composedNonEmpty = 0;
    for (let i = 0; i < 1_000; i++) {
      const a = generateRandomChangeSet(state, rng, gen);
      const afterA = must(applyChangeSet(state, a));
      const b = generateRandomChangeSet(afterA, rng, gen);
      const sequential = must(applyChangeSet(afterA, b));
      const composed = composeChangeSets(a, b);
      const direct = must(applyChangeSet(state, composed));
      expect(canon(direct)).toBe(canon(sequential));
      if (composed.changes.length > 0) composedNonEmpty++;
      // Inverse der Komposition stellt den Ausgang her
      expect(canon(must(applyChangeSet(direct, invertChangeSet(composed))))).toBe(canon(state));
      state = sequential;
    }
    expect(composedNonEmpty).toBeGreaterThan(900);
  });

  it('inkrementell gepflegter Seitenindex == Neuaufbau', () => {
    const rng = createRng(7);
    const gen = createSequentialIdGenerator('prop-index');
    let state = startState();
    for (let i = 0; i < 300; i++) {
      state = must(applyChangeSet(state, generateRandomChangeSet(state, rng, gen)));
      if (i % 25 === 0) {
        const fresh = must(
          createDocumentState({
            sessionId: 's',
            revision: 0,
            settings: state.settings,
            properties: [...state.properties.values()],
            structureNodes: [...state.structureNodes.values()],
            layers: [...state.layers.values()],
            titleBlockTemplates: [...state.titleBlockTemplates.values()],
            pages: [...state.pages.values()],
            pageObjects: [...state.pageObjects.values()],
            devices: [...state.devices.values()],
            projectSymbols: [...state.projectSymbols.values()],
            potentials: [...state.potentials.values()],
            terminalTypes: [],
            terminalStrips: [],
            stripEntries: [],
            terminalBridges: [],
            cableTypes: [],
            cables: [],
            cableCores: [],
            articles: [...state.articles.values()],
            articleAssignments: [...state.articleAssignments.values()],
            reportTemplates: [...state.reportTemplates.values()],
            reportDefinitions: [...state.reportDefinitions.values()],
            plcStations: [...state.plcStations.values()],
            plcModules: [...state.plcModules.values()],
            plcChannels: [...state.plcChannels.values()],
            busNetworks: [...state.busNetworks.values()],
            busNodes: [...state.busNodes.values()],
            cabinets: [...state.cabinets.values()],
            cabinetSurfaces: [...state.cabinetSurfaces.values()],
            cabinetRails: [...state.cabinetRails.values()],
            cabinetDucts: [...state.cabinetDucts.values()],
            cabinetPlacements: [...state.cabinetPlacements.values()],
            customRules: [...state.customRules.values()],
            ruleExceptions: [...state.ruleExceptions.values()],
            revisions: [...state.revisions.values()],
            translations: [...state.translations.values()],
          }),
        );
        for (const pageId of state.pages.keys()) {
          expect(state.getPageObjectIds(pageId)).toEqual(fresh.getPageObjectIds(pageId));
        }
      }
    }
  });

  it('der Generator ist deterministisch', () => {
    const run = (): string => {
      const rng = createRng(99);
      const gen = createSequentialIdGenerator('det');
      let s = startState();
      for (let i = 0; i < 50; i++)
        s = must(applyChangeSet(s, generateRandomChangeSet(s, rng, gen)));
      return canon(s);
    };
    expect(run()).toBe(run());
    expect(canonicalEquals(run(), run())).toBe(true);
  });
});
