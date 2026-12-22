import { describe, expect, it } from 'vitest';
import type { Command, DocumentState, EntityId, SymbolInstanceObject } from '../src/index';
import {
  addChannels,
  addNode,
  assignDevice,
  assignPlcSymbol,
  copyToClipboard,
  createDocumentState,
  createModule,
  deleteChannels,
  deleteDevices,
  deleteModule,
  deleteObjects,
  deletePage,
  deleteStation,
  duplicateObjects,
  duplicatePage,
  pasteObjects,
  placePlcSymbol,
  toDocumentSnapshot,
  updateChannels,
} from '../src/index';
import { createRng } from '../src/test-support/index';
import { canon, must } from './helpers';
import { addSymbol, eightInputs, plcEditor } from './plcHelpers';

const Steps = 300;

describe('Zufallsfolgen mit SPS-Befehlen (Abnahme 3)', () => {
  it.each([1, 2, 3, 4])(
    'Seed %d: jeder Zustand gültig, Undo/Redo bytegleich',
    (seed) => {
      const rng = createRng(seed);
      const editor = plcEditor(`rnd${String(seed)}`);
      addSymbol(editor, eightInputs);
      const start = canon(editor.getState());
      const pick = <T>(list: readonly T[]): T | undefined => list[rng.int(0, list.length - 1)];
      const succeeded = new Set<string>();
      let depth = 0;
      let n = 0;

      const symbols = (s: DocumentState): SymbolInstanceObject[] =>
        [...s.pageObjects.values()].filter((o): o is SymbolInstanceObject => o.kind === 'symbol');
      const plcObjects = (s: DocumentState): SymbolInstanceObject[] =>
        symbols(s).filter((o) =>
          s.projectSymbols.get(o.symbolId)?.definition.key.startsWith('plc.'),
        );
      const some = (s: DocumentState): EntityId[] => {
        const list = rng.int(0, 3) === 0 ? symbols(s) : plcObjects(s);
        const out = new Set<EntityId>();
        for (let i = 0; i <= rng.int(0, 3); i++) {
          const o = pick(list);
          if (o !== undefined) out.add(o.id);
        }
        return [...out];
      };
      const targetPage = (s: DocumentState): EntityId => pick([...s.pages.keys()]) ?? '';
      const channel = (s: DocumentState): EntityId => pick([...s.plcChannels.keys()]) ?? '';
      const moduleId = (s: DocumentState): EntityId => pick([...s.plcModules.keys()]) ?? '';
      const mode = (): 'keep' | 'renumber' => (rng.int(0, 1) === 0 ? 'keep' : 'renumber');

      const operations: Record<string, (s: DocumentState) => Command> = {
        place: (s) =>
          placePlcSymbol({
            pageId: targetPage(s),
            projectSymbolId:
              pick(
                [...s.projectSymbols.values()].filter((p) => p.definition.key.startsWith('plc.')),
              )?.id ?? '',
            position: { x: rng.int(1, 60) * 400, y: rng.int(1, 60) * 400 },
            rotation: 0,
            mirrored: false,
            moduleId: moduleId(s),
            channels: rng.int(0, 1) === 0 ? 'nextFree' : [channel(s)],
            allowOccupied: rng.int(0, 1) === 0,
          }),
        assign: (s) =>
          assignPlcSymbol(
            pick(plcObjects(s))?.id ?? '',
            rng.int(0, 3) === 0 ? null : { moduleId: moduleId(s), channels: 'nextFree' },
          ),
        paste: (s) => {
          const payload = copyToClipboard(s, some(s), 'p');
          return pasteObjects(payload, {
            targetPageId: targetPage(s),
            position: { x: rng.int(1, 60) * 400, y: rng.int(1, 60) * 400 },
            designation: mode(),
            projectId: rng.int(0, 3) === 0 ? 'other' : 'p',
          });
        },
        duplicate: (s) => duplicateObjects(some(s), { x: 400, y: 400 }, { designation: mode() }),
        duplicatePage: (s) => duplicatePage(s.pages.size < 7 ? targetPage(s) : ''),
        deletePage: (s) => deletePage(s.pages.size > 3 ? targetPage(s) : ''),
        deleteObjects: (s) => deleteObjects(some(s)),
        deleteDevices: (s) => deleteDevices([pick([...s.devices.keys()]) ?? '']),
        deleteModule: (s) => deleteModule(moduleId(s), { keepDevice: rng.int(0, 1) === 0 }),
        createModule: (s) => {
          n += 1;
          const device =
            rng.int(0, 1) === 0
              ? { existingDeviceId: pick([...s.devices.keys()]) ?? '' }
              : { functionNodeId: null, locationNodeId: null };
          return createModule({
            device,
            stationId: pick([null, ...s.plcStations.keys()]) ?? null,
            rack: 0,
            slot: rng.int(0, 9),
            typeLabel: '',
            channels: [0, 1].map((i) => ({
              name: String(i),
              signalType: rng.int(0, 1) === 0 ? 'digitalInput' : 'digitalOutput',
              address: null,
              tagName: '',
              comment: '',
              signal: '',
              terminals: [`n${String(n)}.${String(i)}`],
            })),
            startBytes: { input: rng.int(0, 100), output: rng.int(0, 100) },
          });
        },
        addChannel: (s) => {
          n += 1;
          return addChannels(moduleId(s), [
            {
              name: `z${String(n)}`,
              signalType: 'digitalInput',
              address: null,
              tagName: '',
              comment: '',
              signal: '',
              terminals: [`t${String(n)}`],
            },
          ]);
        },
        rename: (s) => {
          n += 1;
          return updateChannels([{ id: channel(s), patch: { terminals: [`r${String(n)}`] } }]);
        },
        deleteChannel: (s) => deleteChannels([channel(s)]),
        deleteStation: (s) => deleteStation(pick([...s.plcStations.keys()]) ?? ''),
        addNode: (s) =>
          addNode({
            networkId: pick([...s.busNetworks.keys()]) ?? '',
            deviceId: pick([...s.devices.keys()]) ?? '',
            address: '',
            nodeName: '',
          }),
        reassignDevice: (s) => assignDevice(some(s), { type: 'new' }),
      };
      const names = Object.keys(operations);
      // Platzieren, Kopieren und Duplizieren häufiger
      const weighted = [...names, 'place', 'place', 'place', 'paste', 'paste', 'duplicate'];

      for (let step = 0; step < Steps; step++) {
        const name = pick(weighted) ?? 'place';
        const command = operations[name]?.(editor.getState());
        if (command === undefined) continue;
        const before = editor.getState();
        const r = editor.execute(command);
        if (!r.ok) {
          // Nur Befehlsfehler; die Invarianten dürfen nie erst beim Schreiben reißen
          expect(r.error.params?.['field'], `${name}: ${JSON.stringify(r.error)}`).toBeUndefined();
          expect(editor.getState()).toBe(before);
          continue;
        }
        if (r.value.changes.length === 0) continue;
        depth += 1;
        succeeded.add(name);
        const loaded = createDocumentState(toDocumentSnapshot(editor.getState(), 'r', 0));
        if (!loaded.ok) throw new Error(`${name}: ${JSON.stringify(loaded.error)}`);
      }

      for (const name of ['place', 'paste', 'duplicate', 'duplicatePage', 'deleteDevices']) {
        expect(succeeded, name).toContain(name);
      }
      const end = canon(editor.getState());
      for (let i = 0; i < depth; i++) must(editor.undo());
      expect(canon(editor.getState())).toBe(start);
      for (let i = 0; i < depth; i++) must(editor.redo());
      expect(canon(editor.getState())).toBe(end);
    },
    60_000,
  );
});
