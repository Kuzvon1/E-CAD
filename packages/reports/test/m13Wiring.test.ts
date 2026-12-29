/** M13 T8: Nach dem Einsetzen stehen Leitungsnummer und Kabelader richtig in Verbindungsliste und Kabelplan. */
import { describe, expect, it } from 'vitest';
import {
  addCores,
  createCable,
  createPage,
  createDocumentEditor,
  drawWire,
  placeSymbol,
  sequenceCommands,
  setWireCore,
  updateWires,
  wirePlacedObjects,
  type Command,
  type EntityId,
  type ReportModel,
  type SymbolDefinition,
} from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import { builtinLibraries } from '../../symbols/src/index';
import {
  buildCablePlan,
  buildConnectionList,
  createReportBuildContext,
  formatReportTable,
  reportTableToCsv,
} from '../src/index';
import { stateOf } from './foerderband';

function symbol(key: string): SymbolDefinition {
  const found = builtinLibraries.flatMap((l) => l.symbols).find((s) => s.key === key);
  if (found === undefined) throw new Error(`Symbol ${key} fehlt`);
  return found;
}

/** -F1 oben, -F2 unten, dazwischen eine Leitung mit Nummer 7 und Ader 1 eines Kabels. */
function scene() {
  const start = stateOf(buildEmptySnapshot({ sessionId: 'm13-reports' }));
  const editor = createDocumentEditor(start, {
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
  });
  const run = (command: Command) => {
    const result = editor.execute(command);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  run(createPage({ title: 'S1' }));
  const pageId = [...editor.getState().pages.keys()][0] ?? '';
  const library = builtinLibraries[0];
  if (library === undefined) throw new Error('keine Bibliothek');
  const place = (key: string, y: number) =>
    placeSymbol({
      pageId,
      source: {
        type: 'library',
        libraryId: library.libraryId,
        libraryVersion: library.version,
        connectionGrid: library.connectionGrid,
        definition: symbol(key),
      },
      placement: { position: { x: 10_000, y }, rotation: 0, mirrored: false },
      device: { type: 'new' },
    });
  const created = (command: Command): EntityId => {
    const change = run(command).changes.find(
      (c) => c.kind === 'pageObject' && c.before === null && c.after !== null,
    );
    return change?.id ?? '';
  };
  const top = created(place('fuse.1p', 4_000));
  const bottom = created(place('fuse.1p', 16_000));
  const wireId = created(
    drawWire({
      pageId,
      from: { type: 'connection', objectId: top, connectionId: 'c2' },
      to: { type: 'connection', objectId: bottom, connectionId: 'c1' },
    }),
  );
  run(updateWires([wireId], { attributes: { number: '7', numberSource: 'manual' } }));
  run(createCable({ device: { functionNodeId: null, locationNodeId: null }, cableTypeId: null }));
  const cableId = [...editor.getState().cables.keys()][0] ?? '';
  run(
    addCores(
      cableId,
      [{ designation: '1', color: null, crossSection: null, role: 'conductor' }],
      null,
    ),
  );
  run(setWireCore(wireId, [...editor.getState().cableCores.keys()][0] ?? ''));
  const insert = () =>
    run(
      sequenceCommands('commands.placeSymbol', place('contact.no', 9_000), (_s, changes) =>
        wirePlacedObjects({
          objectIds: changes.changes
            .filter((c) => c.kind === 'pageObject' && c.before === null)
            .map((c) => c.id),
          insertIntoWires: true,
          autoConnect: false,
        }),
      ),
    );
  return { editor, insert };
}

const rows = (model: ReportModel): string[] =>
  reportTableToCsv(formatReportTable(model, { language: 'de', decimalSeparator: ',' })).rows.map(
    (row) => row.join('|'),
  );

describe('Berichte nach dem Einsetzen', () => {
  it('Nummer und Kabelader stehen genau an einem der beiden Teile', () => {
    const { editor, insert } = scene();
    const report = () => createReportBuildContext(editor.getState());
    const before = {
      connections: rows(buildConnectionList(report())),
      cable: rows(buildCablePlan(report())),
    };
    insert();
    const after = {
      connections: rows(buildConnectionList(report())),
      cable: rows(buildCablePlan(report())),
    };
    expect(before).toEqual({
      connections: ['1|7|-F1:2|-F2:1|||-W1|1|Leitung|/1.2|/1.2'],
      cable: ['-W1||1|1||-F1:2|-F2:1|7|'],
    });
    // Oberer Teil behält Nummer und Ader, der untere ist ein neues Netz ohne beides.
    expect(after).toEqual({
      connections: [
        '1|7|-F1:2|-K1:13|||-W1|1|Leitung|/1.2|/1.2',
        '2||-F2:1|-K1:14|||||Leitung|/1.2|/1.2',
      ],
      cable: ['-W1||1|1||-F1:2|-K1:13|7|'],
    });
    editor.undo();
    expect(rows(buildConnectionList(report()))).toEqual(before.connections);
  });
});
