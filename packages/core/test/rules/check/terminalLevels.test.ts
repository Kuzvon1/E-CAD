import { describe, expect, it } from 'vitest';
import {
  buildNetlist,
  computeConnectivity,
  createDocumentState,
  createDeviceDesignationFormatter,
  createTerminalType,
  drawWire,
  serializeNetlist,
  toDocumentSnapshot,
  terminalLevelFunction,
  updateEntry,
  updateTerminalType,
  type DocumentState,
  type RuleCode,
  type TerminalFunctionKind,
  type TerminalType,
} from '../../../src/index';
import { def, must } from '../../helpers';
import { roundtrip } from '../../m2helpers';
import {
  atConnector,
  atPin,
  bench,
  created,
  placed,
  potentialCommand,
  terminalCommand,
} from '../../wiring/placementHelpers';
import { check, messagesOf } from './helpers';

/** M14 T7: Funktion je Klemmenebene (`levelFunctions`, ADR 0090). */

const Mismatch: RuleCode = 'norm.protectiveTerminalMismatch';
const GreenYellow: RuleCode = 'norm.greenYellowMisused';

type Levels = readonly TerminalFunctionKind[] | undefined;
const PeL: Levels = ['terminalPE', 'terminal'];

const typeInput: Omit<TerminalType, 'id'> = {
  name: 'Etagenklemme PE/L',
  description: '',
  functionKind: 'terminal',
  levelCount: 2,
  ratedCrossSection: 2_500,
  width: 520,
  color: null,
  requiresEndPlate: true,
};

/**
 * Eine zweistöckige Klemme: oben an Ebene 1 hängt `net1`, an Ebene 2 `net2` (`null` = nichts), darunter offen.
 * `wireColor` färbt beide Leitungen.
 */
function scene(
  levels: Levels,
  net1: 'PE' | 'L' | 'N' | null,
  net2: 'PE' | 'L' | 'N' | null,
  options: { readonly functionKind?: TerminalFunctionKind; readonly wireColor?: string } = {},
): DocumentState {
  const b = bench('levels');
  const symbol = placed(b, terminalCommand(b, 4000, 6000, undefined, 'terminal.double'));
  const input = { ...typeInput, functionKind: options.functionKind ?? typeInput.functionKind };
  must(
    b.editor.execute(
      createTerminalType(levels === undefined ? input : { ...input, levelFunctions: levels }),
    ),
  );
  const type = def([...b.state().terminalTypes.values()][0]);
  const entry = def([...b.state().stripEntries.values()].find((e) => e.kind === 'terminal'));
  must(b.editor.execute(updateEntry(entry.id, { kind: 'terminal', terminalTypeId: type.id })));
  for (const [i, net] of [net1, net2].entries()) {
    if (net === null) continue;
    const x = 4000 + i * 800;
    const [id = ''] = created(b, () =>
      must(b.editor.execute(potentialCommand(b, net, x, 4000, 'down', net))),
    );
    const connectionId = def(
      b.state().projectSymbols.get(symbol.symbolId)?.definition.connections[i * 2],
    ).id;
    must(
      b.editor.execute(
        drawWire({ pageId: b.pageId, from: atConnector(id), to: atPin(symbol, connectionId) }),
      ),
    );
  }
  const state = b.state();
  if (options.wireColor === undefined) return state;
  const { wireColor } = options;
  const snapshot = toDocumentSnapshot(state, 'levels', 0);
  return must(
    createDocumentState({
      ...snapshot,
      pageObjects: snapshot.pageObjects.map((o) =>
        o.kind === 'wire' ? { ...o, attributes: { ...o.attributes, color: wireColor } } : o,
      ),
    }),
  );
}
const names = (state: DocumentState): string[] =>
  messagesOf(state, Mismatch).map((m) => `${String(m.params['name'])} ${String(m.params['net'])}`);

describe('terminalLevelFunction', () => {
  it('liest die Ebene, sonst die Funktion des Typs', () => {
    expect(terminalLevelFunction({ functionKind: 'terminal' }, 2)).toBe('terminal');
    const t = { functionKind: 'terminalN', levelFunctions: ['terminalPE', 'terminal'] } as const;
    expect([1, 2, 3].map((l) => terminalLevelFunction(t, l))).toEqual([
      'terminalPE',
      'terminal',
      'terminalN',
    ]);
  });
});

