import { describe, expect, it } from 'vitest';
import type { JunctionObject, PageObject, StructureNode } from '../../../src/index';
import { createSequentialIdGenerator, testSymbols } from '../../../src/test-support/index';
import { at, free, messagesOf, pin, Scenario, stateOf } from './helpers';

/** Testsymbole: Schließer `c1` (13) oben auf (x, y), `c2` (14) bei (x, y + 1600); Raster 400. */

function replaceObject<T extends PageObject>(s: Scenario, o: T, patch: Partial<T>): void {
  const i = s.objects.findIndex((x) => x.id === o.id);
  s.objects[i] = { ...o, ...patch };
}

describe('connection.open', () => {
  it('positiv: unverdrahteter Anschluss → Warnung mit Kennzeichen, Bezeichnung und Punkt', () => {
    const s = new Scenario('open');
    const p = s.page(1);
    const l1 = s.potential('L1');
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    s.wire(p, at(s.connector(p, l1, 4000, 2000)), pin(k1, 'c1'));
    const ms = messagesOf(s.state(), 'connection.open');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.severity).toBe('warning');
    expect(ms[0]?.params).toEqual({ device: '-K1', connection: '14' });
    expect(ms[0]?.targets).toEqual([
      {
        type: 'object',
        pageId: p.id,
        objectId: k1.id,
        connectionId: 'c2',
        point: { x: 4000, y: 5600 },
      },
    ]);
    expect(ms[0]?.key).toBe(`connection.open|${k1.id}:c2`);
  });

  it('negativ: beide Seiten verdrahtet; Klemme mit einer verdrahteten Seite (Brücke)', () => {
    const s = new Scenario('open-neg');
    const p = s.page(1);
    const l1 = s.potential('L1');
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    const k2 = s.symbol(p, testSymbols.coil, s.device('K2'), 4000, 8000);
    const x1 = s.symbol(p, testSymbols.terminal, s.device('X1'), 8000, 4000);
    s.wire(p, at(s.connector(p, l1, 4000, 2000)), pin(k1, 'c1'));
    s.wire(p, pin(k1, 'c2'), pin(k2, 'c1'));
    s.wire(p, pin(k2, 'c2'), pin(x1, 'c1'), [
      { x: 4000, y: 10400 },
      { x: 8000, y: 10400 },
      { x: 8000, y: 3600 },
    ]);
    expect(messagesOf(s.state(), 'connection.open')).toEqual([]);
  });
});

describe('connection.offGrid', () => {
  it('ist standardmäßig aus; aktiviert meldet eine Instanz neben dem Raster einmal', () => {
    const s = new Scenario('grid');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4050, 4000);
    s.symbol(p, testSymbols.contactNO, s.device('K2'), 8000, 4000);
    const state = s.state();
    expect(
      messagesOf(state, 'connection.offGrid', { enabled: { 'connection.offGrid': false } }),
    ).toEqual([]);
    const ms = messagesOf(state, 'connection.offGrid');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.severity).toBe('info');
    expect(ms[0]?.params).toEqual({ device: '-K1', connection: '13', count: 2, grid: 400 });
    expect(ms[0]?.targets[0]).toMatchObject({ objectId: k1.id, connectionId: 'c1' });
  });

  it('negativ: Seitenraster der Seite gilt (200 statt Projektraster 400)', () => {
    const s = new Scenario('grid-page');
    const p = s.page(1);
    s.pages[0] = { ...p, gridSize: 200 };
    s.symbol(p, testSymbols.contactNO, s.device('K1'), 4200, 4000);
    expect(messagesOf(s.state(), 'connection.offGrid')).toEqual([]);
  });
});

