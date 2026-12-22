import { describe, expect, it } from 'vitest';
import type { DocumentState, EntityChange, EntityKind } from '../src/index';
import {
  applyChangeSet,
  buildPlcIndex,
  createDocumentState,
  getPlcIndex,
  invertChangeSet,
  toDocumentSnapshot,
} from '../src/index';
import { buildGoldenPlc, createRng, type Rng } from '../src/test-support/index';
import { canon, def, must } from './helpers';

const golden = buildGoldenPlc();
const start = must(createDocumentState(golden.snapshot));

const plain = (state: DocumentState, index = getPlcIndex(state)): string =>
  JSON.stringify(
    Object.entries(index)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => [k, [...(v as Map<string, unknown>)].sort(([a], [b]) => (a < b ? -1 : 1))]),
  );

let counter = 0;
const newId = (): string =>
  `00000000-0000-4000-8000-${(0xc000 + counter++).toString(16).padStart(12, '0')}`;

const change = (kind: EntityKind, before: unknown, after: unknown): EntityChange =>
  ({ kind, id: ((after ?? before) as { id: string }).id, before, after }) as EntityChange;

/** Eine zufällige Operation; kann ungültig sein (dann lehnt `applyChangeSet` sie ab). */
function operation(rng: Rng, state: DocumentState): EntityChange[] {
  const pick = <T>(m: ReadonlyMap<string, T>): T | undefined =>
    m.size === 0 ? undefined : rng.pick([...m.values()]);
  const station = pick(state.plcStations);
  const module = pick(state.plcModules);
  const ch = pick(state.plcChannels);
  const net = pick(state.busNetworks);
  const node = pick(state.busNodes);
  const instances = [...state.pageObjects.values()].filter(
    (o) => o.kind === 'symbol' && o.channelAssignments !== undefined,
  );
  switch (rng.int(0, 11)) {
    case 0:
      return [
        change('plcStation', null, {
          id: newId(),
          name: `S${String(rng.int(1, 30))}`,
          description: '',
          controllerId: rng.bool() ? null : (station?.id ?? null),
        }),
      ];
    case 1: {
      if (station === undefined) return [];
      if (rng.bool()) return [change('plcStation', station, null)];
      return [change('plcStation', station, { ...station, name: `S${String(rng.int(1, 30))}` })];
    }
    case 2: {
      if (module === undefined) return [];
      return [
        change('plcModule', module, {
          ...module,
          stationId: rng.bool() ? null : (station?.id ?? null),
          rack: rng.int(0, 2),
          slot: rng.int(0, 5),
        }),
      ];
    }
    case 3: {
      const device = pick(state.devices);
      if (device === undefined) return [];
      const m = {
        id: newId(),
        deviceId: device.id,
        stationId: station?.id ?? null,
        rack: rng.int(0, 2),
        slot: rng.int(0, 5),
        typeLabel: '',
      };
      return [change('plcModule', null, m)];
    }
    case 4: {
      if (module === undefined) return [];
      const n = rng.int(1, 40);
      return [
        change('plcChannel', null, {
          id: newId(),
          moduleId: module.id,
          sortIndex: rng.int(0, 100),
          name: `n${String(n)}`,
          signalType: 'digitalInput',
          address: null,
          tagName: '',
          comment: '',
          signal: '',
          terminals: [`t${String(n)}`],
        }),
      ];
    }
    case 5: {
      if (ch === undefined) return [];
      return [change('plcChannel', ch, { ...ch, sortIndex: rng.int(0, 100) })];
    }
    case 6: {
      // Kanal löschen samt Darstellungen
      if (ch === undefined) return [];
      const users = state.getPlcChannelUsage(ch.id);
      const objects = [...new Set(users.map((u) => u.objectId))];
      return [
        ...objects.map((id) => {
          const o = def(state.pageObjects.get(id));
          if (o.kind !== 'symbol') throw new Error('not a symbol');
          const { channelAssignments: _a, ...rest } = o;
          return change('pageObject', o, rest);
        }),
        change('plcChannel', ch, null),
      ];
    }
    case 7: {
      // Darstellung auf einen anderen Kanal derselben oder einer fremden Baugruppe umhängen
      if (instances.length === 0 || ch === undefined) return [];
      const o = rng.pick(instances);
      if (o.kind !== 'symbol' || o.channelAssignments === undefined) return [];
      const owner = state.plcModules.get(ch.moduleId);
      return [
        change('pageObject', o, {
          ...o,
          deviceId: owner?.deviceId ?? o.deviceId,
          channelAssignments: Object.fromEntries(
            Object.keys(o.channelAssignments).map((k, terminal) => [
              k,
              { channelId: ch.id, terminal },
            ]),
          ),
        }),
      ];
    }
    case 8:
      return [
        change('busNetwork', null, {
          id: newId(),
          name: `N${String(rng.int(1, 20))}`,
          protocol: '',
          description: '',
        }),
      ];
    case 9: {
      if (net === undefined) return [];
      if (rng.bool()) return [change('busNetwork', net, null)];
      return [change('busNetwork', net, { ...net, name: `N${String(rng.int(1, 20))}` })];
    }
    case 10: {
      const device = pick(state.devices);
      if (net === undefined || device === undefined) return [];
      return [
        change('busNode', null, {
          id: newId(),
          networkId: net.id,
          deviceId: device.id,
          address: '',
          nodeName: '',
        }),
      ];
    }
    default: {
      if (node === undefined) return [];
      return [change('busNode', node, null)];
    }
  }
}

describe('SPS-Indizes: Zufallsfolgen', () => {
  it.each([1, 2, 3, 4])(
    'Seed %i: inkrementell == Neuaufbau, geladen == angewendet, Undo stellt her',
    (seed) => {
      const rng = createRng(seed);
      let state = start;
      let applied = 0;
      const undo: ReturnType<typeof invertChangeSet>[] = [];
      for (let i = 0; i < 600; i++) {
        const cs = { changes: operation(rng, state) };
        if (cs.changes.length === 0) continue;
        const next = applyChangeSet(state, cs);
        if (!next.ok) continue;
        state = next.value;
        applied++;
        undo.push(invertChangeSet(cs));
        expect(plain(state)).toBe(plain(state, buildPlcIndex(state)));
        if (applied % 25 === 0) {
          const loaded = must(createDocumentState(toDocumentSnapshot(state, 'x', 0)));
          expect(canon(loaded)).toBe(canon(state));
        }
      }
      expect(applied).toBeGreaterThan(150);
      for (const cs of undo.reverse()) state = must(applyChangeSet(state, cs));
      expect(canon(state)).toBe(canon(start));
      expect(plain(state)).toBe(plain(start));
    },
    60_000,
  );
});
