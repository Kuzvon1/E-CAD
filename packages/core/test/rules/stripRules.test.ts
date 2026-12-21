import { describe, expect, it } from 'vitest';
import {
  CableLetterCodes,
  StripLetterCodes,
  TerminalTypePresets,
  classifyTerminalSide,
  formatStripEntryLevelName,
  proposeStripEntryName,
  resolveStripAccessories,
  resolveStripSlots,
} from '../../src/index';
import { TerminalLimits } from '../../src/contracts/terminals';
import { WireColorPattern, WireLimits } from '../../src/contracts/wiring';
import type { FunctionKind } from '../../src/contracts/device';
import type {
  ConnectionDirection,
  SymbolConnectionPoint,
  SymbolDefinition,
} from '../../src/contracts/symbol';
import type {
  StripAccessoryKind,
  StripEntry,
  StripSlot,
  TerminalSideInput,
  TerminalType,
} from '../../src/contracts/terminals';

type Pin = readonly [id: string, dir: ConnectionDirection, x: number, y: number];

function sym(
  functionKind: FunctionKind,
  pins: readonly Pin[],
  extra: Partial<SymbolDefinition> = {},
): SymbolDefinition {
  const connections: SymbolConnectionPoint[] = pins.map(([id, direction, x, y]) => ({
    id,
    defaultName: id,
    position: { x, y },
    direction,
    nameLabel: null,
  }));
  return {
    key: `test.${functionKind}`,
    revision: 1,
    name: { de: 'T', en: 'T' },
    description: { de: '', en: '' },
    categoryId: 'test',
    functionKind,
    representation: 'multiLine',
    graphics: [],
    connections,
    textSlots: [],
    keywords: [],
    ...extra,
  };
}

const lvl = (level: number, ...ids: string[]): StripSlot => ({
  kind: 'terminalLevel',
  level,
  connectionIds: ids,
});
const pin = (...ids: string[]): StripSlot => ({ kind: 'pin', level: 1, connectionIds: ids });

// ---------------------------------------------------------------------------
// resolveStripSlots
// ---------------------------------------------------------------------------

describe('resolveStripSlots', () => {
  it.each<[string, SymbolDefinition, StripSlot[]]>([
    [
      'Durchgangsklemme: ein Slot mit beiden Anschlüssen',
      sym('terminal', [
        ['c2', 'down', 0, 800],
        ['c1', 'up', 0, 0],
      ]),
      [lvl(1, 'c1', 'c2')],
    ],
    [
      'Doppelstockklemme: zwei Ebenen, nach x geordnet',
      sym('terminal', [
        ['c3', 'up', 800, 0],
        ['c4', 'down', 800, 800],
        ['c1', 'up', 0, 0],
        ['c2', 'down', 0, 800],
      ]),
      [lvl(1, 'c1', 'c2'), lvl(2, 'c3', 'c4')],
    ],
    [
      '3-Stock-Klemme: drei Ebenen',
      sym('terminal', [
        ['a', 'up', 0, 0],
        ['b', 'down', 0, 800],
        ['c', 'up', 400, 0],
        ['d', 'down', 400, 800],
        ['e', 'up', 800, 0],
        ['f', 'down', 800, 800],
      ]),
      [lvl(1, 'a', 'b'), lvl(2, 'c', 'd'), lvl(3, 'e', 'f')],
    ],
    [
      'Klemme mit einem Anschluss: ein Slot',
      sym('terminalPE', [['c1', 'up', 0, 0]]),
      [lvl(1, 'c1')],
    ],
    [
      'Sicherungsklemme (Durchgang statt Brücke): oben/unten ist EINE Klemmstelle',
      sym('terminalFuse', [
        ['c1', 'up', 0, 0],
        ['c2', 'down', 0, 2000],
      ]),
      [lvl(1, 'c1', 'c2')],
    ],
    [
      'ausdrücklich leeres bridgedConnections, zwei Spalten: je Spalte eine Ebene',
      sym(
        'terminalDisconnect',
        [
          ['c1', 'up', 0, 0],
          ['c2', 'down', 0, 800],
          ['c3', 'up', 800, 0],
          ['c4', 'down', 800, 800],
        ],
        { bridgedConnections: [] },
      ),
      [lvl(1, 'c1', 'c2'), lvl(2, 'c3', 'c4')],
    ],
    [
      'Feld bridgedConnections bestimmt die Gruppen, Rest je Slot',
      sym(
        'terminal',
        [
          ['x', 'left', 0, 0],
          ['y', 'right', 800, 0],
          ['z', 'left', 1600, 0],
        ],
        { bridgedConnections: [['y', 'x']] },
      ),
      [lvl(1, 'x', 'y'), lvl(2, 'z')],
    ],
    [
      'Stecker 3-polig: drei Pin-Slots nach x',
      sym('plugPin', [
        ['c3', 'up', 1600, 0],
        ['c1', 'up', 0, 0],
        ['c2', 'up', 800, 0],
      ]),
      [pin('c1'), pin('c2'), pin('c3')],
    ],
    [
      'Pins gleicher x-Position: nach y, dann ID',
      sym('socketPin', [
        ['b', 'left', 0, 400],
        ['a2', 'left', 0, 0],
        ['a1', 'left', 0, 0],
      ]),
      [pin('a1'), pin('a2'), pin('b')],
    ],
    ['Buchse 1-polig', sym('socketPin', [['c1', 'down', 0, 1200]]), [pin('c1')]],
    [
      'Nicht-Klemme (Schließer) → keine Slots',
      sym('contactNO', [
        ['13', 'up', 0, 0],
        ['14', 'down', 0, 800],
      ]),
      [],
    ],
    ['Klemme ohne Anschlüsse → keine Slots', sym('terminal', []), []],
  ])('%s', (_label, def, expected) => {
    expect(resolveStripSlots(def)).toEqual(expected);
  });

  it('deterministisch und zwischengespeichert je Definition', () => {
    const def = sym('terminal', [
      ['c1', 'up', 0, 0],
      ['c2', 'down', 0, 800],
    ]);
    expect(resolveStripSlots(def)).toBe(resolveStripSlots(def));
    expect(resolveStripSlots({ ...def })).toEqual(resolveStripSlots(def));
  });

  it('jeder Anschluss einer Klemme liegt in genau einem Slot', () => {
    const def = sym('terminal', [
      ['a', 'up', 0, 0],
      ['b', 'down', 0, 800],
      ['c', 'up', 800, 0],
    ]);
    const ids = resolveStripSlots(def).flatMap((s) => s.connectionIds);
    expect([...ids].sort()).toEqual(['a', 'b', 'c']);
  });
});