describe('wire.openEnd', () => {
  it('positiv: freies Ende → Fehler mit Punkt; zwei freie Enden → eine Meldung, zwei Ziele', () => {
    const s = new Scenario('openEnd');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    const w1 = s.wire(p, pin(k1, 'c2'), free(4000, 8000));
    const w2 = s.wire(p, free(10000, 2000), free(12000, 2000));
    const ms = messagesOf(s.state(), 'wire.openEnd');
    expect(ms).toHaveLength(2);
    expect(ms.every((m) => m.severity === 'error')).toBe(true);
    const m1 = ms.find((m) => m.targets[0]?.type === 'object' && m.targets[0].objectId === w1.id);
    expect(m1?.targets).toHaveLength(1);
    expect(m1?.params['ends']).toBe(1);
    expect(m1?.targets[0]).toMatchObject({ point: { x: 4000, y: 8000 } });
    const m2 = ms.find((m) => m.targets[0]?.type === 'object' && m.targets[0].objectId === w2.id);
    expect(m2?.targets).toHaveLength(2);
    expect(m2?.params['ends']).toBe(2);
    expect(m2?.key).toBe(`wire.openEnd|${w2.id}`);
  });

  it('negativ: beide Enden verankert', () => {
    const s = new Scenario('openEnd-neg');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    const k2 = s.symbol(p, testSymbols.coil, s.device('K2'), 4000, 8000);
    s.wire(p, pin(k1, 'c2'), pin(k2, 'c1'));
    expect(messagesOf(s.state(), 'wire.openEnd')).toEqual([]);
  });
});

describe('wire.crossesAnchor', () => {
  it('positiv: Leitung läuft über einen fremden Anschluss und einen fremden Knoten', () => {
    const s = new Scenario('cross');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 2000);
    const k2 = s.symbol(p, testSymbols.coil, s.device('K2'), 4000, 12000);
    // -K3 steht mit -K3:13 bei (4000, 6000) mitten auf der senkrechten Leitung
    const k3 = s.symbol(p, testSymbols.contactNO, s.device('K3'), 4000, 6000);
    const j = s.junction(p, 4000, 10000);
    s.wire(p, pin(k1, 'c2'), pin(k2, 'c1'));
    const ms = messagesOf(s.state(), 'wire.crossesAnchor');
    expect(ms).toHaveLength(3);
    expect(ms.every((m) => m.severity === 'warning')).toBe(true);
    expect(
      ms.map((m) => `${String(m.params['anchorKind'])} ${String(m.params['anchor'])}`).sort(),
    ).toEqual(['junction ', 'symbol -K3:13', 'symbol -K3:14']);
    const keys = ms
      .map((m) => m.targets[1])
      .map((t) => (t?.type === 'object' ? `${t.objectId}:${t.connectionId ?? ''}` : ''));
    expect(keys.sort()).toEqual([`${j.id}:`, `${k3.id}:c1`, `${k3.id}:c2`].sort());
    expect(ms.find((m) => m.params['anchorKind'] === 'junction')?.targets[0]).toMatchObject({
      point: { x: 4000, y: 10000 },
    });
  });

  it('positiv: freies Leitungsende liegt auf einem Anschluss (sieht verbunden aus)', () => {
    const s = new Scenario('cross-free');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    const k2 = s.symbol(p, testSymbols.coil, s.device('K2'), 8000, 4000);
    s.wire(p, pin(k1, 'c1'), free(8000, 4000), [
      { x: 4000, y: 2000 },
      { x: 8000, y: 2000 },
    ]);
    const ms = messagesOf(s.state(), 'wire.crossesAnchor');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.targets[1]).toMatchObject({ objectId: k2.id, connectionId: 'c1' });
  });

  it('negativ: Leitung endet an ihren eigenen Ankern, Abzweig über Knoten', () => {
    const s = new Scenario('cross-neg');
    const p = s.page(1);
    const k1 = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 2000);
    const k2 = s.symbol(p, testSymbols.coil, s.device('K2'), 4000, 8000);
    const k3 = s.symbol(p, testSymbols.coil, s.device('K3'), 8000, 8000);
    const j = s.junction(p, 4000, 6000);
    s.wire(p, pin(k1, 'c2'), at(j));
    s.wire(p, at(j), pin(k2, 'c1'));
    s.wire(p, at(j), pin(k3, 'c1'), [{ x: 8000, y: 6000 }]);
    expect(messagesOf(s.state(), 'wire.crossesAnchor')).toEqual([]);
  });
});

