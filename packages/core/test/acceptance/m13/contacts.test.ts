import { describe, expect, it } from 'vitest';
import {
  assignDevice,
  copyToClipboard,
  createMacro,
  createPage,
  deleteObjects,
  duplicateObjects,
  duplicatePage,
  insertMacro,
  moveObjects,
  pasteObjects,
  updateSymbolInstance,
  placeSymbol,
  plcCommandFactories,
  upsertProjectSymbol,
  type DocumentEditor,
  type DocumentState,
  type EntityId,
  type PlaceSymbolInput,
  type SymbolDefinition,
  type SymbolInstanceObject,
} from '../../../src/index';
import { builtinLibraries } from '../../../../symbols/src/index';
import { newEditor, pageOf } from '../../macro/motorFeeder';
import {
  TestConnectionGrid,
  TestLibraryId,
  TestLibraryVersion,
  createRng,
} from '../../../src/test-support/index';
import { canon, def, must } from '../../helpers';
import { emptyEditor, place, symbolInstances } from '../../m2helpers';
import { messagesOf } from '../../rules/check/helpers';

const symbol = (key: string): SymbolDefinition =>
  def(builtinLibraries.flatMap((l) => l.symbols).find((s) => s.key.endsWith(key)));
const coil = symbol('coil.contactor');
const no = symbol('contact.no');
const nc = symbol('contact.nc');

interface World {
  readonly editor: DocumentEditor;
  readonly pageId: EntityId;
  /** Schütz -K1 (nur Spule). */
  readonly k1: EntityId;
}

let column = 0;
const at = (x = (column += 1) * 1000, y = 4000): PlaceSymbolInput['placement'] => ({
  position: { x, y },
  rotation: 0,
  mirrored: false,
});

function put(
  w: World,
  definition: SymbolDefinition,
  device: PlaceSymbolInput['device'],
  extra: Partial<PlaceSymbolInput> = {},
): EntityId {
  const before = new Set(symbolInstances(w.editor.getState()).map((i) => i.id));
  must(
    w.editor.execute(
      placeSymbol(place(w.pageId, definition, device, { placement: at(), ...extra })),
    ),
  );
  return def(symbolInstances(w.editor.getState()).find((i) => !before.has(i.id))).id;
}

function world(): World {
  column = 0;
  const { editor, page } = emptyEditor('m13');
  must(editor.execute(placeSymbol(place(page.id, coil, { type: 'new' }, { placement: at() }))));
  return { editor, pageId: page.id, k1: def(symbolInstances(editor.getState())[0]?.deviceId) };
}

const existing = (deviceId: EntityId): PlaceSymbolInput['device'] => ({
  type: 'existing',
  deviceId,
});

function namesOf(state: DocumentState, id: EntityId): string {
  const i = def(state.pageObjects.get(id)) as SymbolInstanceObject;
  return def(state.projectSymbols.get(i.symbolId))
    .definition.connections.map((c) => i.connectionNames[c.id] ?? c.defaultName)
    .join('/');
}
const names = (w: World, id: EntityId): string => namesOf(w.editor.getState(), id);

const added = (w: World, before: DocumentState): SymbolInstanceObject[] =>
  symbolInstances(w.editor.getState()).filter((i) => !before.pageObjects.has(i.id));

const duplicates = (w: World) => messagesOf(w.editor.getState(), 'device.duplicateConnectionName');

describe('Schütz mit drei Schließern und zwei Öffnern', () => {
  it.each([['SSSOO'], ['OOSSS'], ['SOSOS'], ['OSOSS'], ['SSOOS']])(
    'Reihenfolge %s: keine doppelte Anschlussbezeichnung',
    (order) => {
      const w = world();
      const ids = Array.from(order).map((c) => put(w, c === 'S' ? no : nc, existing(w.k1)));
      expect(duplicates(w)).toEqual([]);
      const ordinals = ids.map((id) => names(w, id).charAt(0)).sort();
      expect(ordinals).toEqual(['1', '2', '3', '4', '5']);
    },
  );
});

