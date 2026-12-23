import { describe, expect, it } from 'vitest';
import type {
  DocumentSnapshot,
  DocumentState,
  Page,
  PotentialDefinition,
  RuleCode,
  SymbolDefinition,
  SymbolInstanceObject,
} from '../../../src/index';
import { BuiltinIds, createDocumentState, voltageRange } from '../../../src/index';
import {
  buildGoldenTerminalCable,
  createSequentialIdGenerator,
} from '../../../src/test-support/index';
import { symbolByKey } from '../../connectivity/circuitHelpers';
import { at, check, free, messagesOf, pin, Scenario } from './helpers';

/** M10 (T2-1): je neuem Code ein positiver, ein negativer und ein Grenzfall. */

const symbol = (key: string): SymbolDefinition => {
  const found = symbolByKey(key);
  if (found === undefined) throw new Error(key);
  return found;
};

type Mutable = SymbolInstanceObject;

/** Ändert Felder eines platzierten Symbols (z. B. Rolle „Haupt“). */
function patch(s: Scenario, o: Mutable, change: Partial<SymbolInstanceObject>): Mutable {
  const next = { ...o, ...change };
  s.objects[s.objects.indexOf(o)] = next;
  return next;
}

const found = (state: DocumentState, code: RuleCode) => messagesOf(state, code);
const count = (state: DocumentState, code: RuleCode): number => found(state, code).length;

/** Potenzial mit Spannungsangabe (der Baukasten legt leere an). */
function potential(
  s: Scenario,
  name: string,
  type: PotentialDefinition['type'],
  voltage = '',
): PotentialDefinition {
  const p = { ...s.potential(name, type), voltage };
  s.potentials[s.potentials.length - 1] = p;
  return p;
}

const textId = createSequentialIdGenerator('quality-text');

function textObject(
  s: Scenario,
  page: Page,
  x: number,
  y: number,
  height = 350,
  content = 'Hinweis',
): void {
  s.objects.push({
    id: textId(),
    pageId: page.id,
    layerId: BuiltinIds.layers.symbols,
    z: 1000 + s.objects.length,
    kind: 'text',
    position: { x, y },
    content,
    height,
    rotation: 0,
    hAlign: 'left',
    vAlign: 'baseline',
    font: 'standard',
    color: null,
  });
}

/**
 * Das Modell lehnt eine zweite Hauptdarstellung heute ab (`duplicateMain`); die Regel wird darum auf einem
 * Zustand geprüft, dessen Rollen nachträglich umgesetzt sind.
 */
function withMainRoles(
  state: DocumentState,
  roles: readonly ('main' | 'secondary')[],
): DocumentState {
  const objects = new Map(state.pageObjects);
  let i = 0;
  for (const [id, o] of objects) {
    if (o.kind === 'symbol') objects.set(id, { ...o, role: roles[i++] ?? 'main' });
  }
  return Object.create(state, { pageObjects: { value: objects } }) as DocumentState;
}

describe('device.multipleMain', () => {
  const build = (keys: readonly string[], roles: readonly ('main' | 'secondary')[] = []) => {
    const s = new Scenario('multi');
    const page = s.page(1);
    const d = s.device('K1');
    keys.forEach((key, i) => s.symbol(page, symbol(key), d, 4000 + i * 4000, 4000));
    return withMainRoles(s.state(), roles);
  };

  it('positiv: zweite Spule mit Rolle Haupt', () => {
    const m = found(build(['coil.contactor', 'coil.contactor']), 'device.multipleMain');
    expect(m).toHaveLength(1);
    expect(m[0]?.severity).toBe('warning');
    expect(m[0]?.params).toEqual({ device: '-K1', count: 2 });
    expect(m[0]?.targets[0]?.type).toBe('device');
  });

  it('negativ: Spule und Nebendarstellung', () => {
    const state = build(['coil.contactor', 'contact.no'], ['main', 'secondary']);
    expect(count(state, 'device.multipleMain')).toBe(0);
  });

  it('Grenzfall: Überlastrelais mit getrennt gezeichnetem Auslöser, mehrere Klemmensymbole', () => {
    expect(count(build(['overload.3p', 'coil.thermal']), 'device.multipleMain')).toBe(0);
    expect(count(build(['terminal', 'terminal']), 'device.multipleMain')).toBe(0);
  });
});

