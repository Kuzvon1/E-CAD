import { describe, expect, it } from 'vitest';
import type { DesignationSettings, DocumentEditor, EntityId } from '../src/index';
import {
  copyToClipboard,
  createDevice,
  createDocumentEditor,
  createStructureNode,
  deleteDevices,
  pasteObjects,
  placeSymbol,
  updateDevice,
} from '../src/index';
import { createSequentialIdGenerator, testSymbols } from '../src/test-support/index';
import { def, must } from './helpers';
import { deviceByCode, emptyEditor, goldenEditor, place, symbolInstances } from './m2helpers';

function setDesignation(editor: DocumentEditor, patch: Partial<DesignationSettings>): void {
  const s = editor.getState().settings;
  must(
    editor.execute({
      labelKey: 'test.settings',
      prepare: () => ({
        ok: true,
        value: {
          changes: [
            {
              kind: 'settings',
              id: 'settings',
              before: s,
              after: { ...s, designation: { ...s.designation, ...patch } },
            },
          ],
        },
      }),
    }),
  );
}

function codes(editor: DocumentEditor): string[] {
  return [...editor.getState().devices.values()].map((d) => d.productCode).sort();
}

function placeCoil(editor: DocumentEditor, pageId: EntityId): void {
  must(editor.execute(placeSymbol(place(pageId, testSymbols.coil, { type: 'new' }))));
}

