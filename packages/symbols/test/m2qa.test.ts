import { describe, expect, it } from 'vitest';
import type { DeviceRole, SymbolDefinition } from '@ecad/core';
import {
  assignDevice,
  canonicalJson,
  createDocumentEditor,
  createDocumentState,
  createPage,
  placeSymbol,
  validateSymbolLibraryFile,
} from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import { builtinLibrary } from '../src/index';

function definition(key: string): SymbolDefinition {
  const found = builtinLibrary.symbols.find((s) => s.key === key);
  if (found === undefined) throw new Error(`Symbol ${key} fehlt`);
  return found;
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

describe('Leuchtdrucktaster: push.* und lamp.* an einem Betriebsmittel', () => {
  for (const pushKey of ['push.no', 'push.nc', 'push.mushroom.no', 'push.key.no']) {
    it(`${pushKey} + lamp.* : ein Betriebsmittel, zweites Symbol ist secondary, Roundtrip`, () => {
      const state = unwrap(createDocumentState(buildEmptySnapshot()));
      const editor = createDocumentEditor(state, {
        generateId: createSequentialIdGenerator('lp'),
        now: () => 0,
      });
      unwrap(editor.execute(createPage({ title: 'Test' })));
      const page = [...editor.getState().pages.values()][0];
      if (page === undefined) throw new Error('keine Seite');
      const source = (def: SymbolDefinition) => ({
        type: 'library' as const,
        libraryId: builtinLibrary.libraryId,
        libraryVersion: builtinLibrary.version,
        connectionGrid: builtinLibrary.connectionGrid,
        definition: def,
      });
      const at = (x: number) => ({
        position: { x, y: 4000 },
        rotation: 0 as const,
        mirrored: false,
      });
      unwrap(
        editor.execute(
          placeSymbol({
            pageId: page.id,
            source: source(definition(pushKey)),
            placement: at(4000),
            device: { type: 'new' },
          }),
        ),
      );
      const device = [...editor.getState().devices.values()][0];
      expect(device?.productCode).toMatch(/^S\d+$/);
      for (const lampKey of ['lamp', 'lamp.red', 'lamp.green']) {
        unwrap(
          editor.execute(
            placeSymbol({
              pageId: page.id,
              source: source(definition(lampKey)),
              placement: at(8000),
              device: { type: 'existing', deviceId: device?.id ?? '' },
            }),
          ),
        );
      }
      const s = editor.getState();
      expect(s.devices.size).toBe(1);
      const instances = [...s.pageObjects.values()].filter((o) => o.kind === 'symbol');
      expect(instances).toHaveLength(4);
      const roles: DeviceRole[] = instances.map((i) => i.role);
      expect(roles.filter((r) => r === 'main')).toHaveLength(1);
      expect(roles.filter((r) => r === 'secondary')).toHaveLength(3);
      expect(s.getDeviceObjectIds(device?.id ?? '')).toHaveLength(4);
      // Undo bis zum Anfang und Redo bis zum Ende: kanonisch identisch
      const end = canonicalJson([...s.pageObjects.values()]);
      for (let i = 0; i < 4; i++) unwrap(editor.undo());
      expect(editor.getState().devices.size).toBe(0);
      for (let i = 0; i < 4; i++) unwrap(editor.redo());
      expect(canonicalJson([...editor.getState().pageObjects.values()])).toBe(end);
    });
  }

  it('Zuordnung eines Leuchtmelders per assignDevice an ein Betriebsmittel mit Hauptsymbol', () => {
    const state = unwrap(createDocumentState(buildEmptySnapshot()));
    const editor = createDocumentEditor(state, {
      generateId: createSequentialIdGenerator('as'),
      now: () => 0,
    });
    unwrap(editor.execute(createPage({ title: 'Test' })));
    const page = [...editor.getState().pages.values()][0];
    if (page === undefined) throw new Error('keine Seite');
    const mk = (key: string, device: Parameters<typeof placeSymbol>[0]['device']) =>
      placeSymbol({
        pageId: page.id,
        source: {
          type: 'library',
          libraryId: builtinLibrary.libraryId,
          libraryVersion: builtinLibrary.version,
          connectionGrid: builtinLibrary.connectionGrid,
          definition: definition(key),
        },
        placement: { position: { x: 4000, y: 4000 }, rotation: 0, mirrored: false },
        device,
      });
    unwrap(editor.execute(mk('push.no', { type: 'new' })));
    unwrap(editor.execute(mk('lamp', { type: 'new' })));
    const [hDevice, sDevice] = [...editor.getState().devices.values()].sort((a, b) =>
      a.productCode.localeCompare(b.productCode),
    );
    // Lampe (H1) und Taster (S1) sind getrennte Betriebsmittel; die Lampe wird dem Taster zugeordnet
    expect([hDevice?.productCode, sDevice?.productCode]).toEqual(['H1', 'S1']);
    const lampInstance = [...editor.getState().pageObjects.values()].find(
      (o) => o.kind === 'symbol' && o.deviceId === hDevice?.id,
    );
    expect(lampInstance).toBeDefined();
    unwrap(
      editor.execute(
        assignDevice([lampInstance?.id ?? ''], { type: 'existing', deviceId: sDevice?.id ?? '' }),
      ),
    );
    expect(editor.getState().getDeviceObjectIds(sDevice?.id ?? '')).toHaveLength(2);
  });
});

describe('Bibliotheksdatei: manipulierte Eingaben', () => {
  const clone = () => JSON.parse(JSON.stringify(builtinLibrary)) as Record<string, unknown>;

  it('die unveränderte Bibliothek ist gültig', () => {
    expect(validateSymbolLibraryFile(clone()).ok).toBe(true);
  });

  it('falsche Format-ID, Version, fehlende Felder und Nicht-Objekte werden abgelehnt', () => {
    for (const bad of [
      null,
      42,
      'x',
      [],
      {},
      { ...clone(), format: 'andere' },
      { ...clone(), formatVersion: 999 },
      { ...clone(), symbols: 'nein' },
      { ...clone(), categories: null },
      { ...clone(), libraryId: '' },
    ]) {
      expect(validateSymbolLibraryFile(bad).ok, JSON.stringify(bad).slice(0, 60)).toBe(false);
    }
  });

  it('doppelter Symbolschlüssel, Anschluss neben dem Raster und unbekannte Kategorie werden abgelehnt', () => {
    const dup = clone();
    const syms = dup['symbols'] as Record<string, unknown>[];
    dup['symbols'] = [...syms, syms[0]];
    expect(validateSymbolLibraryFile(dup).ok).toBe(false);

    const off = clone();
    const s0 = JSON.parse(JSON.stringify(builtinLibrary.symbols[0])) as {
      connections: { position: { x: number } }[];
    };
    const c0 = s0.connections[0];
    if (c0 === undefined) throw new Error('Symbol ohne Anschluss');
    c0.position.x = 137;
    off['symbols'] = [s0, ...(off['symbols'] as unknown[]).slice(1)];
    expect(validateSymbolLibraryFile(off).ok).toBe(false);

    const cat = clone();
    const s1 = { ...(cat['symbols'] as Record<string, unknown>[])[0], categoryId: 'gibtsnicht' };
    cat['symbols'] = [s1, ...(cat['symbols'] as unknown[]).slice(1)];
    expect(validateSymbolLibraryFile(cat).ok).toBe(false);
  });

  it('Kategoriezyklus und übergroße Symbolzahl werden abgelehnt', () => {
    const cyc = clone();
    const cats = cyc['categories'] as { id: string; parentId: string | null }[];
    const a = cats[0];
    const b = cats[1];
    if (a === undefined || b === undefined) throw new Error('zu wenige Kategorien');
    cyc['categories'] = [{ ...a, parentId: b.id }, { ...b, parentId: a.id }, ...cats.slice(2)];
    expect(validateSymbolLibraryFile(cyc).ok).toBe(false);

    const huge = clone();
    const first = (huge['symbols'] as Record<string, unknown>[])[0];
    huge['symbols'] = Array.from({ length: 20_000 }, (_, i) => ({ ...first, key: `x.${i}` }));
    expect(validateSymbolLibraryFile(huge).ok).toBe(false);
  });

  it('Prototype-Pollution-Schlüssel und Skripttext in Namen sind harmlos', () => {
    const lib = JSON.parse(
      JSON.stringify(builtinLibrary).replace('"Schließer"', '"<script>alert(1)</script>"'),
    ) as Record<string, unknown>;
    (lib as { __proto__?: unknown }).__proto__ = { polluted: true };
    validateSymbolLibraryFile(JSON.parse('{"__proto__":{"polluted":true}}'));
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    // Text bleibt Text (kein Fehler wegen HTML-Zeichen, aber auch keine Ausführung)
    expect(typeof validateSymbolLibraryFile(lib).ok).toBe('boolean');
  });
});
