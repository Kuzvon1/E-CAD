import { describe, expect, it } from 'vitest';
import { createDuctNetwork, linearPartBox } from '../../src/cabinet';
import type { DuctGeometry, DuctRouteEnd } from '../../src/contracts/cabinetLayout';

const horizontal = (id: string, x: number, y: number, length: number): DuctGeometry => ({
  id,
  orientation: 'horizontal',
  box: linearPartBox('horizontal', { x, y }, length, 40),
});
const vertical = (id: string, x: number, y: number, length: number): DuctGeometry => ({
  id,
  orientation: 'vertical',
  box: linearPartBox('vertical', { x, y }, length, 40),
});
const at = (x: number, y: number, access: DuctRouteEnd['access'] = 'vertical'): DuctRouteEnd => ({
  point: { x, y },
  access,
});

describe('duct network', () => {
  it('no ducts: no route', () => {
    expect(createDuctNetwork([]).route(at(0, 0), at(10, 10))).toBeNull();
    expect(createDuctNetwork([]).route(at(0, 0, 'any'), at(10, 10, 'any'))).toBeNull();
  });

  it('single duct; up and down equally long: the upper duct wins', () => {
    const net = createDuctNetwork([horizontal('low', 0, 180, 500), horizontal('up', 0, -20, 500)]);
    expect(net.route(at(100, 100), at(300, 100))).toEqual({
      length: 400,
      segments: [{ ductId: 'up', from: 100, to: 300 }],
    });
  });

  it('T joint', () => {
    // Trunk axis y = 20; the branch (axis x = 220) starts at the lower edge of the trunk.
    const net = createDuctNetwork([
      horizontal('trunk', 0, 0, 500),
      vertical('branch', 200, 40, 300),
    ]);
    const route = net.route(at(20, 100), at(300, 200, 'horizontal'));
    expect(route).toEqual({
      length: 80 + 200 + 20 + 160 + 80,
      segments: [
        { ductId: 'trunk', from: 20, to: 220 },
        { ductId: 'branch', from: 40, to: 200 },
      ],
    });
  });

  it('cross joint', () => {
    const net = createDuctNetwork([horizontal('h', 0, 80, 400), vertical('v', 180, 0, 200)]);
    const route = net.route(at(20, 150), at(250, 20, 'horizontal'));
    expect(route).toEqual({
      length: 50 + 180 + 80 + 50,
      segments: [
        { ductId: 'h', from: 20, to: 200 },
        { ductId: 'v', from: 100, to: 20 },
      ],
    });
  });

  it('parallel overlapping ducts change in the middle of the common stretch', () => {
    const net = createDuctNetwork([horizontal('a', 0, 0, 300), horizontal('b', 100, 30, 300)]);
    // From x = 50 only duct a is reachable, from x = 350 only duct b.
    expect(net.route(at(50, -50), at(350, 100))).toEqual({
      length: 70 + 150 + 30 + 150 + 50,
      segments: [
        { ductId: 'a', from: 50, to: 200 },
        { ductId: 'b', from: 200, to: 350 },
      ],
    });
  });

  it('unconnected duct: no route', () => {
    const net = createDuctNetwork([horizontal('a', 0, 0, 100), horizontal('b', 200, 0, 100)]);
    expect(net.route(at(50, 100), at(250, 100))).toBeNull();
  });

  it('end next to every duct: no route', () => {
    const net = createDuctNetwork([horizontal('a', 100, 0, 100)]);
    expect(net.route(at(150, 100), at(50, 100))).toBeNull();
    expect(net.route(at(150, 100), at(50, 100, 'any'))?.segments).toEqual([
      { ductId: 'a', from: 150, to: 100 },
    ]);
  });

  const ring = createDuctNetwork([
    horizontal('top', 0, 0, 1000),
    horizontal('bottom', 0, 500, 1000),
    vertical('left', 0, 0, 540),
    vertical('right', 960, 0, 540),
  ]);

  it('ring: the shorter side wins', () => {
    const route = ring.route(at(200, 100, 'any'), at(200, 440, 'any'));
    expect(route?.segments.map((s) => s.ductId)).toEqual(['top', 'left', 'bottom']);
    const other = ring.route(at(800, 100, 'any'), at(800, 440, 'any'));
    expect(other?.segments.map((s) => s.ductId)).toEqual(['top', 'right', 'bottom']);
  });

  it('two equally long ways: smaller duct numbers win', () => {
    // Exactly in the middle of the ring, left and right are mirror images.
    const route = ring.route(at(500, 100, 'any'), at(500, 440, 'any'));
    expect(route?.segments.map((s) => s.ductId)).toEqual(['top', 'left', 'bottom']);
  });

  it('equally long: fewer ducts win', () => {
    // Above: two ducts end to end (lower numbers). Below: one duct. Both ways are equally long.
    const net = createDuctNetwork([
      horizontal('u1', 0, 0, 200),
      horizontal('u2', 200, 0, 200),
      horizontal('d', 0, 200, 400),
    ]);
    const route = net.route(at(50, 120), at(350, 120));
    expect(route).toEqual({ length: 500, segments: [{ ductId: 'd', from: 50, to: 350 }] });
  });

  it('does not depend on the order of the input', () => {
    const ducts = [horizontal('a', 0, 0, 200), horizontal('b', 0, 200, 200)];
    const one = createDuctNetwork(ducts).route(at(10, 120), at(90, 120));
    const two = createDuctNetwork([...ducts].reverse()).route(at(10, 120), at(90, 120));
    expect(two).toEqual(one);
  });

  it('rotated device leaves sideways only', () => {
    const net = createDuctNetwork([horizontal('h', 0, 0, 500), vertical('v', 0, 0, 500)]);
    const route = net.route(at(100, 300, 'horizontal'), at(100, 400, 'horizontal'));
    expect(route).toEqual({
      length: 80 + 100 + 80,
      segments: [{ ductId: 'v', from: 300, to: 400 }],
    });
  });
});
