import { describe, expect, it } from 'vitest';
import { computeCabinetLayout, planCabinetPlacements } from '../../src/index';
import { deviceId, ids, mm, onRail, placementId, remount, stateWith } from './fixture';

describe('computeCabinetLayout geometry', () => {
  const state = stateWith();
  const layout = computeCabinetLayout(state);
  const box = (code: string) => {
    const b = layout.itemByDevice.get(deviceId(code))?.box;
    return b === undefined ? undefined : [b.minX, b.minY, b.maxX, b.maxY].map((v) => v / 100);
  };

  it('centres devices on the rail axis and places them by offset', () => {
    expect(box('A1')).toEqual([60, 70, 120, 170]);
    expect(box('K1')).toEqual([188, 281, 233, 359]);
    expect(box('X3')).toEqual([180, 486, 230.2, 554]);
    expect(box('P2')).toEqual([160, 100, 190, 130]);
    expect(layout.items).toHaveLength(14);
  });

  it('reports the rail usage of the golden cabinet', () => {
    const usage = (name: string) => {
      const u = layout.rails.get(ids.rails[name] ?? '');
      return [u?.usedLength, u?.freeLength, u?.largestGap].map((v) => (v ?? 0) / 100);
    };
    expect(usage('TS1')).toEqual([150, 270, 270]);
    expect(usage('TS2')).toEqual([243, 177, 137]);
    expect(usage('TS3')).toEqual([142.2, 277.8, 249.8]);
  });

  it('turns devices and gaps on a vertical rail', () => {
    const vertical = stateWith((s) => ({
      cabinetRails: s.cabinetRails.map((r) =>
        r.id === ids.rails['TS1']
          ? { ...r, orientation: 'vertical', position: { x: mm(350), y: mm(30) }, length: mm(160) }
          : r,
      ),
      cabinetPlacements: remount(s, { A1: onRail('TS1', 0), A2: onRail('TS1', 60, 2) }),
    }));
    const result = computeCabinetLayout(vertical);
    const a1 = result.itemByDevice.get(deviceId('A1'));
    // 60 x 100 turned: 100 wide, 60 high, centred on x = 367.5
    expect(a1?.rotation).toBe(90_000);
    expect(a1?.box).toEqual({ minX: mm(317.5), minY: mm(30), maxX: mm(417.5), maxY: mm(90) });
    expect(result.itemByDevice.get(deviceId('A2'))?.box.minX).toBe(mm(319.5));
    // -A4 reaches from 120 to 150, -A3 from 90 to 120
    expect(result.rails.get(ids.rails['TS1'] ?? '')).toMatchObject({
      usedLength: mm(150),
      largestGap: mm(10),
    });
  });

  it('plans placements seamlessly, in the first gap or behind the last part', () => {
    const offsets = (codes: readonly string[], rail: string, offset?: number) =>
      planCabinetPlacements(
        state,
        codes.map((c) => deviceId(c)),
        {
          type: 'rail',
          railId: ids.rails[rail] ?? '',
          ...(offset === undefined ? {} : { offset: mm(offset) }),
        },
      ).map((p) => (p.mount.type === 'rail' ? p.mount.offset / 100 : NaN));
    expect(offsets(['P1', 'P2'], 'TS2', 300)).toEqual([300, 330]);
    // gap behind -K2 (283), ahead of nothing
    expect(offsets(['P1', 'P2'], 'TS2')).toEqual([283, 313]);
    expect(offsets(['M1'], 'TS2')).toEqual([283]);
    expect(offsets(['Q1'], 'TS2')).toEqual([0]);
    // moved parts do not block their own place
    expect(offsets(['A1'], 'TS1')).toEqual([0]);
    const full = stateWith((s) => ({
      cabinetRails: s.cabinetRails.map((r) =>
        r.id === ids.rails['TS1'] ? { ...r, length: mm(160) } : r,
      ),
    }));
    const [planned] = planCabinetPlacements(full, [deviceId('Q1')], {
      type: 'rail',
      railId: ids.rails['TS1'] ?? '',
    });
    expect(planned?.mount).toMatchObject({ offset: mm(150) });
    expect(planned?.id).toBe(placementId('Q1'));
  });

  it('plans surface placements side by side with the larger clearance', () => {
    const spaced = stateWith((s) => ({
      cabinetPlacements: s.cabinetPlacements.map((p) =>
        p.id === placementId('P1')
          ? { ...p, clearance: { top: 0, right: mm(7), bottom: 0, left: 0 } }
          : p,
      ),
    }));
    const planned = planCabinetPlacements(spaced, [deviceId('P1'), deviceId('P2')], {
      type: 'surface',
      surfaceId: ids.surfaces.door,
      position: { x: mm(10), y: mm(20) },
    });
    expect(planned.map((p) => (p.mount.type === 'surface' ? p.mount.position.x : 0))).toEqual([
      mm(10),
      mm(47),
    ]);
  });

  it('costs nothing without a cabinet', () => {
    const empty = stateWith(() => ({
      cabinets: [],
      cabinetSurfaces: [],
      cabinetRails: [],
      cabinetDucts: [],
      cabinetPlacements: [],
      pageObjects: [],
    }));
    const result = computeCabinetLayout(empty);
    expect([result.items.length, result.issues.length, result.unplaced.size]).toEqual([0, 0, 0]);
  });
});
