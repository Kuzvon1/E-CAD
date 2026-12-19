import { describe, expect, it } from 'vitest';
import type { ClipboardPayload, SymbolInstanceObject } from '../src/index';
import {
  FunctionDefinitions,
  ProjectSymbolLibraryId,
  copyToClipboard,
  pasteObjects,
  updateProjectSymbolsFromLibrary,
  upsertProjectSymbol,
  validateSymbolLibraryFile,
} from '../src/index';
import { def, must } from './helpers';
import { emptyEditor, goldenEditor, symbolInstances } from './m2helpers';

const PROJECT = 'src-project';

function pastePayload(payload: ClipboardPayload, editor: ReturnType<typeof emptyEditor>) {
  must(
    editor.editor.execute(
      pasteObjects(payload, {
        targetPageId: editor.page.id,
        position: { x: 4000, y: 4000 },
        designation: 'renumber',
        projectId: 'dst-project',
      }),
    ),
  );
  return editor.editor.getState();
}

describe('Review-Korrekturen: Zwischenablage (H1)', () => {
  const src = goldenEditor('rev');
  const base = copyToClipboard(
    src.getState(),
    [...src.getState().pageObjects.values()].filter((o) => o.kind === 'symbol').map((o) => o.id),
    PROJECT,
  );

  it('gleicher Schlüssel, andere Definition (Projektsymbol): neue Kopie unter freiem Schlüssel', () => {
    const payload: ClipboardPayload = {
      ...base,
      projectSymbols: base.projectSymbols.map((s) => ({ ...s, libraryId: ProjectSymbolLibraryId })),
    };
    const first = def(payload.projectSymbols[0]);
    const dst = emptyEditor('dst');
    // Ziel: gleicher Schlüssel, aber abweichende Definition
    const foreign = {
      ...first,
      id: '00000000-0000-4000-8000-0000000000a1',
      definition: {
        ...first.definition,
        revision: first.definition.revision + 1,
        name: { de: 'Anders', en: 'Other' },
      },
    };
    must(dst.editor.execute(upsertProjectSymbol(foreign)));
    const state = pastePayload(payload, dst);

    expect(state.projectSymbols.get(foreign.id)?.definition.name.de).toBe('Anders');
    const copy = state.findProjectSymbol(ProjectSymbolLibraryId, `${first.definition.key}2`);
    expect(copy).toBeDefined();
    expect(copy?.definition.name).toEqual(first.definition.name);
    const used = new Set(symbolInstances(state).map((o) => o.symbolId));
    expect(used.has(copy?.id ?? '')).toBe(true);
    expect(used.has(foreign.id)).toBe(false);

    // Gleiche Definition: wiederverwenden, keine weitere Kopie
    const size = state.projectSymbols.size;
    pastePayload(payload, dst);
    expect(dst.editor.getState().projectSymbols.size).toBe(size);
  });

  it('bereinigt verwaiste Anschlussnamen/Textplatzierungen beim Einfügen', () => {
    const payload: ClipboardPayload = {
      ...base,
      objects: base.objects.map((o) =>
        o.kind === 'symbol'
          ? {
              ...o,
              connectionNames: { ...o.connectionNames, gone: 'X' },
              textPlacements: {
                ...o.textPlacements,
                gone: { offset: { x: 0, y: 0 }, rotation: 0, hAlign: 'left', vAlign: 'baseline' },
              },
            }
          : o,
      ) as ClipboardPayload['objects'],
    };
    const state = pastePayload(payload, emptyEditor('dst2'));
    const instances: SymbolInstanceObject[] = symbolInstances(state);
    expect(instances.length).toBeGreaterThan(0);
    for (const o of instances) {
      expect(Object.keys(o.connectionNames)).not.toContain('gone');
      expect(Object.keys(o.textPlacements)).not.toContain('gone');
    }
  });
});

describe('Review-Korrekturen: Symbolbefehle und Tabellen', () => {
  it('updateProjectSymbolsFromLibrary übernimmt das Raster (M4)', () => {
    const editor = goldenEditor('upd');
    const s = def([...editor.getState().projectSymbols.values()][0]);
    must(
      editor.execute(
        updateProjectSymbolsFromLibrary([
          {
            projectSymbolId: s.id,
            libraryVersion: '9.9.9',
            connectionGrid: s.connectionGrid * 2,
            definition: s.definition,
          },
        ]),
      ),
    );
    expect(editor.getState().projectSymbols.get(s.id)?.connectionGrid).toBe(s.connectionGrid * 2);
  });

  it('Bibliotheks-ID "project" ist reserviert (M1)', () => {
    const r = validateSymbolLibraryFile({
      format: 'ecad-studio.symbol-library',
      formatVersion: 1,
      libraryId: 'project',
      version: '1.0.0',
      name: { de: 'x', en: 'x' },
      license: 'x',
      connectionGrid: 250,
      categories: [],
      symbols: [],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.params?.['reason']).toBe('reservedId');
  });

  it('Schutzgeräte-Kennbuchstaben nach IEC 81346-2:2019 (M3)', () => {
    const two = (k: keyof typeof FunctionDefinitions) =>
      FunctionDefinitions[k].letterCodes.twoLetter;
    expect(two('surgeProtector')).toBe('FA');
    expect(two('residualCurrentDevice')).toBe('FB');
    expect(two('residualCurrentBreakerOvercurrent')).toBe('FB');
    for (const k of ['fuse', 'fuseDisconnector', 'circuitBreaker', 'overloadRelay'] as const) {
      expect(two(k)).toBe('FC');
    }
  });
});