describe('wire.overlap', () => {
  it('positiv: zwei Leitungen überdecken sich waagerecht; schräg kollinear ebenso', () => {
    const s = new Scenario('overlap');
    const p = s.page(1);
    const a = s.symbol(p, testSymbols.contactNO, s.device('K1'), 2000, 4000);
    const b = s.symbol(p, testSymbols.contactNO, s.device('K2'), 10000, 4000);
    const c = s.symbol(p, testSymbols.contactNO, s.device('K3'), 4000, 4000);
    const d = s.symbol(p, testSymbols.contactNO, s.device('K4'), 12000, 4000);
    const w1 = s.wire(p, pin(a, 'c1'), pin(b, 'c1'), [
      { x: 2000, y: 2000 },
      { x: 10000, y: 2000 },
    ]);
    const w2 = s.wire(p, pin(c, 'c1'), pin(d, 'c1'), [
      { x: 4000, y: 2000 },
      { x: 12000, y: 2000 },
    ]);
    const ms = messagesOf(s.state(), 'wire.overlap');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.severity).toBe('warning');
    expect(ms[0]?.targets.map((t) => (t.type === 'object' ? t.objectId : '')).sort()).toEqual(
      [w1.id, w2.id].sort(),
    );
    expect(ms[0]?.targets[0]).toMatchObject({ point: { x: 7000, y: 2000 } });
    expect(ms[0]?.params['sameNet']).toBe(false);

    const t = new Scenario('overlap-diag');
    const q = t.page(1);
    t.wire(q, free(0, 0), free(4000, 4000));
    t.wire(q, free(2000, 2000), free(6000, 6000));
    expect(messagesOf(t.state(), 'wire.overlap')).toHaveLength(1);
  });

  it('negativ: Leitungen berühren sich nur in einem Punkt oder laufen parallel', () => {
    const s = new Scenario('overlap-neg');
    const p = s.page(1);
    s.wire(p, free(0, 2000), free(4000, 2000));
    s.wire(p, free(4000, 2000), free(8000, 2000));
    s.wire(p, free(0, 2400), free(8000, 2400));
    s.wire(p, free(0, 0), free(4000, 4000));
    s.wire(p, free(0, 400), free(4000, 4400));
    expect(messagesOf(s.state(), 'wire.overlap')).toEqual([]);
  });
});

describe('wire.notOrthogonal', () => {
  it('positiv (aktiviert): schräges Segment → Hinweis mit Segmentmitte', () => {
    const s = new Scenario('diag');
    const p = s.page(1);
    s.wire(p, free(0, 0), free(4000, 4000), [{ x: 0, y: 2000 }]);
    const ms = messagesOf(s.state(), 'wire.notOrthogonal');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.severity).toBe('info');
    expect(ms[0]?.targets[0]).toMatchObject({ point: { x: 2000, y: 3000 } });
  });

  it('negativ: standardmäßig aus; orthogonale Leitung meldet nichts', () => {
    const s = new Scenario('diag-neg');
    const p = s.page(1);
    s.wire(p, free(0, 0), free(4000, 4000), [{ x: 0, y: 2000 }]);
    s.wire(p, free(8000, 0), free(12000, 4000), [{ x: 8000, y: 4000 }]);
    const state = s.state();
    expect(
      messagesOf(state, 'wire.notOrthogonal', { enabled: { 'wire.notOrthogonal': false } }),
    ).toEqual([]);
    expect(messagesOf(state, 'wire.notOrthogonal')).toHaveLength(1);
  });
});

