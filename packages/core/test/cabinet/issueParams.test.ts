import { describe, expect, it } from 'vitest';
import { cabinetIssueParams, checkCabinetPlacement } from '../../src/index';
import { deviceId, ids, mm, stateWith } from './fixture';

const texts = {
  device: (id: string) => (id === deviceId('K2') ? '-K2' : '-other'),
  millimetres: (value: number) => String(value / 100).replace('.', ','),
};

describe('cabinetIssueParams (review M8 N16)', () => {
  it('names preview placements and formats lengths as the caller says', () => {
    // A device that is not placed yet gets a preview placement, sticking out by 25,5 mm.
    const state = stateWith((s) => ({
      cabinetPlacements: s.cabinetPlacements.filter((p) => p.deviceId !== deviceId('K2')),
    }));
    const { issues } = checkCabinetPlacement(state, [deviceId('K2')], {
      type: 'rail',
      railId: ids.rails['TS2'] ?? '',
      offset: mm(400.5),
    });
    const beyond = issues.find((i) => i.code === 'beyondRail');
    if (!beyond) throw new Error('beyondRail');
    expect(cabinetIssueParams(state, beyond, texts)).toEqual({
      name: 'Schaltschrank S1, Montageplatte',
      devices: '-K2',
      number: '25,5',
    });
  });
});