describe('norm.protectiveTerminalMismatch an Etagenklemmen', () => {
  it('PE und L auf den richtigen Ebenen: keine Meldung', () => {
    expect(names(scene(PeL, 'PE', 'L'))).toEqual([]);
    expect(names(scene(['terminal', 'terminalPE'], 'L', 'PE'))).toEqual([]);
  });

  it('vertauscht: je Ebene eine Meldung mit Ebene im Namen', () => {
    expect(names(scene(PeL, 'L', 'PE'))).toEqual(['1.1 L', '1.2 PE']);
  });

  it.each<[string, 'PE' | 'L' | 'N' | null, 'PE' | 'L' | 'N' | null, string[]]>([
    ['nur L an der PE-Ebene', 'L', null, ['1.1 L']],
    ['N an der PE-Ebene, L richtig', 'N', 'L', ['1.1 N']],
    ['PE auch an der L-Ebene', 'PE', 'PE', ['1.2 PE']],
    ['nur PE richtig', 'PE', null, []],
    ['nichts angeschlossen', null, null, []],
  ])('%s', (_name, a, b, expected) => {
    expect(names(scene(PeL, a, b))).toEqual(expected);
  });

  it('die Funktion des Typs zählt nicht mehr, sobald die Ebenen benannt sind', () => {
    expect(names(scene(PeL, 'PE', 'L', { functionKind: 'terminalPE' }))).toEqual([]);
  });

  it('ohne Angabe je Ebene bleibt die Regel an Mehrstockklemmen still', () => {
    expect(names(scene(undefined, 'L', 'PE'))).toEqual([]);
    expect(names(scene(undefined, 'L', 'PE', { functionKind: 'terminalPE' }))).toEqual([]);
  });
});

describe('Schutzleiteranschluss je Ebene (norm.greenYellowMisused)', () => {
  const marked = (levels: Levels): string[] =>
    messagesOf(scene(levels, 'N', 'L', { wireColor: 'GNYE' }), GreenYellow).map((m) =>
      String(m.params['net']),
    );
  it('nur die PE-Ebene hält die Meldung zurück', () => {
    expect(marked(undefined).sort()).toEqual(['L', 'N']);
    expect(marked(['terminalPE', 'terminal'])).toEqual(['L']);
    expect(marked(['terminal', 'terminalPE'])).toEqual(['N']);
  });
});

describe('Netze und übrige Regeln', () => {
  const netlist = (state: DocumentState): string =>
    serializeNetlist(
      buildNetlist({
        state,
        connectivity: computeConnectivity(state),
        formatDevice: createDeviceDesignationFormatter(
          state.structureNodes,
          state.settings.designationStyle,
        ),
      }),
    );
  it('die Funktion je Ebene ändert kein Netz und keine andere Meldung', () => {
    const [plain, levels] = [scene(undefined, 'PE', 'L'), scene(PeL, 'PE', 'L')];
    expect(netlist(levels)).toBe(netlist(plain));
    const codes = (s: DocumentState) => check(s).messages.map((m) => m.code);
    expect(codes(levels)).toEqual(codes(plain));
  });
});

describe('Befehle an Klemmentypen', () => {
  const typeOf = (b: ReturnType<typeof bench>): TerminalType =>
    def([...b.state().terminalTypes.values()][0]);
  const start = () => {
    const b = bench('levelType');
    must(b.editor.execute(createTerminalType({ ...typeInput, levelFunctions: PeL })));
    return b;
  };

  it('neue Ebenenzahl: vorhandene Ebenen bleiben, neue bekommen die Funktion des Typs', () => {
    const b = start();
    roundtrip(b.editor, updateTerminalType(typeOf(b).id, { levelCount: 3 }));
    expect(typeOf(b).levelFunctions).toEqual(['terminalPE', 'terminal', 'terminal']);
    roundtrip(b.editor, updateTerminalType(typeOf(b).id, { levelCount: 1 }));
    expect(typeOf(b).levelFunctions).toEqual(['terminalPE']);
  });

  it('entfernen: kein Schlüssel bleibt zurück', () => {
    const b = start();
    roundtrip(b.editor, updateTerminalType(typeOf(b).id, { levelFunctions: undefined }));
    expect('levelFunctions' in typeOf(b)).toBe(false);
    must(
      b.editor.execute(
        createTerminalType({ ...typeInput, name: 'Zweite', levelFunctions: undefined }),
      ),
    );
    expect([...b.state().terminalTypes.values()].some((t) => 'levelFunctions' in t)).toBe(false);
  });

  it('ungültige Angaben werden abgelehnt', () => {
    const b = start();
    const { id } = typeOf(b);
    for (const patch of [
      { levelCount: 0 },
      { levelCount: Number.NaN },
      { levelCount: 1e9 },
      { levelFunctions: ['terminal'] as const },
      { levelCount: 3, levelFunctions: PeL },
    ]) {
      expect(b.editor.execute(updateTerminalType(id, patch)).ok).toBe(false);
    }
  });
});