describe('Wann gezählt wird', () => {
  it('Platzieren an vorhandenem Gerät zählt; ein neues Gerät nicht', () => {
    const w = world();
    const a = put(w, no, existing(w.k1));
    const b = put(w, no, existing(w.k1));
    const c = put(w, no, { type: 'new' });
    expect([names(w, a), names(w, b), names(w, c)]).toEqual(['13/14', '23/24', '13/14']);
  });

  it('Zuordnen zählt; eine freie mitgebrachte Ziffer bleibt', () => {
    const w = world();
    put(w, no, existing(w.k1));
    const loose = put(w, no, { type: 'new' });
    const loose2 = put(w, no, { type: 'new' });
    must(
      w.editor.execute(
        updateSymbolInstance(loose2, {
          connectionNames: Object.fromEntries(
            def(no.connections).map((c, i) => [c.id, i === 0 ? '43' : '44']),
          ),
        }),
      ),
    );
    must(w.editor.execute(assignDevice([loose2, loose], { type: 'existing', deviceId: w.k1 })));
    expect([names(w, loose), names(w, loose2)]).toEqual(['23/24', '43/44']);
    expect(duplicates(w)).toEqual([]);
  });

  it('Zuordnen mehrerer Kontakte zählt nach x, auch an ein neues Gerät', () => {
    const w = world();
    const right = put(w, no, { type: 'new' }, { placement: at(9000) });
    const left = put(w, no, { type: 'new' }, { placement: at(2000) });
    must(w.editor.execute(assignDevice([right, left], { type: 'new' })));
    expect([names(w, left), names(w, right)]).toEqual(['13/14', '23/24']);
  });

  it('erneutes Zuordnen an dasselbe Gerät ändert nichts', () => {
    const w = world();
    const a = put(w, no, existing(w.k1));
    const b = put(w, no, { type: 'new' });
    must(w.editor.execute(assignDevice([b], { type: 'existing', deviceId: w.k1 })));
    const before = canon(w.editor.getState());
    w.editor.execute(assignDevice([a, b], { type: 'existing', deviceId: w.k1 }));
    expect(canon(w.editor.getState())).toBe(before);
  });

  it('Duplizieren: beibehalten zählt, neu nummerieren lässt die Namen', () => {
    const w = world();
    const a = put(w, no, existing(w.k1));
    const b = put(w, no, existing(w.k1));
    let before = w.editor.getState();
    must(w.editor.execute(duplicateObjects([a, b], { x: 0, y: 2000 }, { designation: 'keep' })));
    expect(
      added(w, before)
        .map((i) => names(w, i.id))
        .sort(),
    ).toEqual(['33/34', '43/44']);
    expect(duplicates(w)).toEqual([]);
    before = w.editor.getState();
    must(
      w.editor.execute(duplicateObjects([a, b], { x: 0, y: 4000 }, { designation: 'renumber' })),
    );
    expect(
      added(w, before)
        .map((i) => names(w, i.id))
        .sort(),
    ).toEqual(['13/14', '23/24']);
  });

  it('Einfügen als neues Gerät behält auch Doppelungen der Vorlage', () => {
    const w = world();
    const a = put(w, no, existing(w.k1));
    const b = put(w, no, existing(w.k1));
    must(w.editor.execute(updateSymbolInstance(b, { connectionNames: {} })));
    const payload = copyToClipboard(w.editor.getState(), [a, b], 'p1');
    const before = w.editor.getState();
    must(
      w.editor.execute(
        pasteObjects(payload, {
          targetPageId: w.pageId,
          position: { x: 4000, y: 9000 },
          designation: 'renumber',
          projectId: 'p1',
        }),
      ),
    );
    expect(added(w, before).map((i) => names(w, i.id))).toEqual(['13/14', '13/14']);
  });

  it('Einfügen mit beibehaltenem Kennzeichen zählt; nach dem Ausschneiden bleibt die Ziffer', () => {
    const w = world();
    put(w, no, existing(w.k1));
    const b = put(w, no, existing(w.k1));
    const payload = copyToClipboard(w.editor.getState(), [b], 'p1');
    const paste = () => {
      const before = w.editor.getState();
      must(
        w.editor.execute(
          pasteObjects(payload, {
            targetPageId: w.pageId,
            position: { x: 4000, y: 9000 },
            designation: 'keep',
            projectId: 'p1',
          }),
        ),
      );
      return names(w, def(added(w, before)[0]).id);
    };
    expect(paste()).toBe('33/34');
    const cut = world();
    put(cut, no, existing(cut.k1));
    const c = put(cut, no, existing(cut.k1));
    const cutPayload = copyToClipboard(cut.editor.getState(), [c], 'p1');
    must(cut.editor.execute(deleteObjects([c])));
    const before = cut.editor.getState();
    must(
      cut.editor.execute(
        pasteObjects(cutPayload, {
          targetPageId: cut.pageId,
          position: { x: 4000, y: 9000 },
          designation: 'keep',
          projectId: 'p1',
        }),
      ),
    );
    expect(names(cut, def(added(cut, before)[0]).id)).toBe('23/24');
  });

  it('Makro an ein vorhandenes Gerät zählt', () => {
    const w = world();
    put(w, no, existing(w.k1));
    const b = put(w, no, existing(w.k1));
    const state = w.editor.getState();
    const { macro } = must(
      createMacro(state, [b], {
        id: '00000000-0000-4000-8000-0000000013c1',
        name: 'Kontakt',
        description: '',
        category: '',
        keywords: [],
        placeholders: [],
        valueSets: [],
      }),
    );
    const source = def(macro.content.devices[0]).id;
    must(
      w.editor.execute(
        insertMacro(macro, {
          targetPageId: w.pageId,
          position: { x: 4000, y: 12_000 },
          values: {},
          builtinLibraries,
          deviceTargets: { [source]: w.k1 },
        }),
      ),
    );
    expect(names(w, def(added(w, state)[0]).id)).toBe('33/34');
    expect(duplicates(w)).toEqual([]);
  });

  it('Seite duplizieren zählt die Kopien am selben Gerät', () => {
    const w = world();
    put(w, no, existing(w.k1));
    put(w, nc, existing(w.k1));
    const before = w.editor.getState();
    must(w.editor.execute(duplicatePage(w.pageId)));
    const copies = added(w, before).map((i) => names(w, i.id));
    expect(copies.sort()).toEqual(['33/34', '41/42', 'A1/A2']);
    expect(
      duplicates(w).filter(
        (m) => m.params['connection'] !== 'A1' && m.params['connection'] !== 'A2',
      ),
    ).toEqual([]);
  });

  it('Verschieben ändert keine Namen', () => {
    const w = world();
    const a = put(w, no, existing(w.k1));
    const b = put(w, no, existing(w.k1));
    must(w.editor.execute(moveObjects([b], -5000, 0)));
    expect([names(w, a), names(w, b)]).toEqual(['13/14', '23/24']);
  });

  it('ein Undo nimmt Darstellung und Nummer zusammen zurück, Redo stellt sie her', () => {
    const w = world();
    put(w, no, existing(w.k1));
    const loose = put(w, no, { type: 'new' });
    const before = canon(w.editor.getState());
    must(w.editor.execute(assignDevice([loose], { type: 'existing', deviceId: w.k1 })));
    const after = canon(w.editor.getState());
    must(w.editor.undo());
    expect(canon(w.editor.getState())).toBe(before);
    must(w.editor.redo());
    expect(canon(w.editor.getState())).toBe(after);
    const beforePlace = canon(w.editor.getState());
    put(w, no, existing(w.k1));
    must(w.editor.undo());
    expect(canon(w.editor.getState())).toBe(beforePlace);
  });
});