describe('junction.crossWithoutDot', () => {
  function cross(style: JunctionObject['style'], arms: number) {
    const s = new Scenario(`junction-${style}-${String(arms)}`);
    const p = s.page(1);
    const j = s.junction(p, 8000, 8000);
    replaceObject(s, j as JunctionObject, { style });
    const ends = [
      [8000, 4000],
      [12000, 8000],
      [8000, 12000],
      [4000, 8000],
    ].slice(0, arms);
    ends.forEach(([x, y], i) => {
      const k = s.symbol(p, testSymbols.contactNO, s.device(`K${String(i + 1)}`), x ?? 0, y ?? 0);
      s.wire(p, at(j), pin(k, 'c1'));
    });
    return { state: s.state(), j };
  }

  it('positiv: Kreuzungsabzweig mit Darstellung ohne Punkt', () => {
    const { state, j } = cross('plain', 4);
    const ms = messagesOf(state, 'junction.crossWithoutDot');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.severity).toBe('warning');
    expect(ms[0]?.targets[0]).toMatchObject({ objectId: j.id, point: { x: 8000, y: 8000 } });
  });

  it('negativ: automatisch (Punkt) oder T-Abzweig ohne Punkt', () => {
    expect(messagesOf(cross('auto', 4).state, 'junction.crossWithoutDot')).toEqual([]);
    expect(messagesOf(cross('plain', 3).state, 'junction.crossWithoutDot')).toEqual([]);
  });
});

describe('net.shortCircuit (synthetisch)', () => {
  function shorted(
    a: [string, 'L' | 'N' | 'PE' | 'PEN' | 'DCMinus'],
    b: [string, 'L' | 'N' | 'PE' | 'PEN' | 'DCMinus'],
  ) {
    const s = new Scenario(`short-${a[0]}-${b[0]}`);
    const p = s.page(1);
    const pa = s.potential(a[0], a[1]);
    const pb = s.potential(b[0], b[1]);
    const k = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    const ca = s.connector(p, pa, 4000, 2000);
    const cb = s.connector(p, pb, 8000, 2000);
    s.wire(p, at(ca), pin(k, 'c1'));
    s.wire(p, at(cb), pin(k, 'c1'), [
      { x: 8000, y: 3200 },
      { x: 4000, y: 3200 },
    ]);
    s.wire(p, pin(k, 'c2'), free(4000, 8000));
    return { state: s.state(), ca, cb };
  }

  it('positiv: L1 und N → Fehler mit beiden Namen und beiden Verbindern', () => {
    const { state, ca, cb } = shorted(['L1', 'L'], ['N', 'N']);
    const ms = messagesOf(state, 'net.shortCircuit');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.severity).toBe('error');
    expect(ms[0]?.params).toEqual({ net: 'L1 | N', potentials: 'L1, N', first: 'L1', second: 'N' });
    expect(ms[0]?.targets.map((t) => (t.type === 'object' ? t.objectId : ''))).toEqual([
      ca.id,
      cb.id,
    ]);
  });

  it('N und PE ohne PEN bleibt Fehler; PE mit 0 V oder PEN mit N nur Warnung (Schutzleiterverbindung)', () => {
    expect(
      messagesOf(shorted(['N', 'N'], ['PE', 'PE']).state, 'net.shortCircuit')[0]?.severity,
    ).toBe('error');
    expect(
      messagesOf(shorted(['0V', 'DCMinus'], ['PE', 'PE']).state, 'net.shortCircuit')[0]?.severity,
    ).toBe('warning');
    expect(
      messagesOf(shorted(['N', 'N'], ['PEN', 'PEN']).state, 'net.shortCircuit')[0]?.severity,
    ).toBe('warning');
    expect(
      messagesOf(shorted(['L1', 'L'], ['PEN', 'PEN']).state, 'net.shortCircuit')[0]?.severity,
    ).toBe('error');
    // L1 direkt am Schutzleiter ist ein Kurzschluss, keine Schutzleiterverbindung (Review N2).
    expect(
      messagesOf(shorted(['L1', 'L'], ['PE', 'PE']).state, 'net.shortCircuit')[0]?.severity,
    ).toBe('error');
    // Override gleich dem Standard (error) ändert nichts: die Herabstufung bleibt (ADR 0022 Nachtrag).
    expect(
      messagesOf(shorted(['0V', 'DCMinus'], ['PE', 'PE']).state, 'net.shortCircuit', {
        severity: { 'net.shortCircuit': 'error' },
      })[0]?.severity,
    ).toBe('warning');
    // Vom Standard abweichender Override gilt für alle Befunde der Regel.
    const info = { severity: { 'net.shortCircuit': 'info' as const } };
    expect(
      messagesOf(shorted(['0V', 'DCMinus'], ['PE', 'PE']).state, 'net.shortCircuit', info)[0]
        ?.severity,
    ).toBe('info');
    expect(
      messagesOf(shorted(['L1', 'L'], ['N', 'N']).state, 'net.shortCircuit', info)[0]?.severity,
    ).toBe('info');
  });

  it('negativ: gleiches Potenzial an zwei Verbindern', () => {
    const s = new Scenario('short-neg');
    const p = s.page(1);
    const l1 = s.potential('L1');
    const k = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    s.wire(p, at(s.connector(p, l1, 4000, 2000)), pin(k, 'c1'));
    s.wire(p, at(s.connector(p, l1, 8000, 2000)), pin(k, 'c1'), [
      { x: 8000, y: 3200 },
      { x: 4000, y: 3200 },
    ]);
    expect(messagesOf(s.state(), 'net.shortCircuit')).toEqual([]);
  });
});