// ---------------------------------------------------------------------------
// proposeStripEntryName
// ---------------------------------------------------------------------------

let seq = 0;
const term = (name: string, sortIndex = (seq += 10)): StripEntry => ({
  id: `t-${name}-${String(sortIndex)}`,
  stripId: 's',
  sortIndex,
  kind: 'terminal',
  name,
  terminalTypeId: null,
  levelCount: 1,
  description: '',
});
const pinEntry = (name: string): StripEntry => ({
  id: `p-${name}`,
  stripId: 's',
  sortIndex: (seq += 10),
  kind: 'pin',
  name,
  description: '',
});

describe('proposeStripEntryName', () => {
  it.each<[string, StripEntry[], 'terminal' | 'pin', 'fillGaps' | 'increment', string[], string]>([
    ['leere Leiste → 1', [], 'terminal', 'fillGaps', [], '1'],
    ['leere Leiste, increment → 1', [], 'terminal', 'increment', [], '1'],
    ['Lücke füllen', [term('1'), term('2'), term('4')], 'terminal', 'fillGaps', [], '3'],
    ['höchste + 1', [term('1'), term('2'), term('4')], 'terminal', 'increment', [], '5'],
    [
      'nicht numerische Namen zählen nicht',
      [term('PE'), term('N'), term('1')],
      'terminal',
      'fillGaps',
      [],
      '2',
    ],
    ['nur nicht numerische → 1', [term('PE'), term('N')], 'terminal', 'increment', [], '1'],
    ['führende Null belegt die Zahl', [term('01')], 'terminal', 'fillGaps', [], '2'],
    [
      'gemischte Namen wie 1a zählen nicht',
      [term('1a'), term('2')],
      'terminal',
      'fillGaps',
      [],
      '1',
    ],
    ['reservierte Namen derselben Operation', [term('1')], 'terminal', 'fillGaps', ['2', '3'], '4'],
    ['reserviert mit increment', [term('1')], 'terminal', 'increment', ['7'], '8'],
    [
      'Pins und Klemmen getrennt gezählt',
      [term('1'), term('2'), pinEntry('1')],
      'pin',
      'fillGaps',
      [],
      '2',
    ],
    [
      'Zubehör zählt nicht',
      [
        {
          id: 'a',
          stripId: 's',
          sortIndex: 0,
          kind: 'accessory',
          accessory: 'endBracket',
          label: '',
        },
      ],
      'terminal',
      'fillGaps',
      [],
      '1',
    ],
  ])('%s', (_label, entries, kind, numbering, reserved, expected) => {
    expect(proposeStripEntryName(entries, kind, numbering, new Set(reserved))).toBe(expected);
  });

  it('akzeptiert beliebige Iterables und fehlendes reserved', () => {
    const it = new Set([term('1'), term('2')]).values();
    expect(proposeStripEntryName(it, 'terminal', 'fillGaps')).toBe('3');
  });
});