describe('Nicht elektrische Seiten', () => {
  it('werden weder gezählt noch als belegt gerechnet; Übersichtsseiten sind elektrisch', () => {
    const w = world();
    const singleLine = (() => {
      must(w.editor.execute(createPage({ kind: 'singleLine' })));
      return def([...w.editor.getState().pages.values()].find((p) => p.kind === 'singleLine')).id;
    })();
    const there = put({ ...w, pageId: singleLine }, no, existing(w.k1));
    const there2 = put({ ...w, pageId: singleLine }, no, existing(w.k1));
    expect([names(w, there), names(w, there2)]).toEqual(['13/14', '13/14']);
    const here = put(w, no, existing(w.k1));
    expect(names(w, here)).toBe('13/14');
    const before = w.editor.getState();
    must(w.editor.execute(duplicatePage(singleLine)));
    expect(added(w, before).map((i) => i.connectionNames)).toEqual([{}, {}]);
  });
});

describe('Zugeordnete Anschlüsse', () => {
  it('Kanalanschlüsse einer SPS-Darstellung zählen nicht als belegt und bleiben unverändert', () => {
    const editor = newEditor('plcnames');
    const pageId = pageOf(editor, 'SPS');
    must(
      editor.execute(
        plcCommandFactories.createModule({
          device: { functionNodeId: null, locationNodeId: null, productCode: 'A1' },
          stationId: null,
          rack: 0,
          slot: 1,
          typeLabel: 'Digitalausgabe',
          channels: [
            {
              name: 'DO0',
              signalType: 'digitalOutput',
              address: { byte: 0, bit: 0 },
              tagName: '',
              comment: '',
              signal: '',
              terminals: ['13'],
            },
          ],
        }),
      ),
    );
    const output = symbol('plc.do');
    must(
      editor.execute(
        upsertProjectSymbol({
          id: '00000000-0000-4000-8000-0000000013d0',
          libraryId: TestLibraryId,
          libraryVersion: TestLibraryVersion,
          connectionGrid: TestConnectionGrid,
          definition: output,
        }),
      ),
    );
    const module = def([...editor.getState().plcModules.values()][0]);
    must(
      editor.execute(
        plcCommandFactories.placePlcSymbol({
          pageId,
          projectSymbolId: '00000000-0000-4000-8000-0000000013d0',
          position: { x: 2000, y: 4000 },
          rotation: 0,
          mirrored: false,
          moduleId: module.id,
          channels: 'nextFree',
        }),
      ),
    );
    const channel = def(symbolInstances(editor.getState())[0]);
    must(editor.execute(placeSymbol(place(pageId, no, existing(module.deviceId)))));
    const contact = def(symbolInstances(editor.getState()).find((i) => i.id !== channel.id));
    expect(namesOf(editor.getState(), channel.id).split('/')).toContain('13');
    expect(namesOf(editor.getState(), contact.id)).toBe('13/14');
    expect(def(editor.getState().pageObjects.get(channel.id))).toEqual(channel);
  });
});

