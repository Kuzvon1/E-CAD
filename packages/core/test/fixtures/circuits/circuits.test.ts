import { describe, expect, it } from 'vitest';
import { builtinLibrary } from '../../../../symbols/src/index';
import type {
  Device,
  DocumentState,
  EntityChange,
  Page,
  ProjectSymbol,
  SymbolInstanceObject,
} from '../../../src/index';
import { BuiltinIds, createDocumentState, validateChangeSet } from '../../../src/index';
import { FunctionDefinitions } from '../../../src/rules/functionDefinitions';
import { buildEmptySnapshot, createSequentialIdGenerator } from '../../../src/test-support/index';
import { must } from '../../helpers';
import motorStarter from './motor-starter.devices.json';
import reversingStarter from './reversing-starter.devices.json';
import starDelta from './star-delta.devices.json';

interface FixtureSymbol {
  readonly ref: string;
  readonly key: string;
  readonly role: 'main' | 'secondary';
}
interface FixtureDevice {
  readonly productCode: string;
  readonly description: string;
  readonly symbols: readonly FixtureSymbol[];
}
interface Fixture {
  readonly name: string;
  readonly devices: readonly FixtureDevice[];
  readonly nets: readonly { readonly name: string; readonly nodes: readonly string[] }[];
}

const FIXTURES: readonly (readonly [string, Fixture])[] = [
  ['motor-starter', motorStarter as Fixture],
  ['reversing-starter', reversingStarter as Fixture],
  ['star-delta', starDelta as Fixture],
];

function symbolByKey(key: string) {
  const def = builtinLibrary.symbols.find((s) => s.key === key);
  if (def === undefined) throw new Error(`unbekanntes Symbol ${key}`);
  return def;
}

/** Baut ChangeSet und Ausgangszustand (eine Seite) aus einer Fixture. */
function build(fx: Fixture): { state: DocumentState; changes: EntityChange[] } {
  const gen = createSequentialIdGenerator('circuit-fixture');
  const page: Page = {
    id: gen(),
    kind: 'schematic',
    functionNodeId: null,
    locationNodeId: null,
    number: 1,
    title: fx.name,
    format: 'A3',
    orientation: 'landscape',
    templateId: BuiltinIds.defaultTitleBlockTemplate,
    gridSize: null,
    fieldValues: {},
  };
  const state = must(
    createDocumentState({ ...buildEmptySnapshot({ sessionId: 'circuits' }), pages: [page] }),
  );
  const changes: EntityChange[] = [];
  const projectSymbols = new Map<string, ProjectSymbol>();
  let z = 0;
  fx.devices.forEach((d, di) => {
    const device: Device = {
      id: gen(),
      functionNodeId: null,
      locationNodeId: null,
      productCode: d.productCode,
      description: d.description,
      properties: {},
    };
    changes.push({ kind: 'device', id: device.id, before: null, after: device });
    d.symbols.forEach((s, si) => {
      let ps = projectSymbols.get(s.key);
      if (ps === undefined) {
        ps = {
          id: gen(),
          libraryId: builtinLibrary.libraryId,
          libraryVersion: builtinLibrary.version,
          connectionGrid: builtinLibrary.connectionGrid,
          definition: symbolByKey(s.key),
        };
        projectSymbols.set(s.key, ps);
        changes.push({ kind: 'projectSymbol', id: ps.id, before: null, after: ps });
      }
      const inst: SymbolInstanceObject = {
        id: gen(),
        pageId: page.id,
        layerId: BuiltinIds.layers.symbols,
        z: z++,
        kind: 'symbol',
        symbolId: ps.id,
        deviceId: device.id,
        role: s.role,
        position: { x: 4000 + si * 4000, y: 4000 + di * 4000 },
        rotation: 0,
        mirrored: false,
        connectionNames: {},
        textPlacements: {},
      };
      changes.push({ kind: 'pageObject', id: inst.id, before: null, after: inst });
    });
  });
  return { state, changes };
}

describe.each(FIXTURES)('Testschaltung %s', (_name, fx) => {
  it('ist gegen validateChangeSet mit builtinLibrary gültig', () => {
    const { state, changes } = build(fx);
    const r = validateChangeSet({ changes }, state);
    expect(r.ok ? undefined : r.error).toBeUndefined();
  });

  it('hat je Betriebsmittel genau ein Hauptsymbol und eindeutige Kennzeichen', () => {
    const codes = fx.devices.map((d) => d.productCode);
    expect(new Set(codes).size).toBe(codes.length);
    for (const d of fx.devices) {
      expect(d.symbols.filter((s) => s.role === 'main')).toHaveLength(1);
    }
    const refs = fx.devices.flatMap((d) => d.symbols.map((s) => s.ref));
    expect(new Set(refs).size).toBe(refs.length);
  });

  it('Kennbuchstabe des Betriebsmittels passt zur Funktionstabelle des Hauptsymbols', () => {
    for (const d of fx.devices) {
      const main = d.symbols.find((s) => s.role === 'main');
      const kind = symbolByKey(main?.key ?? '').functionKind;
      expect(d.productCode.charAt(0), d.productCode).toBe(
        FunctionDefinitions[kind].letterCodes.singleLetter,
      );
    }
  });

  it('Netze nennen nur vorhandene Anschlüsse, jeder Anschluss höchstens in einem Netz', () => {
    const pins = new Map<string, Set<string>>();
    for (const d of fx.devices) {
      for (const s of d.symbols) {
        pins.set(s.ref, new Set(symbolByKey(s.key).connections.map((c) => c.defaultName)));
      }
    }
    const seen = new Set<string>();
    for (const n of fx.nets) {
      expect(n.nodes.length, n.name).toBeGreaterThan(0);
      for (const node of n.nodes) {
        const [ref = '', pin = ''] = node.split(':');
        expect(pins.get(ref)?.has(pin), `${n.name}: ${node}`).toBe(true);
        expect(seen.has(node), `doppelt: ${node}`).toBe(false);
        seen.add(node);
      }
    }
  });
});