describe('device.coilWithoutContacts', () => {
  const build = (keys: readonly string[]) => {
    const s = new Scenario('coil');
    const page = s.page(1);
    const d = s.device('K2');
    keys.forEach((key, i) => s.symbol(page, symbol(key), d, 4000 + i * 4000, 4000));
    return s.state();
  };

  it('positiv: Schützspule allein', () => {
    const m = found(build(['coil.contactor']), 'device.coilWithoutContacts');
    expect(m.map((x) => `${x.severity} ${String(x.params['device'])}`)).toEqual(['info -K2']);
  });

  it('negativ: mit Hilfskontakt oder Hauptbahnen', () => {
    expect(count(build(['coil.contactor', 'contact.nc']), 'device.coilWithoutContacts')).toBe(0);
    expect(
      count(build(['coil.contactor', 'contactor.main.3p']), 'device.coilWithoutContacts'),
    ).toBe(0);
  });

  it('Grenzfall: Magnetventil und Black Box am selben Betriebsmittel', () => {
    expect(count(build(['coil.solenoid']), 'device.coilWithoutContacts')).toBe(0);
    expect(count(build(['coil.relay', 'blackbox.4pin']), 'device.coilWithoutContacts')).toBe(0);
  });
});

describe('device.motorWithoutOverload', () => {
  /** L1 → [organ] → Motor U1. */
  const build = (organ: string | null, supply = true) => {
    const s = new Scenario('motor');
    const page = s.page(1);
    const l1 = potential(s, 'L1', 'L', '400 V AC');
    const motor = s.symbol(page, symbol('motor.3ph'), s.device('M1'), 4000, 12_000);
    const source = supply ? at(s.connector(page, l1, 4000, 2000)) : free(4000, 2000);
    if (organ === null) s.wire(page, source, pin(motor, 'c1'));
    else {
      const o = s.symbol(page, symbol(organ), s.device('Q1'), 4000, 6000);
      s.wire(page, source, pin(o, 'c1'));
      s.wire(page, pin(o, 'c2'), pin(motor, 'c1'));
    }
    return s.state();
  };

  it('positiv: direkt am Netz und hinter einer Sicherung', () => {
    for (const organ of [null, 'fuse.1p']) {
      const m = found(build(organ), 'device.motorWithoutOverload');
      expect(m.map((x) => `${x.severity} ${String(x.params['device'])}`)).toEqual(['info -M1']);
    }
  });

  it('negativ: Motorschutzschalter oder Überlastrelais in der Zuleitung', () => {
    expect(count(build('motor.protector.3p'), 'device.motorWithoutOverload')).toBe(0);
    expect(count(build('overload.3p'), 'device.motorWithoutOverload')).toBe(0);
  });

  it('Grenzfall: Frequenzumrichter, Black Box oder keine erreichbare Einspeisung', () => {
    expect(count(build(null, false), 'device.motorWithoutOverload')).toBe(0);
    for (const key of ['converter.freq.3ph', 'blackbox.2pin']) {
      const s = new Scenario('motor-fc');
      const page = s.page(1);
      const l1 = potential(s, 'L1', 'L', '400 V AC');
      const motor = s.symbol(page, symbol('motor.3ph'), s.device('M1'), 4000, 12_000);
      const box = s.symbol(page, symbol(key), s.device('T1'), 4000, 6000);
      s.wire(page, at(s.connector(page, l1, 4000, 2000)), pin(box, 'c1'));
      s.wire(page, pin(box, key === 'blackbox.2pin' ? 'c2' : 'c4'), pin(motor, 'c1'));
      expect(count(s.state(), 'device.motorWithoutOverload'), key).toBe(0);
    }
  });
});