// ---------------------------------------------------------------------------
// resolveStripAccessories
// ---------------------------------------------------------------------------

const types = new Map<string, TerminalType>(
  TerminalTypePresets.map((p, i) => [`type${String(i)}`, { ...p, id: `type${String(i)}` }]),
);
const typeId = (name: string): string => {
  for (const t of types.values()) if (t.name === name) return t.id;
  throw new Error(name);
};
const DK4 = typeId('Durchgangsklemme 4 mm²');
const N4 = typeId('N-Trennklemme 4 mm²');
const PE4 = typeId('Schutzleiterklemme 4 mm²');
const DK25 = typeId('Durchgangsklemme 2,5 mm²');
const PE25 = typeId('Schutzleiterklemme 2,5 mm²');
const DS25 = typeId('Doppelstockklemme 2,5 mm²');
const FUSE = typeId('Sicherungsklemme 4 mm²');
const openType: TerminalType = {
  id: 'closed',
  name: 'Geschlossen',
  description: '',
  functionKind: 'terminal',
  levelCount: 1,
  ratedCrossSection: null,
  width: null,
  color: null,
  requiresEndPlate: false,
};
types.set(openType.id, openType);

/** Kurzschreibweise: `EW` Endwinkel, `EP` Endplatte, `TP` Trennplatte, `LP` Leerplatz, sonst `<Name>:<Typ>`. */
function strip(spec: string): StripEntry[] {
  const acc: Record<string, StripAccessoryKind> = {
    EW: 'endBracket',
    EP: 'endPlate',
    TP: 'partitionPlate',
    LP: 'spacer',
    GS: 'groupMarker',
  };
  return spec.split(' ').map((tok, i): StripEntry => {
    const id = `e${String(i).padStart(2, '0')}`;
    const a = acc[tok];
    if (a !== undefined) {
      return { id, stripId: 's', sortIndex: i * 10, kind: 'accessory', accessory: a, label: '' };
    }
    const [name = '', type = ''] = tok.split(':');
    return {
      id,
      stripId: 's',
      sortIndex: i * 10,
      kind: 'terminal',
      name,
      terminalTypeId: type === '' ? null : type,
      levelCount: 1,
      description: '',
    };
  });
}