describe('net.potentialsMerged (synthetisch)', () => {
  it('positiv: zwei Potenziale laufen über Schließer in ein Netz; negativ: nur eines', () => {
    const build = (second: boolean) => {
      const s = new Scenario(`merged-${String(second)}`);
      const p = s.page(1);
      const l1 = s.potential('L1');
      const l2 = s.potential('L2');
      const a = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
      const b = s.symbol(p, testSymbols.contactNO, s.device('K2'), 8000, 4000);
      const m = s.symbol(p, testSymbols.coil, s.device('K3'), 4000, 8000);
      s.wire(p, at(s.connector(p, l1, 4000, 2000)), pin(a, 'c1'));
      s.wire(p, at(s.connector(p, second ? l2 : l1, 8000, 2000)), pin(b, 'c1'));
      s.wire(p, pin(a, 'c2'), pin(m, 'c1'));
      s.wire(p, pin(b, 'c2'), pin(m, 'c1'), [
        { x: 8000, y: 7200 },
        { x: 4000, y: 7200 },
      ]);
      s.wire(p, pin(m, 'c2'), at(s.connector(p, s.potential('N', 'N'), 4000, 11200)));
      return s.state();
    };
    const ms = messagesOf(build(true), 'net.potentialsMerged');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.severity).toBe('info');
    expect(ms[0]?.params).toMatchObject({ potentials: 'L1, L2', direct: '' });
    expect(messagesOf(build(false), 'net.potentialsMerged')).toEqual([]);
  });

  type T = 'L' | 'N' | 'PE' | 'PEN' | 'DCPlus' | 'DCMinus';
  /** `src` läuft über einen Schließer in ein Netz, das direkt `direct` trägt. */
  function switched(src: [string, T], direct: [string, T]) {
    const s = new Scenario(`switched-${src[0]}-${direct[0]}`);
    const p = s.page(1);
    const k = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    s.wire(p, at(s.connector(p, s.potential(src[0], src[1]), 4000, 2000)), pin(k, 'c1'));
    s.wire(p, pin(k, 'c2'), at(s.connector(p, s.potential(direct[0], direct[1]), 4000, 8000)));
    return s.state();
  }
  const severityOf = (src: [string, T], direct: [string, T]) => {
    const ms = messagesOf(switched(src, direct), 'net.potentialsMerged');
    expect(ms).toHaveLength(1);
    return ms[0]?.severity;
  };

  it('Kurzschluss über Schaltglied (direkt 0 V, weitergegeben L/DC+ oder umgekehrt) ist Warnung', () => {
    expect(severityOf(['L1', 'L'], ['N', 'N'])).toBe('warning');
    expect(severityOf(['L1', 'L'], ['PE', 'PE'])).toBe('warning');
    expect(severityOf(['L1', 'L'], ['PEN', 'PEN'])).toBe('warning');
    expect(severityOf(['24V', 'DCPlus'], ['0V', 'DCMinus'])).toBe('warning');
    expect(severityOf(['N', 'N'], ['L1', 'L'])).toBe('warning');
    expect(severityOf(['0V', 'DCMinus'], ['24V', 'DCPlus'])).toBe('warning');
    const ms = messagesOf(switched(['L1', 'L'], ['N', 'N']), 'net.potentialsMerged');
    expect(ms[0]?.params).toMatchObject({ potentials: 'L1, N', direct: 'N' });
  });

  it('L1 → L1.1 hinter dem Hauptschalter und Außenleiter untereinander bleiben Hinweis', () => {
    expect(severityOf(['L1', 'L'], ['L1.1', 'L'])).toBe('info');
    expect(severityOf(['L3', 'L'], ['L1', 'L'])).toBe('info');
    expect(severityOf(['N', 'N'], ['PE', 'PE'])).toBe('info');
    expect(severityOf(['24V', 'DCPlus'], ['L1', 'L'])).toBe('info');
  });

  it('Override gleich dem Standard (info) lässt die Warnung stehen, abweichender gilt für alle', () => {
    const state = switched(['L1', 'L'], ['N', 'N']);
    const sev = (s: 'error' | 'warning' | 'info') =>
      messagesOf(state, 'net.potentialsMerged', { severity: { 'net.potentialsMerged': s } })[0]
        ?.severity;
    expect(sev('info')).toBe('warning');
    expect(sev('error')).toBe('error');
  });
});