describe('page.symbolOverlap', () => {
  const build = (second: string, x: number, y: number) => {
    const s = new Scenario('overlap');
    const page = s.page(1);
    const a = s.symbol(page, symbol('contact.no'), s.device('K1'), 4000, 4000);
    const b = s.symbol(page, symbol(second), s.device('K2'), x, y);
    return { state: s.state(), a, b };
  };

  it('positiv: gleicher Einfügepunkt, Ziel ist das zweite Symbol', () => {
    const { state, a, b } = build('contact.nc', 4000, 4000);
    const m = found(state, 'page.symbolOverlap');
    expect(m).toHaveLength(1);
    expect(m[0]?.severity).toBe('warning');
    expect(m[0]?.targets.map((t) => (t.type === 'object' ? t.objectId : ''))).toEqual([b.id, a.id]);
    expect(m[0]?.params).toEqual({ devices: '-K1, -K2' });
  });

  it('negativ: nebeneinander', () => {
    expect(count(build('contact.nc', 6000, 4000).state, 'page.symbolOverlap')).toBe(0);
  });

  it('Grenzfall: nur ein Anschluss deckungsgleich; Schirm darf überdecken', () => {
    const contact = symbol('contact.no');
    const [first, second] = contact.connections;
    if (first === undefined || second === undefined) throw new Error('Anschlüsse');
    const y = 4000 + second.position.y - first.position.y;
    expect(count(build('contact.no', 4000, y).state, 'page.symbolOverlap')).toBe(1);
    const s = new Scenario('overlap-shield');
    const page = s.page(1);
    s.symbol(page, contact, s.device('K1'), 4000, 4000);
    s.symbol(page, symbol('shield.cable'), null, 4000, 4000);
    expect(count(s.state(), 'page.symbolOverlap')).toBe(0);
  });
});

describe('page.objectOutsideSheet', () => {
  // A3 quer: 420 × 297 mm.
  const build = (x: number, y: number) => {
    const s = new Scenario('outside');
    const page = s.page(1);
    textObject(s, page, x, y);
    return s.state();
  };

  it('positiv: Text rechts neben dem Blatt, Symbol und Leitung über den Rand', () => {
    expect(count(build(43_000, 10_000), 'page.objectOutsideSheet')).toBe(1);
    const s = new Scenario('outside-symbol');
    const page = s.page(1);
    const k = s.symbol(page, symbol('contact.no'), s.device('K1'), -400, 4000);
    s.wire(page, pin(k, 'c2'), free(4000, 31_000));
    expect(count(s.state(), 'page.objectOutsideSheet')).toBe(2);
  });

  it('negativ: Text auf dem Blatt', () => {
    expect(count(build(10_000, 10_000), 'page.objectOutsideSheet')).toBe(0);
  });

  it('Grenzfall: Symbol nahe am Rand, aber innen', () => {
    const s = new Scenario('outside-edge');
    const page = s.page(1);
    s.symbol(page, symbol('contact.no'), s.device('K1'), 41_600, 4000);
    expect(count(s.state(), 'page.objectOutsideSheet')).toBe(0);
  });
});

describe('page.empty und page.titleMissing', () => {
  const build = (change: Partial<Page>, filled = false) => {
    const s = new Scenario('pages');
    const page = s.page(1);
    if (filled) textObject(s, page, 1000, 1000);
    s.pages[0] = { ...page, ...change };
    return s.state();
  };

  it('positiv', () => {
    const state = build({ title: '' });
    expect(found(state, 'page.empty')[0]?.targets[0]?.type).toBe('page');
    expect(found(state, 'page.titleMissing')[0]?.severity).toBe('info');
  });

  it('negativ', () => {
    const state = build({}, true);
    expect(count(state, 'page.empty')).toBe(0);
    expect(count(state, 'page.titleMissing')).toBe(0);
  });

  it('Grenzfall: leeres Deckblatt ist keine leere Schaltplanseite, Leerzeichen sind kein Titel', () => {
    expect(count(build({ kind: 'cover' }), 'page.empty')).toBe(0);
    expect(count(build({ title: '   ' }), 'page.titleMissing')).toBe(1);
  });
});

