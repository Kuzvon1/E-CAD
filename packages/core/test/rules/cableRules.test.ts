import { describe, expect, it } from 'vitest';
import {
  CableTypePresets,
  formatCableCoreSummary,
  formatCrossSectionNumber,
  planCoreAssignment,
} from '../../src/index';
import { CableLimits } from '../../src/contracts/cables';
import type {
  CableCore,
  CableCoreRole,
  CoreAssignmentStrategy,
  CoreAssignmentWire,
} from '../../src/contracts/cables';
import { WireColorPattern } from '../../src/contracts/wiring';

type C = Pick<CableCore, 'crossSection' | 'role'>;
const c = (crossSection: number | null, role: CableCoreRole = 'conductor'): C => ({
  crossSection,
  role,
});

describe('formatCrossSectionNumber', () => {
  it.each<[number, ',' | '.', string]>([
    [1500, ',', '1,5'],
    [750, ',', '0,75'],
    [340, ',', '0,34'],
    [2500, '.', '2.5'],
    [10_000, ',', '10'],
    [1, ',', '0,001'],
    [120_000, ',', '120'],
    [1050, ',', '1,05'],
  ])('%d (%s) → %s', (value, sep, expected) => {
    expect(formatCrossSectionNumber(value, sep)).toBe(expected);
  });
});