describe('resolveStripAccessories', () => {
  it.each<[string, string, [StripAccessoryKind, string | null][]]>([
    // Beispielprojekt „Förderband“: vollständig, keine Vorschläge.
    ['-X1 des Beispielprojekts', `EW 1:${DK4} 2:${DK4} 3:${DK4} N:${N4} PE:${PE4} EP EW`, []],
    ['-X2 des Beispielprojekts', `EW 1:${DK25} 2:${DK25} 3:${DK25} 4:${DK25} PE:${PE25} EP EW`, []],
    [
      '-X3 des Beispielprojekts',
      `EW 1:${DK25} 2:${DK25} 3:${DK25} 4:${DK25} TP 5:${DS25} 6:${DK25} EP EW`,
      [],
    ],
    [
      'nackte Klemmen: Endwinkel vorne, Endplatte und Endwinkel hinten',
      `1:${DK4} 2:${DK4}`,
      [
        ['endBracket', 'e00'],
        ['endPlate', null],
        ['endBracket', null],
      ],
    ],
    ['Endwinkel hinten vorhanden: Endplatte davor', `EW 1:${DK4} EW`, [['endPlate', 'e02']]],
    [
      'Wechsel auf andere Bauform (andere Breite) braucht Endplatte',
      `EW 1:${DK25} 2:${FUSE} EP EW`,
      [['endPlate', 'e02']],
    ],
    ['Trennplatte deckt die Gruppe ab', `EW 1:${DK25} TP 2:${FUSE} EP EW`, []],
    ['Leerplatz deckt nicht ab', `EW 1:${DK25} LP 2:${DK25} EP EW`, [['endPlate', 'e02']]],
    ['Gruppenschild deckt nicht ab', `EW 1:${DK25} GS 2:${DK25} EP EW`, [['endPlate', 'e02']]],
    ['Klemme ohne Typ braucht keine Endplatte', 'EW 1 2 EW', []],
    ['Typ ohne requiresEndPlate braucht keine', 'EW 1:closed EW', []],
    ['Klemme mit Typ vor Klemme ohne Typ', `EW 1:${DK4} 2 EW`, [['endPlate', 'e02']]],
    ['Klemmenleiste nur aus Zubehör (zwei Endwinkel)', 'EW EW', []],
    [
      'nur Endplatte → Endwinkel beidseitig',
      'EP',
      [
        ['endBracket', 'e00'],
        ['endBracket', null],
      ],
    ],
    ['einzelner Endwinkel → zweiter am Ende', 'EW', [['endBracket', null]]],
  ])('%s', (_label, spec, expected) => {
    const result = resolveStripAccessories(strip(spec), types);
    expect(result.map((p) => [p.accessory, p.beforeEntryId])).toEqual(expected);
  });

  it('leere Leiste und Steckverbinder → keine Vorschläge', () => {
    expect(resolveStripAccessories([], types)).toEqual([]);
    expect(resolveStripAccessories([pinEntry('1'), pinEntry('2')], types)).toEqual([]);
  });

  it('Reihenfolge der Eingabe egal (sortIndex, dann id)', () => {
    const entries = strip(`1:${DK4} 2:${DK4}`).reverse();
    expect(resolveStripAccessories(entries, types).map((p) => p.beforeEntryId)).toEqual([
      'e00',
      null,
      null,
    ]);
  });
});

// ---------------------------------------------------------------------------
// classifyTerminalSide
// ---------------------------------------------------------------------------