describe('Fluidplan', () => {
  it('bleibt beim Platzieren und Duplizieren ohne Anschlussnamen', () => {
    const w = world();
    must(w.editor.execute(createPage({ kind: 'fluid' })));
    const pageId = def([...w.editor.getState().pages.values()].find((p) => p.kind === 'fluid')).id;
    const valve = def(
      builtinLibraries
        .flatMap((l) => l.symbols)
        .find((s) => s.representation === 'fluid' && s.connections.length > 1),
    );
    const a = put({ ...w, pageId }, valve, { type: 'new' });
    const device = (def(w.editor.getState().pageObjects.get(a)) as SymbolInstanceObject).deviceId;
    put({ ...w, pageId }, valve, existing(def(device)));
    must(w.editor.execute(duplicatePage(pageId)));
    const names = symbolInstances(w.editor.getState())
      .filter((i) => i.deviceId === device)
      .map((i) => i.connectionNames);
    expect(names).toEqual([{}, {}, {}, {}]);
  });
});

describe('Zufallsfolgen', () => {
  function run(seed: number): string {
    const rng = createRng(seed);
    const w = world();
    const second = put(w, coil, { type: 'new' });
    const devices = [
      w.k1,
      def(symbolInstances(w.editor.getState()).find((i) => i.id === second)).deviceId ?? '',
    ];
    const definitions = [no, nc, symbol('contact.co'), symbol('push.double')];
    for (let step = 0; step < 60; step++) {
      const state = w.editor.getState();
      const contacts = symbolInstances(state).filter(
        (i) => i.deviceId !== null && i.id !== second && names(w, i.id) !== 'A1/A2',
      );
      const pick = () => contacts[rng.int(0, contacts.length - 1)];
      const kind = contacts.length === 0 ? 0 : rng.int(0, 3);
      if (kind === 0) {
        put(w, def(definitions[rng.int(0, 3)]), existing(def(devices[rng.int(0, 1)])));
      } else if (kind === 1) {
        w.editor.execute(
          assignDevice([def(pick()).id], {
            type: 'existing',
            deviceId: def(devices[rng.int(0, 1)]),
          }),
        );
      } else if (kind === 2) {
        w.editor.execute(
          duplicateObjects(
            [def(pick()).id],
            { x: 0, y: 1000 },
            { designation: rng.bool(0.7) ? 'keep' : 'renumber' },
          ),
        );
      } else {
        w.editor.execute(
          assignDevice([def(pick()).id, def(pick()).id], {
            type: 'existing',
            deviceId: def(devices[rng.int(0, 1)]),
          }),
        );
      }
      if (step === 20 || step === 45) must(w.editor.execute(duplicatePage(w.pageId)));
      // Wer am selben Gerät geblieben ist, heißt wie vorher.
      for (const [id, old] of state.pageObjects) {
        const now = w.editor.getState().pageObjects.get(id);
        if (old.kind !== 'symbol' || now?.kind !== 'symbol') continue;
        if (now.deviceId === old.deviceId) {
          expect(now.connectionNames).toEqual(old.connectionNames);
        }
      }
    }
    return canon(w.editor.getState());
  }

  it.each([1, 2, 3, 4, 5, 6])(
    'Seed %i: hängende Kontakte bleiben, gleiche Eingabe ergibt Gleiches',
    (seed) => {
      expect(run(seed)).toBe(run(seed));
    },
  );
});
