import { describe, expect, it } from 'vitest';
import type {
  DocumentState,
  EntityChange,
  EntityId,
  JunctionObject,
  RuleCode,
  SymbolInstanceObject,
  TerminalBridge,
  WireAttributes,
  WireObject,
} from '../../../src/index';
import {
  applyChangeSet,
  computeConnections,
  computeConnectivity,
  createDocumentState,
  RuleDefinitions,
  TerminalCableRuleCodes,
} from '../../../src/index';
import {
  buildGoldenTerminalCable,
  terminalCableTestSymbols,
  testSymbols,
} from '../../../src/test-support/index';
import { CIRCUITS, circuitState } from '../../connectivity/circuitHelpers';
import { check, messagesOf, Scenario } from './helpers';

/** Regelprüfung Klemmen/Kabel (M5 T6): je Regel positiv/negativ, Beispielprojekt „Förderband“, M3-Schaltungen. */

const golden = buildGoldenTerminalCable();
const base = ((): DocumentState => {
  const r = createDocumentState(golden.snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
})();

/** Alle sechs Regeln aktiv (sind es standardmäßig ohnehin). */
const allOn = Object.fromEntries(TerminalCableRuleCodes.map((c) => [c, true])) as Partial<
  Record<RuleCode, boolean>
>;

const sixOf = (state: DocumentState) =>
  check(state, { enabled: allOn }).messages.filter((m) =>
    (TerminalCableRuleCodes as readonly string[]).includes(m.code),
  );

function apply(state: DocumentState, changes: readonly EntityChange[]): DocumentState {
  const next = applyChangeSet(state, { changes });
  if (!next.ok) throw new Error(JSON.stringify(next.error));
  return next.value;
}

/** Leitung `n` nach der Tabelle im Plan (1-basiert). */
function wire(state: DocumentState, n: number): WireObject {
  const w = state.pageObjects.get(golden.ids.wires[n - 1] ?? '');
  if (w?.kind !== 'wire') throw new Error(`Leitung ${String(n)} fehlt`);
  return w;
}

function setWire(state: DocumentState, n: number, patch: Partial<WireObject>): DocumentState {
  const w = wire(state, n);
  return apply(state, [{ kind: 'pageObject', id: w.id, before: w, after: { ...w, ...patch } }]);
}

function setAttributes(
  state: DocumentState,
  n: number,
  attributes: Partial<WireAttributes>,
): DocumentState {
  const w = wire(state, n);
  return setWire(state, n, { attributes: { ...w.attributes, ...attributes } });
}

function coreId(state: DocumentState, cable: string, designation: string): EntityId {
  const id = state
    .getCableCoreIds(golden.ids.cables[cable] ?? '')
    .find((c) => state.cableCores.get(c)?.designation === designation);
  if (id === undefined) throw new Error(`Ader ${cable} ${designation} fehlt`);
  return id;
}

function entryId(state: DocumentState, strip: string, name: string): EntityId {
  const id = state.getStripEntryIds(golden.ids.strips[strip] ?? '').find((e) => {
    const x = state.stripEntries.get(e);
    return x !== undefined && x.kind !== 'accessory' && x.name === name;
  });
  if (id === undefined) throw new Error(`Klemme ${strip}:${name} fehlt`);
  return id;
}

/** Erste Darstellung (Symbolinstanz) einer Klemme. */
function representation(state: DocumentState, strip: string, name: string): SymbolInstanceObject {
  const usage = state.getStripEntryUsage(entryId(state, strip, name))[0];
  const o = usage === undefined ? undefined : state.pageObjects.get(usage.objectId);
  if (o?.kind !== 'symbol') throw new Error(`Darstellung ${strip}:${name} fehlt`);
  return o;
}

/**
 * Leitung `n` über einen neuen Knoten teilen: erster Teil behält Anfang (und Ader), zweiter Teil vom Knoten
 * zum alten Ende mit Ader `secondCore` (`undefined` = ohne). Optional dritte Leitung vom Knoten zu einem
 * freien Ende (Komponente mit drei Endpunkten → Kettenregel).
 */
function split(
  state: DocumentState,
  n: number,
  secondCore: EntityId | undefined,
  stub = false,
): DocumentState {
  const w = wire(state, n);
  const junction: JunctionObject = {
    id: '00000000-0000-4000-8000-0000000b0001',
    pageId: w.pageId,
    layerId: w.layerId,
    z: 100_000,
    kind: 'junction',
    position: { x: 100, y: 100 },
    style: 'auto',
  };
  const { cableCoreId: _ignored, ...plain } = w;
  const second: WireObject = {
    ...plain,
    id: '00000000-0000-4000-8000-0000000b0002',
    z: 100_001,
    from: { type: 'junction', objectId: junction.id },
    ...(secondCore === undefined ? {} : { cableCoreId: secondCore }),
  };
  const first: WireObject = { ...w, to: { type: 'junction', objectId: junction.id } };
  const changes: EntityChange[] = [
    { kind: 'pageObject', id: junction.id, before: null, after: junction },
    { kind: 'pageObject', id: w.id, before: w, after: first },
    { kind: 'pageObject', id: second.id, before: null, after: second },
  ];
  if (stub) {
    const third: WireObject = {
      ...plain,
      id: '00000000-0000-4000-8000-0000000b0003',
      z: 100_002,
      from: { type: 'junction', objectId: junction.id },
      to: { type: 'free', point: { x: 100, y: 900 } },
    };
    changes.push({ kind: 'pageObject', id: third.id, before: null, after: third });
  }
  return apply(state, changes);
}

describe('Regeldefinitionen M5', () => {
  it('Kategorie und Standard-Schwere wie im Contract, alle standardmäßig an', () => {
    expect(
      TerminalCableRuleCodes.map((c) => {
        const d = RuleDefinitions[c];
        return `${c} ${d.category} ${d.defaultSeverity} ${String(d.enabledByDefault)}`;
      }),
    ).toEqual([
      'terminal.notInStrip terminal info true',
      'terminal.withoutRepresentation terminal info true',
      'cable.coreUsedTwice cable warning true',
      'cable.coreConflict cable warning true',
      'cable.crossSectionMismatch cable warning true',
      'cable.colorMismatch cable info true',
    ]);
  });
});

describe('Beispielprojekt „Förderband“', () => {
  it('keine Meldung der sechs Klemmen-/Kabelregeln (Schirm -W2 SH ist nur eine Warnzeile im Bericht)', () => {
    expect(sixOf(base)).toEqual([]);
  });

  it('überhaupt keine Meldung (alle Regeln mit Standardeinstellung)', () => {
    // Regression M5 T6: device.duplicateConnectionName meldete die Symbolbezeichnungen 1/2 aller
    // Klemmensymbole einer Leiste als doppelt.
    // M10: Die schwarz gezeichnete N-Leitung ist ein berechtigter Hinweis.
    expect(check(base).messages.map((m) => `${m.severity} ${m.code}`)).toEqual([
      'info norm.neutralConductorColor',
    ]);
  });

  it('device.duplicateConnectionName: lose Klemmensymbole eines Betriebsmittels melden weiter', () => {
    const s = new Scenario('dup-loose');
    const p = s.page(1);
    const x1 = s.device('X1');
    s.symbol(p, testSymbols.terminal, x1, 4000, 4000);
    s.symbol(p, testSymbols.terminal, x1, 8000, 4000);
    expect(messagesOf(s.state(), 'device.duplicateConnectionName').length).toBeGreaterThan(0);
  });

  it('auch nicht bei Prüfung einzelner Seiten', () => {
    for (const pageId of golden.ids.pages) {
      expect(
        check(base, { enabled: allOn, pageIds: [pageId] }).messages.filter((m) =>
          (TerminalCableRuleCodes as readonly string[]).includes(m.code),
        ),
      ).toEqual([]);
    }
  });
});

describe('M3-Schaltungen', () => {
  it.each(CIRCUITS.map((c) => [c.name, c] as const))('%s: keine neue Meldung', (_name, c) => {
    expect(sixOf(circuitState(c))).toEqual([]);
  });
});

describe('terminal.notInStrip', () => {
  const CODE = 'terminal.notInStrip';

  it('positiv: Darstellung -X3:6 ohne Zuordnung → Hinweis an der Instanz', () => {
    const o = representation(base, 'X3', '6');
    const { stripAssignments: _removed, ...loose } = o;
    const state = apply(base, [{ kind: 'pageObject', id: o.id, before: o, after: loose }]);
    const ms = messagesOf(state, CODE);
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({
      severity: 'info',
      messageKey: 'ruleCheck.terminal.notInStrip',
      params: { device: '=A1+S1-X3' },
      targets: [{ type: 'object', pageId: o.pageId, objectId: o.id }],
      key: `${CODE}|${o.id}`,
    });
    // Nur diese Regel kommt hinzu (Klemme 6 ist danach Reserve, das ist kein Befund).
    expect(sixOf(state).map((m) => m.code)).toEqual([CODE]);
  });

  it('positiv: lose Klemme, loser Stift und lose Buchse wie in Projekten vor M5', () => {
    const s = new Scenario('loose');
    const p = s.page(1);
    const x = s.symbol(p, testSymbols.terminal, s.device('X1'), 4000, 4000);
    const plug = s.symbol(p, terminalCableTestSymbols.plugPin, s.device('X10'), 8000, 4000);
    const socket = s.symbol(p, terminalCableTestSymbols.socketPin, s.device('X11'), 12000, 4000);
    const ms = messagesOf(s.state(), CODE);
    expect(
      ms.map((m) => [m.targets[0]?.type === 'object' && m.targets[0].objectId, m.params]),
    ).toEqual(
      expect.arrayContaining([
        [x.id, { device: '-X1' }],
        [plug.id, { device: '-X10' }],
        [socket.id, { device: '-X11' }],
      ]),
    );
    expect(ms).toHaveLength(3);
  });

  it('negativ: Symbole ohne Klemmen-/Pinfunktion melden nichts', () => {
    const s = new Scenario('no-terminal');
    const p = s.page(1);
    s.symbol(p, testSymbols.contactNO, s.device('K1'), 4000, 4000);
    s.symbol(p, testSymbols.motor, s.device('M1'), 8000, 4000);
    expect(messagesOf(s.state(), CODE)).toEqual([]);
  });
});

describe('terminal.withoutRepresentation', () => {
  const CODE = 'terminal.withoutRepresentation';
  const bridge = (): TerminalBridge => {
    const id = base.getStripBridgeIds(golden.ids.strips['X3'] ?? '')[0];
    const b = id === undefined ? undefined : base.terminalBridges.get(id);
    if (b === undefined) throw new Error('Brücke B1 fehlt');
    return b;
  };
  const withEntries = (names: readonly string[]): DocumentState => {
    const b = bridge();
    const entryIds = names.map((n) => entryId(base, 'X3', n)).sort();
    return apply(base, [
      { kind: 'terminalBridge', id: b.id, before: b, after: { ...b, entryIds } },
    ]);
  };

  it('negativ: Brücke B1 (-X3:1 und :5, beide gezeichnet); Reserveklemme -X3:4 ohne Brücke', () => {
    expect(messagesOf(base, CODE)).toEqual([]);
  });

  it('positiv: Reserveklemme -X3:4 in die Brücke aufgenommen → ein Hinweis an der Leiste', () => {
    const state = withEntries(['1', '4', '5']);
    const ms = messagesOf(state, CODE);
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({
      severity: 'info',
      params: { device: '=A1+S1-X3', name: '4', count: 1 },
      targets: [
        {
          type: 'device',
          deviceId: base.terminalStrips.get(golden.ids.strips['X3'] ?? '')?.deviceId,
        },
      ],
    });
    expect(sixOf(state).map((m) => m.code)).toEqual([CODE]);
  });

  it('positiv: mehrere nicht gezeichnete Klemmen → ein Befund je Leiste in Leistenreihenfolge', () => {
    // Zuordnung der Darstellung von -X3:6 lösen (Klemme 6 ohne Darstellung) und :4, :6 verbrücken.
    const o = representation(base, 'X3', '6');
    const { stripAssignments: _removed, ...loose } = o;
    const withoutSymbol = apply(base, [{ kind: 'pageObject', id: o.id, before: o, after: loose }]);
    const b = bridge();
    const entryIds = ['1', '4', '5', '6'].map((n) => entryId(base, 'X3', n)).sort();
    const state = apply(withoutSymbol, [
      { kind: 'terminalBridge', id: b.id, before: b, after: { ...b, entryIds } },
    ]);
    const ms = messagesOf(state, CODE);
    expect(ms.map((m) => m.params)).toEqual([{ device: '=A1+S1-X3', name: '4, 6', count: 2 }]);
  });

  it('positiv: Brücke auf Ebene 2 → Klemme mit Ebene im Namen (`4.2`), gezeichnete `5.2` nicht (M5 T12)', () => {
    // Reserveklemme -X3:4 wird Doppelstockklemme (Typ von -X3:5); neue Brücke Ebene 2 über :4 und :5.
    const e4 = base.stripEntries.get(entryId(base, 'X3', '4'));
    const e5 = base.stripEntries.get(entryId(base, 'X3', '5'));
    if (e4?.kind !== 'terminal' || e5?.kind !== 'terminal') throw new Error('Klemmen fehlen');
    expect(e5.levelCount).toBe(2);
    const b = bridge();
    const level2: TerminalBridge = {
      id: '7e120000-0000-4000-8000-000000000001',
      stripId: b.stripId,
      level: 2,
      kind: b.kind,
      entryIds: [e4.id, e5.id].sort(),
    };
    const state = apply(base, [
      {
        kind: 'stripEntry',
        id: e4.id,
        before: e4,
        after: { ...e4, terminalTypeId: e5.terminalTypeId, levelCount: 2 },
      },
      { kind: 'terminalBridge', id: level2.id, before: null, after: level2 },
    ]);
    const ms = messagesOf(state, CODE);
    expect(ms.map((m) => m.params)).toEqual([{ device: '=A1+S1-X3', name: '4.2', count: 1 }]);
    expect(sixOf(state).map((m) => m.code)).toEqual([CODE]);

    // Zusätzlich -X3:4 in B1 (Ebene 1) → beide Ebenen, Reihenfolge Leiste vor Ebene: `4.1, 4.2`.
    const both = apply(state, [
      {
        kind: 'terminalBridge',
        id: b.id,
        before: b,
        after: { ...b, entryIds: [...b.entryIds, e4.id].sort() },
      },
    ]);
    expect(messagesOf(both, CODE).map((m) => m.params)).toEqual([
      { device: '=A1+S1-X3', name: '4.1, 4.2', count: 2 },
    ]);
  });
});

describe('cable.coreUsedTwice', () => {
  const CODE = 'cable.coreUsedTwice';

  it('negativ: Förderband (jede Ader eine Leitung)', () => {
    expect(messagesOf(base, CODE)).toEqual([]);
  });

  it('positiv: Leitung 30 bekommt die Ader -W2 2 von Leitung 29 → Warnung mit beiden Leitungen', () => {
    const state = setWire(base, 30, { cableCoreId: coreId(base, 'W2', '2') });
    const ms = messagesOf(state, CODE);
    expect(ms).toHaveLength(1);
    const w29 = wire(state, 29);
    const w30 = wire(state, 30);
    expect(ms[0]).toMatchObject({
      severity: 'warning',
      params: { device: '=A1+S1-W2', name: '2', count: 2 },
    });
    expect(ms[0]?.targets.map((t) => (t.type === 'object' ? t.objectId : ''))).toEqual(
      [w29.id, w30.id].sort(),
    );
    expect(sixOf(state).map((m) => m.code)).toEqual([CODE]);
  });

  it('negativ: dieselbe Ader an zwei Leitungen derselben Verbindung (über Knoten)', () => {
    const state = split(base, 27, coreId(base, 'W2', '1'));
    expect(messagesOf(state, CODE)).toEqual([]);
    expect(sixOf(state)).toEqual([]);
  });

  it('negativ: Komponente mit drei Endpunkten, Ader auf gemeinsamer Leitung zweier Kettenverbindungen', () => {
    const state = split(base, 27, undefined, true);
    const model = computeConnections(state, computeConnectivity(state));
    // Die Kettenregel teilt die Komponente in zwei Verbindungen, die sich die Leitung mit Ader teilen.
    expect(model.connectionsOfCore(coreId(base, 'W2', '1'))).toHaveLength(2);
    expect(messagesOf(state, CODE)).toEqual([]);
  });
});

describe('cable.coreConflict', () => {
  const CODE = 'cable.coreConflict';

  it('negativ: Förderband; Ader nur an einem Teil des Pfads', () => {
    expect(messagesOf(base, CODE)).toEqual([]);
    expect(messagesOf(split(base, 27, undefined), CODE)).toEqual([]);
  });

  it('positiv: Leitung 27 geteilt, zweiter Teil mit Ader -W2 4 → Warnung, Ziele in Pfadreihenfolge', () => {
    const state = split(base, 27, coreId(base, 'W2', '4'));
    const ms = messagesOf(state, CODE);
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({
      severity: 'warning',
      params: {
        connection: '=A1+B1-S1:21 – =A1+S1-X3:1',
        name: '=A1+S1-W2 4, =A1+S1-W2 1',
        count: 2,
      },
    });
    expect(ms[0]?.targets.map((t) => (t.type === 'object' ? t.objectId : ''))).toEqual([
      '00000000-0000-4000-8000-0000000b0002',
      wire(base, 27).id,
    ]);
    expect(sixOf(state).map((m) => m.code)).toEqual([CODE]);
  });
});

describe('cable.crossSectionMismatch', () => {
  const CODE = 'cable.crossSectionMismatch';

  it('negativ: Förderband (Leitungen mit Ader ohne eigene Werte); gleicher Wert; Schirm ohne Querschnitt', () => {
    expect(messagesOf(base, CODE)).toEqual([]);
    expect(messagesOf(setAttributes(base, 22, { crossSection: 1_500 }), CODE)).toEqual([]);
    // Leitung 28 (Steuerstrom 0,75 mm²) auf den Schirm -W2 SH: Schirm hat keinen Querschnitt.
    const shield = setWire(base, 28, { cableCoreId: coreId(base, 'W2', 'SH') });
    expect(messagesOf(shield, CODE)).toEqual([]);
  });

  it('positiv: Leitung 22 (Ader -W1 1, 1,5 mm²) mit 2,5 mm² → Warnung an der Leitung', () => {
    const state = setAttributes(base, 22, { crossSection: 2_500 });
    const ms = messagesOf(state, CODE);
    const w = wire(state, 22);
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({
      severity: 'warning',
      params: { device: '=A1+S1-W1', name: '1', number: 2.5, numbers: 1.5 },
      targets: [{ type: 'object', pageId: w.pageId, objectId: w.id }],
    });
    expect(sixOf(state).map((m) => m.code)).toEqual([CODE]);
  });
});

describe('cable.colorMismatch', () => {
  const CODE = 'cable.colorMismatch';

  it('negativ: Förderband; gleiche Farbe gesetzt; Ader ohne Farbe (Schirm)', () => {
    expect(messagesOf(base, CODE)).toEqual([]);
    expect(messagesOf(setAttributes(base, 37, { color: 'BN' }), CODE)).toEqual([]);
    expect(messagesOf(setAttributes(base, 25, { color: 'GNYE' }), CODE)).toEqual([]);
    expect(messagesOf(setWire(base, 28, { cableCoreId: coreId(base, 'W2', 'SH') }), CODE)).toEqual(
      [],
    );
  });

  it('positiv: Leitung 37 (Ader -W3 BN) blau → Hinweis an der Leitung', () => {
    const state = setAttributes(base, 37, { color: 'BU' });
    const ms = messagesOf(state, CODE);
    const w = wire(state, 37);
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({
      severity: 'info',
      params: { device: '=A1+S1-W3', name: 'BN', number: 'BU', numbers: 'BN' },
      targets: [{ type: 'object', pageId: w.pageId, objectId: w.id }],
    });
    expect(sixOf(state).map((m) => m.code)).toEqual([CODE]);
  });
});