describe('classifyTerminalSide', () => {
  it.each<[string, TerminalSideInput, 'internal' | 'external']>([
    [
      'über Kabelader → extern',
      { stripLocationNodeId: 'S1', targetLocationNodeId: 'S1', viaCableCore: true },
      'external',
    ],
    [
      'Kabelader zu Potenzialverbinder → extern',
      { stripLocationNodeId: 'S1', targetLocationNodeId: undefined, viaCableCore: true },
      'external',
    ],
    [
      'Gerät am anderen Ort → extern',
      { stripLocationNodeId: 'S1', targetLocationNodeId: 'M1', viaCableCore: false },
      'external',
    ],
    [
      'Gerät am selben Ort → intern',
      { stripLocationNodeId: 'S1', targetLocationNodeId: 'S1', viaCableCore: false },
      'internal',
    ],
    [
      'Potenzialverbinder/offen → intern',
      { stripLocationNodeId: 'S1', targetLocationNodeId: undefined, viaCableCore: false },
      'internal',
    ],
    [
      'Ziel ohne Ort → intern (Hinweis)',
      { stripLocationNodeId: 'S1', targetLocationNodeId: null, viaCableCore: false },
      'internal',
    ],
    [
      'Leiste ohne Ort → intern (Hinweis)',
      { stripLocationNodeId: null, targetLocationNodeId: 'M1', viaCableCore: false },
      'internal',
    ],
    [
      'beide ohne Ort → intern',
      { stripLocationNodeId: null, targetLocationNodeId: null, viaCableCore: false },
      'internal',
    ],
  ])('%s', (_label, input, expected) => {
    expect(classifyTerminalSide(input)).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
// Kennbuchstaben und Klemmentyp-Vorlagen
// ---------------------------------------------------------------------------

describe('Kennbuchstaben', () => {
  it('Leisten X/XD, Kabel W/WD', () => {
    expect(StripLetterCodes.terminalStrip).toEqual({ singleLetter: 'X', twoLetter: 'XD' });
    expect(StripLetterCodes.connector).toEqual({ singleLetter: 'X', twoLetter: 'XD' });
    expect(CableLetterCodes).toEqual({ singleLetter: 'W', twoLetter: 'WD' });
  });
  it('Codes sind gültige Kennbuchstaben (Großbuchstaben, Zweibuchstabe beginnt mit dem Einbuchstaben)', () => {
    for (const c of [
      StripLetterCodes.terminalStrip,
      StripLetterCodes.connector,
      CableLetterCodes,
    ]) {
      expect(c.singleLetter).toMatch(/^[A-Z]$/);
      expect(c.twoLetter).toMatch(/^[A-Z]{2}$/);
      expect(c.twoLetter.startsWith(c.singleLetter)).toBe(true);
    }
  });
});

describe('TerminalTypePresets', () => {
  it('enthält die sechs Typen des Beispielprojekts, Sicherungs- und 3-Stock-Initiatorklemme', () => {
    const names = TerminalTypePresets.map((p) => p.name);
    for (const n of [
      'Durchgangsklemme 4 mm²',
      'N-Trennklemme 4 mm²',
      'Schutzleiterklemme 4 mm²',
      'Durchgangsklemme 2,5 mm²',
      'Schutzleiterklemme 2,5 mm²',
      'Doppelstockklemme 2,5 mm²',
      'Sicherungsklemme 4 mm²',
      '3-Stock-Initiatorklemme 2,5 mm²',
    ]) {
      expect(names).toContain(n);
    }
    expect(
      TerminalTypePresets.find((p) => p.name === 'Doppelstockklemme 2,5 mm²')?.levelCount,
    ).toBe(2);
    expect(TerminalTypePresets.find((p) => p.name.startsWith('3-Stock'))?.levelCount).toBe(3);
    expect(TerminalTypePresets.find((p) => p.name.startsWith('Sicherung'))?.functionKind).toBe(
      'terminalFuse',
    );
  });

  it('gültig nach TerminalLimits: Namen eindeutig, Muster, Ebenen, Farben, Querschnitt', () => {
    const names = new Set<string>();
    for (const p of TerminalTypePresets) {
      expect(p.name).toMatch(new RegExp(TerminalLimits.typeNamePattern));
      expect(names.has(p.name)).toBe(false);
      names.add(p.name);
      expect(p.description.length).toBeLessThanOrEqual(TerminalLimits.descriptionMaxLength);
      expect(p.levelCount).toBeGreaterThanOrEqual(1);
      expect(p.levelCount).toBeLessThanOrEqual(TerminalLimits.maxLevels);
      if (p.color !== null) expect(p.color).toMatch(new RegExp(WireColorPattern));
      if (p.ratedCrossSection !== null) {
        expect(p.ratedCrossSection).toBeGreaterThan(0);
        expect(p.ratedCrossSection).toBeLessThanOrEqual(WireLimits.maxCrossSection);
      }
      // Schutzleiterklemmen grün-gelb, N-Klemmen blau (Kennfarben).
      if (p.functionKind === 'terminalPE') expect(p.color).toBe('GNYE');
      if (p.functionKind === 'terminalN') expect(p.color).toBe('BU');
    }
  });
});

describe('formatStripEntryLevelName (N3, ADR 0028 Nachtrag M6)', () => {
  // [Bezeichnung, Ebene, Ebenenzahl, Modus, erwartet]
  const cases: readonly [
    string,
    number,
    number,
    'fromSecondLevel' | 'allLevelsWhenMultiLevel' | undefined,
    string,
  ][] = [
    // Standardmodus = allLevelsWhenMultiLevel
    ['5', 1, 1, undefined, '5'], // einstöckig
    ['PE', 1, 1, undefined, 'PE'],
    ['1', 1, 1, 'allLevelsWhenMultiLevel', '1'], // Pin / einstöckige Klemme
    ['5', 1, 2, undefined, '5.1'], // Doppelstock Ebene 1
    ['5', 2, 2, undefined, '5.2'], // Doppelstock Ebene 2
    ['7', 1, 3, undefined, '7.1'], // Dreistock
    ['7', 2, 3, undefined, '7.2'],
    ['7', 3, 3, undefined, '7.3'],
    ['5', 0, 2, undefined, '5.1'], // Ebene < 1 gilt als 1
    ['', 1, 2, undefined, ''], // leer bleibt leer
    // Verhalten bis M5
    ['5', 1, 2, 'fromSecondLevel', '5'],
    ['5', 2, 2, 'fromSecondLevel', '5.2'],
    ['7', 3, 3, 'fromSecondLevel', '7.3'],
    ['5', 1, 1, 'fromSecondLevel', '5'],
  ];
  it.each(cases)('%s Ebene %i von %i (%s) -> %s', (name, level, count, mode, expected) => {
    expect(formatStripEntryLevelName(name, level, count, mode)).toBe(expected);
  });
});
