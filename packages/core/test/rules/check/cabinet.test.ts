import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, DocumentState, RuleCode, RuleMessage } from '../../../src/index';
import { RuleCheckPerformanceBudget, RuleDefinitions } from '../../../src/index';
import { CabinetRuleCodes } from '../../../src/contracts/cabinetModel';
import {
  byId,
  deviceId,
  ids,
  mm,
  onRail,
  onSurface,
  placementId,
  remount,
  stateWith,
} from '../../cabinet/fixture';
import { bestOfMs } from '../../helpers';
import { check } from './helpers';

const enabled = Object.fromEntries(CabinetRuleCodes.map((c) => [c, true])) as Record<
  (typeof CabinetRuleCodes)[number],
  boolean
>;

const messages = (state: DocumentState): readonly RuleMessage[] =>
  check(state, { enabled }).messages.filter((m) => m.code.startsWith('cabinet.'));

const newId = '00000000-0000-4000-8000-00000000f300';

/** One positive case per rule; the unchanged cabinet is the negative case of all of them. */
const positive: Readonly<
  Record<string, readonly [(s: DocumentSnapshot) => Partial<DocumentSnapshot>, object]>
> = {
  'cabinet.overlap': [
    (s) => ({ cabinetPlacements: remount(s, { K1: onRail('TS2', 110) }) }),
    {
      severity: 'error',
      params: { name: 'Schaltschrank S1, Montageplatte', devices: '=A1+S1-F1, =A1+S1-K1' },
    },
  ],
  'cabinet.outsideSurface': [
    (s) => ({ cabinetPlacements: remount(s, { K2: onRail('TS2', 400) }) }),
    { severity: 'error', params: { number: '5' } },
  ],
  'cabinet.beyondRail': [
    (s) => ({ cabinetPlacements: remount(s, { K2: onRail('TS2', 400) }) }),
    { severity: 'warning', params: { number: '25' } },
  ],
  'cabinet.clearance': [
    (s) => ({
      articles: s.articles.map((a) =>
        a.orderNumber === 'BWN-ZB-1'
          ? { ...a, dimensions: { ...a.dimensions, height: mm(150) } }
          : a,
      ),
    }),
    { severity: 'warning', params: { numbers: '5 / 10' } },
  ],
  'cabinet.depthExceeded': [
    (s) => ({
      cabinetSurfaces: s.cabinetSurfaces.map((f) =>
        f.id === ids.surfaces.door ? { ...f, availableDepth: mm(49) } : f,
      ),
    }),
    { severity: 'warning', params: { numbers: '50 / 49' } },
  ],
  'cabinet.sizeMissing': [
    (s) => ({
      articles: s.articles.map((a) =>
        a.orderNumber === 'BWN-HS-325' ? { ...a, dimensions: { ...a.dimensions, width: null } } : a,
      ),
    }),
    { severity: 'warning', params: { devices: '=A1+S1-Q1' } },
  ],
  'cabinet.notPlaced': [
    (s) => ({ cabinetPlacements: s.cabinetPlacements.filter((p) => p.id !== placementId('K2')) }),
    {
      severity: 'info',
      params: { name: 'Schaltschrank S1', device: '=A1+S1-K2' },
      targets: [{ type: 'device', deviceId: deviceId('K2') }],
    },
  ],
  'cabinet.locationMismatch': [
    (s) => ({
      cabinetPlacements: byId([
        ...s.cabinetPlacements,
        {
          id: newId,
          deviceId: deviceId('M1'),
          mount: onSurface('door', 300, 300),
          clearance: null,
        },
      ]),
    }),
    {
      severity: 'warning',
      targets: [
        {
          type: 'cabinetPart',
          surfaceId: ids.surfaces.door,
          part: { type: 'placement', id: newId },
        },
      ],
    },
  ],
  'cabinet.ductOverlap': [
    (s) => ({
      cabinetDucts: byId([
        ...s.cabinetDucts,
        ...s.cabinetDucts
          .filter((d) => d.id === ids.ducts['KK5'])
          .map((d) => ({ ...d, id: newId, name: 'KK9' })),
      ]),
    }),
    { severity: 'warning', params: { devices: expect.stringContaining('KK9') as unknown } },
  ],
  'cabinet.plcSlotOrder': [
    (s) => ({
      cabinetPlacements: remount(s, { A3: onRail('TS1', 60), A2: onRail('TS1', 90) }),
    }),
    { severity: 'info', params: { devices: '=A1+S1-A2, =A1+S1-A3' } },
  ],
};

describe('cabinet rules', () => {
  it('defines all eleven rules in the category cabinet', () => {
    expect(CabinetRuleCodes).toHaveLength(11);
    for (const code of CabinetRuleCodes) {
      expect(RuleDefinitions[code].category).toBe('cabinet');
      expect(RuleDefinitions[code].enabledByDefault).toBe(true);
    }
  });

  it('reports nothing for the unchanged sample cabinet', () => {
    expect(messages(stateWith())).toEqual([]);
  });

  for (const [code, [change, expected]] of Object.entries(positive)) {
    it(`${code} reports its finding`, () => {
      const found = messages(stateWith(change)).filter((m) => m.code === (code as RuleCode));
      expect(found.length).toBeGreaterThan(0);
      expect(found[0]).toMatchObject(expected);
    });
  }

  it('covers every rule except ductOverfilled (task T5)', () => {
    expect([...Object.keys(positive), 'cabinet.ductOverfilled'].sort()).toEqual(
      [...CabinetRuleCodes].sort(),
    );
  });

  it('lets an explicit severity override the finding', () => {
    const state = stateWith((s) => ({
      cabinetPlacements: remount(s, { K1: onRail('TS2', 110) }),
    }));
    const report = check(state, { severity: { 'cabinet.overlap': 'info' } });
    expect(report.messages.find((m) => m.code === 'cabinet.overlap')?.severity).toBe('info');
  });

  it('stays within the rule check budget on the sample project', () => {
    const state = stateWith();
    const budget = RuleCheckPerformanceBudget.fullCheckMs;
    expect(bestOfMs(5, () => check(state), budget)).toBeLessThan(budget);
  });
});
