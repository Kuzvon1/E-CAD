import { describe, expect, it } from 'vitest';
import type { ArticleAssignment, DocumentSnapshot, EntityId } from '../../src/index';
import {
  computeCabinetLayout,
  resolveCabinetDeviceSize,
  resolveCabinetDeviceSizes,
} from '../../src/index';
import { byId, deviceId, ids, mm, stateWith } from './fixture';

const article = (order: string): EntityId => ids.articles[order] ?? '';

const assignmentsOf = (s: DocumentSnapshot, code: string): ArticleAssignment[] =>
  s.articleAssignments.filter((a) => a.owner.kind === 'device' && a.owner.id === deviceId(code));

/** Replaces the assignments of one device. */
const reassign = (
  s: DocumentSnapshot,
  code: string,
  list: readonly (Partial<ArticleAssignment> & { readonly articleId: EntityId })[],
): Partial<DocumentSnapshot> => {
  const [template] = assignmentsOf(s, code);
  if (template === undefined) throw new Error(code);
  return {
    articleAssignments: byId([
      ...s.articleAssignments.filter((a) => a.owner.id !== deviceId(code)),
      ...list.map((patch, i) => ({
        ...template,
        id: `00000000-0000-4000-8000-00000000f00${String(i)}`,
        sortIndex: (i + 1) * 10,
        ...patch,
      })),
    ]),
  };
};

const withoutDimension = (
  s: DocumentSnapshot,
  order: string,
  patch: object,
): Partial<DocumentSnapshot> => ({
  articles: s.articles.map((a) =>
    a.id === article(order) ? { ...a, dimensions: { ...a.dimensions, ...patch } } : a,
  ),
});