describe('wire.crossSectionMissing und wire.numberMissing', () => {
  const build = (attributes: Parameters<Scenario['wire']>[4]) => {
    const s = new Scenario('wires');
    const page = s.page(1);
    s.wire(page, free(1000, 1000), free(5000, 1000), [], attributes);
    return s.state();
  };

  it('positiv, ab Werk aus', () => {
    const state = build({});
    expect(count(state, 'wire.crossSectionMissing')).toBe(1);
    expect(count(state, 'wire.numberMissing')).toBe(1);
    expect(check(state).messages.filter((m) => m.code.endsWith('Missing'))).toEqual([]);
  });

  it('negativ', () => {
    const state = build({ crossSection: 1500, number: '1', numberSource: 'manual' });
    expect(count(state, 'wire.crossSectionMissing')).toBe(0);
    expect(count(state, 'wire.numberMissing')).toBe(0);
  });

  it('Grenzfall: Querschnitt der Kabelader genügt', () => {
    const { snapshot } = buildGoldenTerminalCable();
    const withCore = snapshot.pageObjects.filter((o) => o.kind === 'wire' && o.cableCoreId);
    const ids = new Set(
      found(stateFrom(snapshot), 'wire.crossSectionMissing').flatMap((m) =>
        m.targets.map((t) => (t.type === 'object' ? t.objectId : '')),
      ),
    );
    expect(withCore.length).toBeGreaterThan(0);
    // Nur die Schirmader hat keinen Querschnitt.
    expect(withCore.filter((o) => ids.has(o.id)).length).toBeLessThan(withCore.length);
  });
});

describe('potential.voltageMissing', () => {
  const build = (type: PotentialDefinition['type'], voltage: string, used = true) => {
    const s = new Scenario('voltage');
    const page = s.page(1);
    const p = potential(s, 'P', type, voltage);
    if (used) s.wire(page, at(s.connector(page, p, 1000, 1000)), free(1000, 5000));
    return s.state();
  };

  it('positiv', () => {
    const m = found(build('L', ''), 'potential.voltageMissing');
    expect(m.map((x) => `${x.severity} ${String(x.params['name'])}`)).toEqual(['info P']);
  });

  it('negativ', () => {
    expect(count(build('L', '230 V AC'), 'potential.voltageMissing')).toBe(0);
  });

  it('Grenzfall: PE, Signal und unbenutzte Potenziale', () => {
    expect(count(build('PE', ''), 'potential.voltageMissing')).toBe(0);
    expect(count(build('signal', ''), 'potential.voltageMissing')).toBe(0);
    expect(count(build('L', '', false), 'potential.voltageMissing')).toBe(0);
  });
});

/** Eine Leitung an einem oder mehreren Potenzialen mit Farbe. */
function coloured(types: readonly PotentialDefinition['type'][], color: string | null) {
  const s = new Scenario('color');
  const page = s.page(1);
  const connectors = types.map((type, i) =>
    s.connector(page, potential(s, `P${String(i)}`, type), 1000 + i * 2000, 1000),
  );
  const first = connectors[0];
  s.wire(page, first ? at(first) : free(1000, 1000), free(1000, 5000), [], { color });
  for (const other of connectors.slice(1)) {
    if (first) s.wire(page, at(first), at(other));
  }
  return s.state();
}