describe('Auto-BMK über placeSymbol (Grenzfälle)', () => {
  it('fillGaps füllt die Lücke nach Löschen, increment zählt weiter', () => {
    const { editor, page } = emptyEditor('gap');
    for (let i = 0; i < 4; i++) placeCoil(editor, page.id);
    expect(codes(editor)).toEqual(['K1', 'K2', 'K3', 'K4']);
    must(editor.execute(deleteDevices([deviceByCode(editor.getState(), 'K2').id])));
    placeCoil(editor, page.id);
    expect(codes(editor)).toEqual(['K1', 'K2', 'K3', 'K4']);
    must(editor.execute(deleteDevices([deviceByCode(editor.getState(), 'K2').id])));
    setDesignation(editor, { numbering: 'increment' });
    placeCoil(editor, page.id);
    expect(codes(editor)).toEqual(['K1', 'K3', 'K4', 'K5']);
  });

  it('Kennzeichen auf K01 oder fremde Codes stören die Vergabe nicht', () => {
    const { editor, page } = emptyEditor('foreign');
    for (const productCode of ['K1A', 'KF1', 'K']) {
      must(
        editor.execute(
          createDevice({
            functionNodeId: null,
            locationNodeId: null,
            productCode,
            description: '',
            properties: {},
          }),
        ),
      );
    }
    placeCoil(editor, page.id);
    expect(codes(editor)).toContain('K1');
  });

  it('Zählbereich structure: gleiche Nummer in anderer Struktur, project: durchgehend', () => {
    const editor = goldenEditor('scope');
    const state = editor.getState();
    const pages = [...state.pages.values()].sort((a, b) => a.number - b.number);
    const page2 = def(pages[1]);
    // Neue Funktionsstruktur =Z9 an Seite 2 binden ist Sache anderer Tests: hier genügt ein Gerät
    // in anderer Struktur.
    const node = must(
      editor.execute(
        createStructureNode({ aspect: 'function', parentId: null, code: 'Z9', description: '' }),
      ),
    );
    const nodeId = def(node.changes.find((c) => c.kind === 'structureNode')?.id);
    must(
      editor.execute(
        createDevice({
          functionNodeId: nodeId,
          locationNodeId: null,
          productCode: 'K7',
          description: '',
          properties: {},
        }),
      ),
    );
    const before = codes(editor);
    expect(before).toContain('K7');
    // structure: K7 in =Z9 beeinflusst die Vergabe auf der Seite mit eigener Struktur nicht
    const s1 = createDocumentEditor(editor.getState(), {
      generateId: createSequentialIdGenerator('s1'),
      now: () => 0,
    });
    placeCoil(s1, page2.id);
    expect(codes(s1)).toContain('K3');
    expect(codes(s1)).not.toContain('K8');
    // project: höchste/erste freie Nummer zählt über alle Strukturen
    const s2 = createDocumentEditor(editor.getState(), {
      generateId: createSequentialIdGenerator('s2'),
      now: () => 0,
    });
    setDesignation(s2, { numberingScope: 'project', numbering: 'increment' });
    placeCoil(s2, page2.id);
    expect(codes(s2)).toContain('K8');
  });

  it('Einfügen mehrerer neuer Betriebsmittel in einem Command vergibt eindeutige Kennzeichen', () => {
    const { editor, page } = emptyEditor('multi');
    for (let i = 0; i < 5; i++) placeCoil(editor, page.id);
    const ids = symbolInstances(editor.getState()).map((i) => i.id);
    const payload = copyToClipboard(editor.getState(), ids, 'p');
    must(
      editor.execute(
        pasteObjects(payload, {
          targetPageId: page.id,
          position: { x: 20000, y: 4000 },
          designation: 'renumber',
          projectId: 'p',
        }),
      ),
    );
    expect(codes(editor)).toEqual(['K1', 'K10', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8', 'K9']);
  });

  it('Umbenennen auf ein belegtes Kennzeichen scheitert, auf ein freies klappt', () => {
    const { editor, page } = emptyEditor('ren');
    placeCoil(editor, page.id);
    placeCoil(editor, page.id);
    const k2 = deviceByCode(editor.getState(), 'K2');
    const bad = editor.execute(updateDevice(k2.id, { productCode: 'K1' }));
    expect(bad.ok).toBe(false);
    must(editor.execute(updateDevice(k2.id, { productCode: 'K9' })));
    expect(codes(editor)).toEqual(['K1', 'K9']);
  });
});

describe('Zwischenablage projektübergreifend mit Projektsymbolen', () => {
  it('fehlende Projektsymbole werden übernommen, vorhandene (libraryId, key) wiederverwendet', () => {
    const src = goldenEditor('xs');
    const state = src.getState();
    const page1 = def([...state.pages.values()].sort((a, b) => a.number - b.number)[0]);
    const payload = copyToClipboard(state, [...state.getPageObjectIds(page1.id)], 'src');
    expect(payload.projectSymbols.length).toBeGreaterThan(0);
    const { editor, page } = emptyEditor('xd');
    // Ziel besitzt bereits ein Projektsymbol mit gleichem Schlüssel (nur eines der Payload)
    const first = def(payload.projectSymbols[0]);
    const firstKey = `${first.libraryId}/${first.definition.key}`;
    must(
      editor.execute(
        placeSymbol({
          ...place(page.id, first.definition, { type: 'new' }),
          source: {
            type: 'library',
            libraryId: first.libraryId,
            libraryVersion: first.libraryVersion,
            connectionGrid: first.connectionGrid,
            definition: first.definition,
          },
        }),
      ),
    );
    const sizeBefore = editor.getState().projectSymbols.size;
    must(
      editor.execute(
        pasteObjects(payload, {
          targetPageId: page.id,
          position: { x: 4000, y: 4000 },
          designation: 'keep',
          projectId: 'dst',
        }),
      ),
    );
    const symbols = [...editor.getState().projectSymbols.values()];
    expect(symbols.length).toBe(payload.projectSymbols.length);
    expect(symbols.length).toBeGreaterThanOrEqual(sizeBefore);
    const keys = symbols.map((s) => `${s.libraryId}/${s.definition.key}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain(firstKey);
    // jede Instanz verweist auf ein vorhandenes Projektsymbol
    for (const inst of symbolInstances(editor.getState())) {
      expect(editor.getState().projectSymbols.has(inst.symbolId)).toBe(true);
    }
  });

  it('zweimal keep aus fremdem Projekt: keine doppelten Kennzeichen, Projektsymbole nicht verdoppelt', () => {
    const src = goldenEditor('k2s');
    const s = src.getState();
    const page1 = def([...s.pages.values()].sort((a, b) => a.number - b.number)[0]);
    const payload = copyToClipboard(s, [...s.getPageObjectIds(page1.id)], 'src');
    const { editor, page } = emptyEditor('k2d');
    const opts = {
      targetPageId: page.id,
      position: { x: 4000, y: 4000 },
      designation: 'keep' as const,
      projectId: 'dst',
    };
    must(editor.execute(pasteObjects(payload, opts)));
    const symbolCount = editor.getState().projectSymbols.size;
    must(editor.execute(pasteObjects(payload, opts)));
    expect(editor.getState().projectSymbols.size).toBe(symbolCount);
    const all = codes(editor).filter((c) => c !== '');
    expect(new Set(all).size).toBe(all.length);
  });
});