describe('net.withoutPins', () => {
  it('positiv: Leitung zwischen Unterbrechungsstelle und Knoten erreicht keinen Anschluss', () => {
    const s = new Scenario('nopins');
    const p = s.page(1);
    const x = s.continuation(p, 'X1', 2000, 2000);
    const j = s.junction(p, 6000, 2000);
    const w = s.wire(p, at(x), at(j));
    const ms = messagesOf(s.state(), 'net.withoutPins');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.params).toEqual({ net: 'X1', wires: 1 });
    expect(ms[0]?.targets[0]).toMatchObject({ objectId: w.id });
  });

  it('negativ: einzelner Potenzialverbinder ohne Leitung (Einspeisemarke); freies Ende meldet nur wire.openEnd', () => {
    const s = new Scenario('nopins-neg');
    const p = s.page(1);
    s.connector(p, s.potential('N', 'N'), 2000, 2000);
    s.wire(p, at(s.continuation(p, 'X2', 6000, 2000)), free(10000, 2000));
    s.continuation(p, 'X2', 6000, 6000);
    const state = s.state();
    expect(messagesOf(state, 'net.withoutPins')).toEqual([]);
    expect(messagesOf(state, 'wire.openEnd')).toHaveLength(1);
  });
});

describe('continuation.unpaired', () => {
  it('positiv: Bezeichnung nur einmal im Projekt', () => {
    const s = new Scenario('unpaired');
    const p = s.page(1);
    const k = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    const x = s.continuation(p, 'X9', 1200, 4000);
    s.wire(p, at(x), pin(k, 'c1'));
    const ms = messagesOf(s.state(), 'continuation.unpaired');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.params).toEqual({ name: 'X9' });
    expect(ms[0]?.targets[0]).toMatchObject({ objectId: x.id });
  });

  it('negativ: Gegenstück auf anderer Seite (auch wenn nur Seite 1 geprüft wird)', () => {
    const s = new Scenario('unpaired-neg');
    const p1 = s.page(1);
    const p2 = s.page(2);
    s.continuation(p1, 'X9', 1200, 4000);
    s.continuation(p2, 'X9', 1200, 4000);
    expect(messagesOf(s.state(), 'continuation.unpaired', { pageIds: [p1.id] })).toEqual([]);
  });
});

describe('potential.unused', () => {
  it('positiv: Potenzial ohne Verbinder (bleibt auch bei Seitenauswahl)', () => {
    const s = new Scenario('unused');
    const p = s.page(1);
    const pe = s.potential('PE', 'PE');
    s.connector(p, s.potential('L1'), 2000, 2000);
    const ms = messagesOf(s.state(), 'potential.unused', { pageIds: [p.id] });
    expect(ms).toHaveLength(1);
    expect(ms[0]?.params).toEqual({ name: 'PE' });
    expect(ms[0]?.targets).toEqual([{ type: 'potential', potentialId: pe.id }]);
  });

  it('negativ: jedes Potenzial hat einen Verbinder', () => {
    const s = new Scenario('unused-neg');
    const p = s.page(1);
    s.connector(p, s.potential('L1'), 2000, 2000);
    expect(messagesOf(s.state(), 'potential.unused')).toEqual([]);
  });
});