describe('Leiterfarben', () => {
  it('norm.protectiveConductorColor: positiv, negativ, Grenzfall', () => {
    const code = 'norm.protectiveConductorColor';
    const m = found(coloured(['PE'], 'BK'), code);
    expect(m.map((x) => `${x.severity} ${String(x.params['code'])}`)).toEqual(['warning BK']);
    expect(count(coloured(['PE'], 'GNYE'), code)).toBe(0);
    expect(count(coloured(['PE'], null), code)).toBe(0);
    for (const other of ['N', 'DCMinus', 'PEN'] as const) {
      expect(count(coloured(['PE', other], 'BK'), code), other).toBe(0);
    }
  });

  it('norm.greenYellowMisused: positiv, negativ, Grenzfall', () => {
    const code = 'norm.greenYellowMisused';
    expect(found(coloured(['L'], 'GNYE'), code)[0]?.severity).toBe('warning');
    expect(count(coloured(['L'], 'BK'), code)).toBe(0);
    expect(count(coloured(['PE'], 'GNYE'), code)).toBe(0);
    expect(count(coloured(['PEN'], 'GNYE'), code)).toBe(0);
    expect(count(coloured([], 'GNYE'), code)).toBe(0);
  });

  it('norm.neutralConductorColor: positiv, negativ, Grenzfall', () => {
    const code = 'norm.neutralConductorColor';
    expect(found(coloured(['N'], 'BN'), code)[0]?.severity).toBe('info');
    expect(count(coloured(['N'], 'BU'), code)).toBe(0);
    expect(count(coloured(['N'], null), code)).toBe(0);
    expect(count(coloured(['N', 'PE'], 'BN'), code)).toBe(0);
  });
});

describe('norm.protectiveConductorSwitched', () => {
  const build = (key: string, types: readonly PotentialDefinition['type'][], connection = 'c1') => {
    const s = new Scenario('switched');
    const page = s.page(1);
    const o = s.symbol(page, symbol(key), s.device('K1'), 4000, 6000);
    const connectors = types.map((t, i) =>
      s.connector(page, potential(s, `P${String(i)}`, t), 4000 + i * 2000, 2000),
    );
    for (const c of connectors) s.wire(page, at(c), pin(o, connection));
    return s.state();
  };
  const code = 'norm.protectiveConductorSwitched';

  it('positiv: PE und PEN am Schaltglied', () => {
    const m = found(build('contact.no', ['PE']), code);
    expect(m).toHaveLength(1);
    expect(m[0]?.severity).toBe('warning');
    expect(m[0]?.targets[0]).toMatchObject({ type: 'object', connectionId: 'c1' });
    expect(count(build('fuse.1p', ['PEN']), code)).toBe(1);
    expect(count(build('breaker.1p', ['PE'], 'c2'), code)).toBe(1);
  });

  it('negativ: Außenleiter am Schaltglied, PE an der Klemme', () => {
    expect(count(build('contact.no', ['L']), code)).toBe(0);
    expect(count(build('terminal.pe', ['PE']), code)).toBe(0);
  });

  it('Grenzfall: Überspannungsschutz und Funktionserdung', () => {
    expect(count(build('surge.1p', ['PE']), code)).toBe(0);
    expect(count(build('contact.no', ['PE', 'DCMinus']), code)).toBe(0);
  });
});