describe('formatCableCoreSummary', () => {
  it.each<[string, C[], ',' | '.', string]>([
    [
      '4G1,5 (mit Schutzleiter)',
      [c(1500), c(1500), c(1500), c(1500, 'protectiveEarth')],
      ',',
      '4G1,5',
    ],
    ['4x0,75 ohne Schutzleiter', [c(750), c(750), c(750), c(750)], ',', '4x0,75'],
    [
      '4x0,75+SH (Schirm zählt nicht als Ader)',
      [c(750), c(750), c(750), c(750), c(null, 'shield')],
      ',',
      '4x0,75+SH',
    ],
    ['3x0,34', [c(340), c(340), c(340)], ',', '3x0,34'],
    ['Punkt als Dezimaltrennzeichen', [c(1500), c(1500), c(1500, 'protectiveEarth')], '.', '3G1.5'],
    [
      'gemischt: reduzierter Schutzleiter',
      [c(2500), c(2500), c(2500), c(1500, 'protectiveEarth')],
      ',',
      '3x2,5+1G1,5',
    ],
    [
      'gemischt ohne Schutzleiter, Gruppen nach erstem Auftreten',
      [c(1500), c(2500), c(1500)],
      ',',
      '2x1,5+1x2,5',
    ],
    ['zwei Schirme', [c(750), c(750), c(null, 'shield'), c(null, 'shield')], ',', '2x0,75+2SH'],
    ['Schirm mit Querschnitt bleibt Schirm', [c(750), c(750, 'shield')], ',', '1x0,75+SH'],
    ['Ader ohne Querschnitt → ?', [c(null), c(null)], ',', '2x?'],
    ['nur Schirm', [c(null, 'shield')], ',', 'SH'],
    ['leeres Kabel', [], ',', ''],
  ])('%s', (_label, cores, sep, expected) => {
    expect(formatCableCoreSummary(cores, sep)).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
// planCoreAssignment
// ---------------------------------------------------------------------------

const core = (
  id: string,
  sortIndex: number,
  designation: string,
  color: string | null,
  role: CableCoreRole = 'conductor',
): CableCore => ({ id, cableId: 'cab', sortIndex, designation, color, crossSection: 1500, role });

const w = (
  wireId: string,
  color: string | null = null,
  protectiveEarth = false,
): CoreAssignmentWire => ({
  wireId,
  color,
  protectiveEarth,
});

/** Kabel -W1 „Motorleitung 4G1,5“ des Beispielprojekts. */
const w1 = [
  core('k1', 10, '1', 'BK'),
  core('k2', 20, '2', 'BK'),
  core('k3', 30, '3', 'BK'),
  core('kpe', 40, 'GNYE', 'GNYE', 'protectiveEarth'),
];
/** Kabel -W2 „Steuerleitung 4x0,75 geschirmt“. */
const w2 = [
  core('s1', 10, '1', 'BK'),
  core('s2', 20, '2', 'BK'),
  core('sh', 50, 'SH', null, 'shield'),
];
/** Kabel -W3 „Sensorleitung 3x0,34“. */
const w3 = [core('bn', 10, 'BN', 'BN'), core('bu', 20, 'BU', 'BU'), core('bk', 30, 'BK', 'BK')];

describe('planCoreAssignment', () => {
  const run = (
    wires: CoreAssignmentWire[],
    cores: CableCore[],
    strategy: CoreAssignmentStrategy,
  ): [string, string | null][] =>
    planCoreAssignment(wires, cores, strategy).map((r) => [r.wireId, r.coreId]);

  it.each<
    [string, CoreAssignmentWire[], CableCore[], CoreAssignmentStrategy, [string, string | null][]]
  >([
    [
      'Beispielprojekt -W1: drei Leiter, PE-Leitung → GNYE (T5-3)',
      [w('u'), w('v'), w('w'), w('pe', null, true)],
      w1,
      'byOrder',
      [
        ['u', 'k1'],
        ['v', 'k2'],
        ['w', 'k3'],
        ['pe', 'kpe'],
      ],
    ],
    [
      'PE-Leitung zuerst gezogen bekommt trotzdem GNYE',
      [w('pe', null, true), w('u')],
      w1,
      'byOrder',
      [
        ['pe', 'kpe'],
        ['u', 'k1'],
      ],
    ],
    [
      'Kabelreihenfolge nach sortIndex, nicht Eingabereihenfolge',
      [w('a'), w('b')],
      [...w1].reverse(),
      'byOrder',
      [
        ['a', 'k1'],
        ['b', 'k2'],
      ],
    ],
    [
      'keine freie Ader mehr → null; GNYE nie für aktive Leiter',
      [w('a'), w('b'), w('c'), w('d')],
      w1,
      'byOrder',
      [
        ['a', 'k1'],
        ['b', 'k2'],
        ['c', 'k3'],
        ['d', null],
      ],
    ],
    [
      'PE-Leitung ohne Schutzleiterader → null (Hinweis: bewusst von Hand)',
      [w('pe', null, true)],
      w3,
      'byOrder',
      [['pe', null]],
    ],
    ['grün-gelbe Leitung gilt als Schutzleiter', [w('x', 'GNYE')], w1, 'byOrder', [['x', 'kpe']]],
    [
      'Schirm wird nie automatisch zugeordnet',
      [w('a'), w('b'), w('c')],
      w2,
      'byOrder',
      [
        ['a', 's1'],
        ['b', 's2'],
        ['c', null],
      ],
    ],
    ['keine freien Adern', [w('a')], [], 'byOrder', [['a', null]]],
    [
      'byColor: Farbe zuerst, auch wenn eine frühere Leitung ohne Farbe ist',
      [w('a'), w('b', 'BN'), w('c', 'BK')],
      w3,
      'byColor',
      [
        ['a', 'bu'],
        ['b', 'bn'],
        ['c', 'bk'],
      ],
    ],
    [
      'byColor: unbekannte Farbe fällt auf byOrder zurück',
      [w('a', 'RD'), w('b', 'BU')],
      w3,
      'byColor',
      [
        ['a', 'bn'],
        ['b', 'bu'],
      ],
    ],
    ['byOrder ignoriert die Farbe', [w('a', 'BK')], w3, 'byOrder', [['a', 'bn']]],
    [
      'gemischte Farben: zwei Leitungen gleicher Farbe, nur eine Ader dieser Farbe',
      [w('a', 'BN'), w('b', 'BN')],
      w3,
      'byColor',
      [
        ['a', 'bn'],
        ['b', 'bu'],
      ],
    ],
    [
      'doppelt genannte Leitung: Ergebnis des ersten Auftretens',
      [w('a'), w('a'), w('b')],
      w3,
      'byOrder',
      [
        ['a', 'bn'],
        ['a', 'bn'],
        ['b', 'bu'],
      ],
    ],
  ])('%s', (_label, wires, cores, strategy, expected) => {
    expect(run(wires, cores, strategy)).toEqual(expected);
  });

  it('deterministisch: gleiche Eingabe → gleiches Ergebnis', () => {
    const wires = [w('a', 'BU'), w('b'), w('c', null, true)];
    expect(planCoreAssignment(wires, w1, 'byColor')).toEqual(
      planCoreAssignment(wires, w1, 'byColor'),
    );
  });
});

// ---------------------------------------------------------------------------
// CableTypePresets
// ---------------------------------------------------------------------------

describe('CableTypePresets', () => {
  const byName = new Map(CableTypePresets.map((p) => [p.name, p]));

  it('enthält die Typen des Beispielprojekts mit dem beschriebenen Aufbau', () => {
    const m = byName.get('Motorleitung 4G1,5');
    expect(m?.cores.map((x) => [x.designation, x.color, x.crossSection, x.role])).toEqual([
      ['1', 'BK', 1500, 'conductor'],
      ['2', 'BK', 1500, 'conductor'],
      ['3', 'BK', 1500, 'conductor'],
      ['GNYE', 'GNYE', 1500, 'protectiveEarth'],
    ]);
    const s = byName.get('Steuerleitung 4x0,75 geschirmt');
    expect(s?.cores.map((x) => [x.designation, x.color, x.crossSection, x.role])).toEqual([
      ['1', 'BK', 750, 'conductor'],
      ['2', 'BK', 750, 'conductor'],
      ['3', 'BK', 750, 'conductor'],
      ['4', 'BK', 750, 'conductor'],
      ['SH', null, null, 'shield'],
    ]);
    const z = byName.get('Sensorleitung 3x0,34');
    expect(z?.cores.map((x) => [x.designation, x.color, x.crossSection, x.role])).toEqual([
      ['BN', 'BN', 340, 'conductor'],
      ['BU', 'BU', 340, 'conductor'],
      ['BK', 'BK', 340, 'conductor'],
    ]);
  });

  it('übliche Aufbauten 2x/3G/4G/5G/7G/12G in 0,75/1,5/2,5 und Sensorleitung 4x0,34', () => {
    for (const cs of ['0,75', '1,5', '2,5']) {
      for (const a of ['2x', '3G', '4G', '5G', '7G', '12G']) {
        const found = CableTypePresets.find((p) => p.name.endsWith(` ${a}${cs}`));
        expect(found, `${a}${cs}`).toBeDefined();
        expect(formatCableCoreSummary(found?.cores ?? [], ',')).toBe(`${a}${cs}`);
      }
    }
    expect(byName.get('Sensorleitung 4x0,34')?.cores.map((x) => x.designation)).toEqual([
      'BN',
      'WH',
      'BU',
      'BK',
    ]);
  });

  it('Name passt zum Kurzaufbau (bei geschirmten Typen ohne +SH)', () => {
    for (const p of CableTypePresets) {
      const summary = formatCableCoreSummary(p.cores, ',').replace(/\+SH$/, '');
      expect(p.name, p.name).toContain(summary);
    }
  });

  it('gültig nach CableLimits: Namen/Aderbezeichnungen eindeutig, Farben, Rollen', () => {
    const names = new Set<string>();
    for (const p of CableTypePresets) {
      expect(p.name).toMatch(new RegExp(CableLimits.typeNamePattern));
      expect(names.has(p.name)).toBe(false);
      names.add(p.name);
      expect(p.cores.length).toBeGreaterThan(0);
      expect(p.cores.length).toBeLessThanOrEqual(CableLimits.maxCores);
      const designations = new Set(p.cores.map((x) => x.designation));
      expect(designations.size).toBe(p.cores.length);
      for (const k of p.cores) {
        expect(k.designation).toMatch(new RegExp(CableLimits.coreDesignationPattern));
        if (k.color !== null) expect(k.color).toMatch(new RegExp(WireColorPattern));
        // Grün-Gelb genau dann, wenn Schutzleiter.
        expect(k.color === 'GNYE').toBe(k.role === 'protectiveEarth');
        if (k.role !== 'shield') expect(k.crossSection).not.toBeNull();
      }
      expect(p.cores.filter((k) => k.role === 'protectiveEarth').length).toBeLessThanOrEqual(1);
    }
  });
});