describe('device.duplicateProductCode (Doppel-BMK)', () => {
  const gen = createSequentialIdGenerator('rule-check-nodes');
  const a1 = gen();
  const a2 = gen();
  const nodes: StructureNode[] = [
    {
      id: a1,
      aspect: 'function',
      parentId: null,
      code: 'A1',
      description: '',
      sortOrder: 1,
    },
    {
      id: a2,
      aspect: 'function',
      parentId: null,
      code: 'A2',
      description: '',
      sortOrder: 2,
    },
  ];
  function twoK1(scope: 'project' | 'structure', secondCode = 'K1') {
    const s = new Scenario(`dup-${scope}-${secondCode}`);
    const p = s.page(1);
    const d1 = s.device('K1');
    const d2 = s.device(secondCode);
    s.devices[0] = { ...d1, functionNodeId: a1 };
    s.devices[1] = { ...d2, functionNodeId: a2 };
    s.symbol(p, testSymbols.coil, d1, 4000, 4000);
    s.symbol(p, testSymbols.coil, d2, 8000, 4000);
    const state = stateOf(s, {
      structureNodes: nodes,
      settings: (b) => ({ ...b, designation: { ...b.designation, numberingScope: scope } }),
    });
    return { state, d1, d2 };
  }

  it('positiv: -K1 in =A1 und =A2 → Warnung bei Zählbereich project', () => {
    const { state, d1, d2 } = twoK1('project');
    const ms = messagesOf(state, 'device.duplicateProductCode');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.severity).toBe('warning');
    expect(ms[0]?.params).toEqual({ code: 'K1', devices: '=A1-K1, =A2-K1', count: 2 });
    expect(ms[0]?.targets).toEqual([
      { type: 'device', deviceId: d1.id },
      { type: 'device', deviceId: d2.id },
    ]);
  });

  it('positiv: Hinweis bei Zählbereich structure', () => {
    const ms = messagesOf(twoK1('structure').state, 'device.duplicateProductCode');
    expect(ms.map((m) => m.severity)).toEqual(['info']);
  });

  it('negativ: verschiedene Produktcodes', () => {
    expect(messagesOf(twoK1('project', 'K2').state, 'device.duplicateProductCode')).toEqual([]);
  });
});

describe('device.missingDesignation', () => {
  it('positiv: Betriebsmittel ohne Produktcode mit Darstellung; negativ: ohne Darstellung', () => {
    const s = new Scenario('missing');
    const p = s.page(1);
    const d = s.device('');
    s.device('');
    const o = s.symbol(p, testSymbols.coil, d, 4000, 4000);
    const ms = messagesOf(s.state(), 'device.missingDesignation');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.severity).toBe('warning');
    expect(ms[0]?.targets).toEqual([
      { type: 'object', pageId: p.id, objectId: o.id },
      { type: 'device', deviceId: d.id },
    ]);
  });

  it('negativ: alle gekennzeichnet', () => {
    const s = new Scenario('missing-neg');
    s.symbol(s.page(1), testSymbols.coil, s.device('K1'), 4000, 4000);
    expect(messagesOf(s.state(), 'device.missingDesignation')).toEqual([]);
  });
});