function stateFrom(snapshot: DocumentSnapshot): DocumentState {
  const r = createDocumentState(snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const golden = buildGoldenTerminalCable().snapshot;

const withPotential = (name: string, voltage: string): DocumentState =>
  stateFrom({
    ...golden,
    potentials: golden.potentials.map((p) => (p.name === name ? { ...p, voltage } : p)),
  });

describe('norm.protectiveTerminalMismatch', () => {
  const code = 'norm.protectiveTerminalMismatch';
  const peType = golden.terminalTypes.find(
    (t) => t.functionKind === 'terminalPE' && t.levelCount === 1,
  );
  const plain = golden.terminalTypes.find(
    (t) => t.functionKind === 'terminal' && t.levelCount === 1,
  );

  const retyped = (from: string | undefined, to: string | null): DocumentState =>
    stateFrom({
      ...golden,
      stripEntries: golden.stripEntries.map((e) =>
        e.kind === 'terminal' && e.terminalTypeId === from ? { ...e, terminalTypeId: to } : e,
      ),
    });

  it('positiv: PE auf normaler Klemme und Außenleiter auf PE-Klemme', () => {
    const onPlain = found(retyped(peType?.id, plain?.id ?? null), code);
    expect(onPlain.length).toBeGreaterThan(0);
    expect(onPlain[0]?.severity).toBe('warning');
    expect(onPlain[0]?.targets[0]?.type).toBe('object');
    expect(count(retyped(plain?.id, peType?.id ?? null), code)).toBeGreaterThan(0);
  });

  it('negativ: passende Klemmen', () => {
    expect(count(stateFrom(golden), code)).toBe(0);
  });

  it('Grenzfall: Klemme ohne Typ', () => {
    expect(count(retyped(peType?.id, null), code)).toBe(0);
  });
});

describe('norm.protectiveCoreMismatch', () => {
  const code = 'norm.protectiveCoreMismatch';
  const roles = (designation: string, role: 'conductor' | 'protectiveEarth' | 'shield') =>
    stateFrom({
      ...golden,
      cableCores: golden.cableCores.map((c) =>
        c.designation === designation ? { ...c, role } : c,
      ),
    });

  it('positiv: PE auf normaler Ader, Außenleiter auf Schutzleiterader', () => {
    expect(found(roles('GNYE', 'conductor'), code)[0]?.severity).toBe('warning');
    expect(count(roles('1', 'protectiveEarth'), code)).toBeGreaterThan(0);
  });

  it('negativ: Beispielprojekt', () => {
    expect(count(stateFrom(golden), code)).toBe(0);
  });

  it('Grenzfall: Schirm am PE', () => {
    expect(count(roles('GNYE', 'shield'), code)).toBe(0);
  });
});

describe('norm.mixedVoltageInCable', () => {
  const code = 'norm.mixedVoltageInCable';

  it('positiv: Kleinspannung neben 400 V', () => {
    const m = found(withPotential('L1', '24 V DC'), code);
    expect(m.length).toBeGreaterThan(0);
    expect(m[0]?.severity).toBe('info');
  });

  it('negativ: Beispielprojekt', () => {
    expect(count(stateFrom(golden), code)).toBe(0);
  });

  it('Grenzfall: 50 V AC und 120 V DC zählen noch als Kleinspannung', () => {
    expect(count(withPotential('L1', '50 V AC'), code)).toBeGreaterThan(0);
    expect(count(withPotential('L1', '51 V AC'), code)).toBe(0);
    expect(voltageRange('120 V DC')).toBe('low');
    expect(voltageRange('121 V DC')).toBe('high');
    expect(voltageRange('400/230 V AC 50 Hz')).toBe('high');
    expect(voltageRange('0 V')).toBeNull();
    expect(voltageRange('')).toBeNull();
  });
});

describe('norm.letterCode', () => {
  const build = (productCode: string, role: 'main' | 'secondary' = 'main') => {
    const s = new Scenario('letter');
    const page = s.page(1);
    const o = s.symbol(page, symbol('motor.3ph'), s.device(productCode), 4000, 4000);
    patch(s, o, { role });
    return s.state();
  };
  const code = 'norm.letterCode';

  it('positiv, ab Werk aus', () => {
    const state = build('X1');
    expect(found(state, code)[0]?.params).toEqual({ device: '-X1', code: 'M' });
    expect(check(state).messages.some((m) => m.code === code)).toBe(false);
  });

  it('negativ', () => {
    expect(count(build('M1'), code)).toBe(0);
  });

  it('Grenzfall: Zweibuchstabencode gilt ebenfalls, ohne Hauptdarstellung kein Urteil', () => {
    expect(count(build('MA1'), code)).toBe(0);
    expect(count(build('X1', 'secondary'), code)).toBe(0);
  });
});

describe('norm.textHeight', () => {
  const build = (height: number) => {
    const s = new Scenario('height');
    textObject(s, s.page(1), 1000, 1000, height);
    return s.state();
  };
  const code = 'norm.textHeight';

  it('positiv, negativ, Grenzfall 2,5 mm', () => {
    expect(found(build(180), code)[0]?.params).toEqual({ number: 1.8, numbers: 2.5 });
    expect(count(build(350), code)).toBe(0);
    expect(count(build(250), code)).toBe(0);
    expect(count(build(249), code)).toBe(1);
  });
});