describe('resolveCabinetDeviceSize', () => {
  it('reads the main article of a device', () => {
    expect(resolveCabinetDeviceSize(stateWith(), deviceId('Q1'))).toEqual({
      width: mm(54),
      height: mm(80),
      depth: mm(70),
      missing: [],
      entries: [],
    });
  });

  it('multiplies the width with the quantity, rounded up to whole pieces', () => {
    for (const [quantity, width] of [
      [3_000, 3 * 54],
      [2_500, 3 * 54],
    ] as const) {
      const state = stateWith((s) =>
        reassign(s, 'Q1', [{ articleId: article('BWN-HS-325'), quantity }]),
      );
      const size = resolveCabinetDeviceSize(state, deviceId('Q1'));
      expect([size.width, size.height]).toEqual([mm(width), mm(80)]);
    }
  });

  it('uses the article of the active variant', () => {
    const state = stateWith((s) => ({
      ...reassign(s, 'Q1', [
        { articleId: article('BWN-HS-325') },
        { articleId: article('BWN-LS-3C16'), variant: 'B' },
      ]),
      settings: { ...s.settings, articles: { ...s.settings.articles, activeVariant: 'B' } },
    }));
    expect(resolveCabinetDeviceSize(state, deviceId('Q1')).height).toBe(mm(90));
  });

  it('does not take a missing value from the second article', () => {
    const state = stateWith((s) => ({
      ...reassign(s, 'Q1', [
        { articleId: article('BWN-HS-325') },
        { articleId: article('BWN-LS-3C16') },
      ]),
      ...withoutDimension(s, 'BWN-HS-325', { width: null, depth: null }),
    }));
    expect(resolveCabinetDeviceSize(state, deviceId('Q1'))).toMatchObject({
      width: state.settings.cabinet.fallbackWidth,
      height: mm(80),
      depth: null,
      missing: ['width', 'depth'],
    });
  });

  it('falls back completely without an article', () => {
    const state = stateWith();
    expect(resolveCabinetDeviceSize(state, deviceId('M1'))).toMatchObject({
      width: mm(45),
      height: mm(80),
      depth: null,
      missing: ['width', 'height', 'depth'],
    });
  });

  it('sums the entries of a terminal strip', () => {
    const state = stateWith();
    const sizes = resolveCabinetDeviceSizes(
      state,
      ['X1', 'X2', 'X3'].map((c) => deviceId(c)),
    );
    expect([...sizes.values()].map((s) => [s.width, s.height, s.missing])).toEqual([
      [mm(48.5), mm(50), []],
      [mm(43.5), mm(50), []],
      [mm(50.2), mm(68), []],
    ]);
    const x1 = sizes.get(deviceId('X1'));
    let start = 0;
    for (const entry of x1?.entries ?? []) {
      expect(entry.start).toBe(start);
      start += entry.width;
    }
    expect(start).toBe(mm(48.5));
  });

  it('prefers the own article of a terminal over the terminal type', () => {
    const base = stateWith();
    const x1 = resolveCabinetDeviceSize(base, deviceId('X1'));
    const terminal = x1.entries.find((e) => base.stripEntries.get(e.entryId)?.kind === 'terminal');
    const state = stateWith((s) => ({
      articleAssignments: byId([
        ...s.articleAssignments,
        {
          id: '00000000-0000-4000-8000-00000000f010',
          articleId: article('BWN-EW-35'),
          owner: { kind: 'stripEntry', id: terminal?.entryId ?? '' },
          sortIndex: 10,
          quantity: 1_000,
          quantityMode: 'fixed',
          purpose: 'part',
          variant: '',
        },
      ]),
    }));
    expect(resolveCabinetDeviceSize(state, deviceId('X1')).width).toBe(x1.width - mm(6.2) + mm(8));
  });

  it('uses TerminalType.width without an article, else the fallback width', () => {
    const withoutArticles = (s: DocumentSnapshot): ArticleAssignment[] =>
      s.articleAssignments.filter((a) => a.owner.kind === 'device');
    const typed = stateWith((s) => ({
      articleAssignments: withoutArticles(s),
      terminalTypes: s.terminalTypes.map((t) => ({ ...t, width: mm(7) })),
    }));
    const size = resolveCabinetDeviceSize(typed, deviceId('X1'));
    // 5 terminals à 7, end plate 2 (fallback), 2 end brackets à 2 (fallback)
    expect(size.width).toBe(5 * mm(7) + 3 * mm(2));
    expect(size.missing).toEqual(['width', 'height', 'depth']);
    expect(size.entries.filter((e) => !e.widthMissing)).toHaveLength(5);
  });

  it('gives an empty strip the width of one fallback terminal', () => {
    const device = '00000000-0000-4000-8000-00000000f020';
    const state = stateWith((s) => {
      const template = s.devices.find((d) => d.id === deviceId('X1'));
      const strip = s.terminalStrips.find((t) => t.deviceId === deviceId('X1'));
      if (template === undefined || strip === undefined) throw new Error('X1');
      return {
        devices: byId([...s.devices, { ...template, id: device, productCode: 'X9' }]),
        terminalStrips: byId([
          ...s.terminalStrips,
          { ...strip, id: '00000000-0000-4000-8000-00000000f021', deviceId: device },
        ]),
      };
    });
    expect(resolveCabinetDeviceSize(state, device)).toMatchObject({
      width: state.settings.cabinet.fallbackTerminalWidth,
      height: state.settings.cabinet.fallbackHeight,
      missing: ['width', 'height', 'depth'],
      entries: [],
    });
  });
});

describe('terminal strip with incomplete terminals (review M8 W3)', () => {
  const size = (patch: object, order = 'BWN-DS-2.5') =>
    resolveCabinetDeviceSize(
      stateWith((s) => withoutDimension(s, order, patch)),
      deviceId('X3'),
    );

  it('reports height and depth of a terminal and assumes at least the fallback height', () => {
    const result = size({ height: null, depth: null });
    expect(result.missing).toEqual(['height', 'depth']);
    // 55 mm of the partition plate would be too low; the fallback is 80 mm.
    expect(result.height).toBe(mm(80));
    expect(result.depth).toBe(mm(50));
  });

  it('keeps the complete strip and ignores accessories without height or depth', () => {
    expect(size({}).missing).toEqual([]);
    expect(size({ height: null, depth: null }, 'BWN-EW-35').missing).toEqual([]);
    expect(size({ height: null, depth: null }, 'BWN-TP-2.5').missing).toEqual([]);
  });

  it('is a finding and „depth unknown“ in the layout', () => {
    const state = stateWith((s) =>
      withoutDimension(s, 'BWN-DS-2.5', { height: null, depth: null }),
    );
    const findings = computeCabinetLayout(state)
      .issues.filter((i) => i.deviceIds.includes(deviceId('X3')))
      .map((i) => `${i.code}:${i.severity}`);
    expect(findings).toContain('sizeMissing:warning');
    expect(findings).toContain('depthExceeded:info');
  });
});