describe('device.duplicateConnectionName', () => {
  it('positiv: zwei Schließer 13/14 am selben Betriebsmittel → je Bezeichnung eine Meldung', () => {
    const s = new Scenario('dupconn');
    const p = s.page(1);
    const k1 = s.device('K1');
    const a = s.symbol(p, testSymbols.contactNO, k1, 4000, 4000);
    const b = s.symbol(p, testSymbols.contactNO, k1, 8000, 4000);
    const ms = messagesOf(s.state(), 'device.duplicateConnectionName');
    expect(ms.map((m) => m.params)).toEqual([
      { device: '-K1', connection: '13', count: 2 },
      { device: '-K1', connection: '14', count: 2 },
    ]);
    expect(
      ms[0]?.targets.map((t) =>
        t.type === 'object' ? `${t.objectId}:${t.connectionId ?? ''}` : '',
      ),
    ).toEqual([`${a.id}:c1`, `${b.id}:c1`]);
  });

  it('negativ: zweiter Kontakt mit überschriebenen Bezeichnungen 23/24', () => {
    const s = new Scenario('dupconn-neg');
    const p = s.page(1);
    const k1 = s.device('K1');
    s.symbol(p, testSymbols.contactNO, k1, 4000, 4000);
    s.symbol(p, testSymbols.contactNO, k1, 8000, 4000, { c1: '23', c2: '24' });
    expect(messagesOf(s.state(), 'device.duplicateConnectionName')).toEqual([]);
  });
});

describe('wireNumber.inconsistent und wireNumber.duplicate', () => {
  function numbered(numbers: [string, string, string], mode: 'perNet' | 'perWire' = 'perNet') {
    const s = new Scenario(`numbers-${numbers.join('-')}-${mode}`);
    const p = s.page(1);
    const a = s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    const b = s.symbol(p, testSymbols.contactNO, s.device('K2'), 4000, 8000);
    const c = s.symbol(p, testSymbols.coil, s.device('K3'), 4000, 12000);
    const j = s.junction(p, 4000, 6800);
    // Netz 1: -K1:14 – Knoten – -K2:13 (zwei Leitungen), Netz 2: -K2:14 – -K3:A1
    const w1 = s.wire(p, pin(a, 'c2'), at(j), [], {
      number: numbers[0],
      numberSource: numbers[0] === '' ? 'none' : 'manual',
    });
    const w2 = s.wire(p, at(j), pin(b, 'c1'), [], {
      number: numbers[1],
      numberSource: numbers[1] === '' ? 'none' : 'manual',
    });
    const w3 = s.wire(p, pin(b, 'c2'), pin(c, 'c1'), [], {
      number: numbers[2],
      numberSource: numbers[2] === '' ? 'none' : 'manual',
    });
    const state = stateOf(s, {
      settings: (base) => ({
        ...base,
        wires: { ...base.wires, numbering: { ...base.wires.numbering, mode } },
      }),
    });
    return { state, w1, w2, w3 };
  }

  it('inconsistent positiv: zwei Nummern in einem Netz (perNet)', () => {
    const { state, w1, w2 } = numbered(['1', '2', '3']);
    const ms = messagesOf(state, 'wireNumber.inconsistent');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.params).toMatchObject({ numbers: '1, 2' });
    expect(ms[0]?.targets.map((t) => (t.type === 'object' ? t.objectId : ''))).toEqual([
      w1.id,
      w2.id,
    ]);
  });

  it('inconsistent negativ: gleiche Nummer, leere Nummer oder Modus perWire', () => {
    expect(messagesOf(numbered(['1', '1', '3']).state, 'wireNumber.inconsistent')).toEqual([]);
    expect(messagesOf(numbered(['1', '', '3']).state, 'wireNumber.inconsistent')).toEqual([]);
    expect(
      messagesOf(numbered(['1', '2', '3'], 'perWire').state, 'wireNumber.inconsistent'),
    ).toEqual([]);
  });

  it('duplicate positiv: gleiche Nummer in zwei Netzen', () => {
    const { state, w1, w3 } = numbered(['5', '5', '5']);
    const ms = messagesOf(state, 'wireNumber.duplicate');
    expect(ms).toHaveLength(1);
    expect(ms[0]?.params).toMatchObject({ number: '5', count: 2 });
    expect(ms[0]?.targets.map((t) => (t.type === 'object' ? t.objectId : '')).sort()).toEqual(
      [w1.id, w3.id].sort(),
    );
  });

  it('duplicate negativ: gleiche Nummer nur innerhalb eines Netzes', () => {
    expect(messagesOf(numbered(['5', '5', '6']).state, 'wireNumber.duplicate')).toEqual([]);
  });
});
