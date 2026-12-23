import { describe, expect, it } from 'vitest';
import type { DocumentState, PageObject, WireObject } from '../../../src/index';
import { applyChangeSet, BuiltinIds, getOrderedPages } from '../../../src/index';
import { createSequentialIdGenerator } from '../../../src/test-support/index';
import { CIRCUITS, circuitState } from '../../connectivity/circuitHelpers';
import { brief, check } from './helpers';

const circuit = (name: string): DocumentState => {
  const c = CIRCUITS.find((x) => x.name === name);
  if (c === undefined) throw new Error(name);
  return circuitState(c);
};

/**
 * M10: Die Testschaltungen legen Potenziale ohne Spannungsangabe an; `potential.voltageMissing` (Hinweis) meldet
 * das zu Recht und wird in den Erwartungen der Basisregeln ausgeklammert.
 */
const noVoltage = { 'potential.voltageMissing': false } as const;

describe('Regelprüfung der Testschaltungen (T4b-2)', () => {
  it('Motorstarter: keine Meldung (auch mit allen Regeln aktiv)', () => {
    const state = circuit('motor-starter');
    expect(check(state, { enabled: noVoltage }).messages).toEqual([]);
    expect(check(state).messages.map((m) => m.code)).toEqual(
      Array<string>(4).fill('potential.voltageMissing'),
    );
    expect(
      check(state, {
        enabled: { ...noVoltage, 'wire.notOrthogonal': true, 'connection.offGrid': true },
      }).messages,
    ).toEqual([]);
  });

  it('Wendeschütz: nur Hinweise net.potentialsMerged (L1/L3 hinter dem Phasentausch)', () => {
    const r = check(circuit('reversing-starter'), { enabled: noVoltage });
    expect(r.counts).toEqual({ error: 0, warning: 0, info: 4 });
    expect(r.messages.map(brief)).toMatchSnapshot();
  });

  it('Stern-Dreieck: nur Hinweis net.potentialsMerged am Sternpunkt ~-K3:2 (L1, L2, L3)', () => {
    const r = check(circuit('star-delta'), { enabled: noVoltage });
    expect(r.counts).toEqual({ error: 0, warning: 0, info: 1 });
    expect(r.messages.map(brief)).toEqual([
      'info net.potentialsMerged {"net":"~-K3:2","potentials":"L1, L2, L3","direct":""}',
    ]);
  });

  it('alle drei: keine error-Meldung, auch mit allen Regeln aktiv', () => {
    for (const c of CIRCUITS) {
      const r = check(circuitState(c), {
        enabled: { 'wire.notOrthogonal': true, 'connection.offGrid': true },
      });
      expect(r.counts.error, c.name).toBe(0);
      expect(r.counts.warning, c.name).toBe(0);
    }
  });
});

describe('Kurzschluss im Motorstarter (T4b-3)', () => {
  it('zusätzliche Leitung zwischen den Verbindern L1 und N → genau ein net.shortCircuit', () => {
    const state = circuit('motor-starter');
    const page1 = getOrderedPages(state)[0];
    if (page1 === undefined) throw new Error('keine Seite');
    const connectorOf = (name: string): PageObject => {
      const o = [...state.pageObjects.values()].find(
        (x) =>
          x.kind === 'potentialConnector' &&
          x.pageId === page1.id &&
          state.potentials.get(x.potentialId)?.name === name,
      );
      if (o === undefined) throw new Error(name);
      return o;
    };
    const l1 = connectorOf('L1');
    const n = connectorOf('N');
    const wire: WireObject = {
      id: createSequentialIdGenerator('rule-check-short')(),
      pageId: page1.id,
      layerId: BuiltinIds.layers.wires,
      z: 10_000,
      kind: 'wire',
      from: { type: 'connector', objectId: l1.id },
      to: { type: 'connector', objectId: n.id },
      vertices: [],
      routing: 'manual',
      attributes: { number: '', numberSource: 'none', crossSection: null, color: null },
      stroke: { color: null, width: null, lineType: null },
      label: null,
    };
    const next = applyChangeSet(state, {
      changes: [{ kind: 'pageObject', id: wire.id, before: null, after: wire }],
    });
    if (!next.ok) throw new Error(JSON.stringify(next.error));
    const r = check(next.value);
    const shorts = r.messages.filter((m) => m.code === 'net.shortCircuit');
    expect(r.counts.error).toBe(1);
    expect(shorts).toHaveLength(1);
    const m = shorts[0];
    expect(m?.severity).toBe('error');
    expect(m?.messageKey).toBe('ruleCheck.net.shortCircuit');
    expect(m?.params).toMatchObject({ potentials: 'L1, N', first: 'L1', second: 'N' });
    expect(m?.targets.map((t) => (t.type === 'object' ? t.objectId : ''))).toEqual([l1.id, n.id]);
    // erste Meldung im Bericht (Fehler zuerst)
    expect(r.messages[0]).toBe(m);
  });
});
