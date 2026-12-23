import { describe, expect, it } from 'vitest';
import {
  checkEditAllowed,
  createPage,
  deleteObjects,
  revisionCommands,
  updateDevice,
  updateObjects,
  updatePage,
  updateWires,
  type Command,
} from '../../src/index';
import { canon, def, must } from '../helpers';
import { pluginEdit, scene, type Scene } from './helpers';

/** Zustand nach dem vorhandenen Command bzw. nach der Plugin-Operation, auf gleicher Ausgangslage. */
const compare = (operation: (s: Scene) => object, command: (s: Scene) => Command) => {
  const a = scene();
  const b = scene();
  must(a.editor.execute(pluginEdit([operation(a)]).command));
  must(b.editor.execute(command(b)));
  expect(canon(a.editor.getState())).toBe(canon(b.editor.getState()));
};

describe('createPluginEditCommand: je Operation wie der vorhandene Befehl', () => {
  it('updateDevice', () => {
    compare(
      (s) => ({
        type: 'updateDevice',
        id: s.device,
        productCode: 'K5',
        description: 'Pumpe',
        properties: { remark: 'x' },
      }),
      (s) =>
        updateDevice(s.device, {
          productCode: 'K5',
          description: 'Pumpe',
          properties: { remark: 'x' },
        }),
    );
  });

  it('updateDevice: nur genannte Felder, leerer Eigenschaftswert entfernt', () => {
    const s = scene();
    const set = (properties: Record<string, string>) =>
      must(
        s.editor.execute(pluginEdit([{ type: 'updateDevice', id: s.device, properties }]).command),
      );
    set({ remark: 'a', technicalData: 'b' });
    set({ remark: '' });
    const device = def(s.editor.getState().devices.get(s.device));
    expect(device.properties).toEqual({ technicalData: 'b' });
    expect(device.productCode).toBe('K1');
  });

  it('updateWire: Querschnitt in mm², Nummer gilt als von Hand', () => {
    compare(
      (s) => ({ type: 'updateWire', id: s.wire, number: '12', crossSection: 2.5, color: 'BU' }),
      (s) =>
        updateWires([s.wire], { attributes: { number: '12', crossSection: 2_500, color: 'BU' } }),
    );
    compare(
      (s) => ({ type: 'updateWire', id: s.wire, number: '', crossSection: null, color: null }),
      (s) => updateWires([s.wire], { attributes: { number: '', crossSection: null, color: null } }),
    );
  });

  it('updateText, updatePage, deleteObjects', () => {
    compare(
      (s) => ({ type: 'updateText', id: s.text, content: 'neu' }),
      (s) => updateObjects([{ id: s.text, patch: { content: 'neu' } }]),
    );
    compare(
      (s) => ({ type: 'updatePage', id: s.page, title: 'Neu' }),
      (s) => updatePage(s.page, { title: 'Neu' }),
    );
    compare(
      (s) => ({ type: 'deleteObjects', ids: [s.coil, s.text] }),
      (s) => deleteObjects([s.coil, s.text]),
    );
  });

  it('createPage und createText mit $ref: nächste freie Nummer, gleiche Struktur, IDs zurück', () => {
    const s = scene();
    must(s.editor.execute(createPage({ number: 2, kind: 'overview' })));
    const edit = pluginEdit([
      { type: 'createPage', ref: 'neu', afterPageId: s.page, title: 'Zusatz' },
      { type: 'createPage', ref: 'zweite', afterPageId: s.page, kind: 'fluid', title: 'Fluid' },
      { type: 'createText', pageId: '$neu', position: { x: 100.4, y: 200 }, content: 'A' },
      { type: 'createText', pageId: '$neu', position: { x: 0, y: 0 }, content: 'B', height: 500 },
      { type: 'updatePage', id: '$neu', title: 'Zusatz 2' },
    ]);
    must(s.editor.execute(edit.command));
    const state = s.editor.getState();
    const first = def(state.pages.get(def(edit.created()['neu'])));
    const second = def(state.pages.get(def(edit.created()['zweite'])));
    const origin = def(state.pages.get(s.page));
    expect(first).toEqual({ ...origin, id: first.id, number: 3, title: 'Zusatz 2' });
    expect([second.number, second.kind]).toEqual([4, 'fluid']);
    const texts = state.getPageObjectIds(first.id).map((id) => def(state.pageObjects.get(id)));
    expect(texts).toMatchObject([
      { content: 'A', height: state.settings.defaultTextHeight, position: { x: 100, y: 200 } },
      { content: 'B', height: 500 },
    ]);
    expect(def(texts[0]).z).toBeLessThan(def(texts[1]).z);
  });

  it('ist ein Undo-Schritt mit der Beschriftung; Undo stellt den Zustand bytegleich her', () => {
    const s = scene();
    const before = canon(s.editor.getState());
    const edit = pluginEdit(
      [
        { type: 'updateDevice', id: s.device, description: 'x' },
        { type: 'createPage', ref: 'p', afterPageId: s.page, title: 't' },
        { type: 'createText', pageId: '$p', position: { x: 0, y: 0 }, content: 'y' },
        { type: 'deleteObjects', ids: [s.coil] },
      ],
      'Funktionstexte eintragen',
    );
    must(s.editor.execute(edit.command));
    expect(s.editor.undoLabelKey()).toBe('Funktionstexte eintragen');
    must(s.editor.undo());
    expect(canon(s.editor.getState())).toBe(before);
  });

  it('Fehler im letzten von 100 Schritten: nichts geändert, Schritt genannt', () => {
    const s = scene();
    const before = s.editor.getState();
    const operations: object[] = Array.from({ length: 99 }, (_, i) => ({
      type: 'createText',
      pageId: s.page,
      position: { x: 0, y: i * 100 },
      content: 'x',
    }));
    operations.push({ type: 'updateText', id: s.wire, content: 'falsche Art' });
    const edit = pluginEdit(operations);
    const result = s.editor.execute(edit.command);
    expect(result).toMatchObject({
      ok: false,
      error: { params: { reason: 'wrongObjectKind', operation: 99 } },
    });
    expect(s.editor.getState()).toBe(before);
    expect(edit.created()).toEqual({});
  });

  it('spätere Schritte sehen frühere: Kennzeichen frei geworden, doppeltes Kennzeichen, gelöschtes Objekt', () => {
    const s = scene();
    const run = (operations: object[]) => s.editor.execute(pluginEdit(operations).command);
    must(run([{ type: 'createPage', ref: 'p', afterPageId: s.page, title: '' }]));
    expect(
      run([
        { type: 'deleteObjects', ids: [s.text] },
        { type: 'updateText', id: s.text, content: 'x' },
      ]),
    ).toMatchObject({ ok: false, error: { params: { reason: 'unknownObject', operation: 1 } } });

    const two = scene();
    must(
      two.editor.execute({
        labelKey: 't',
        prepare: ({ generateId }) => ({
          ok: true,
          value: {
            changes: [
              {
                kind: 'device',
                id: '00000000-0000-4000-8000-000000000001',
                before: null,
                after: {
                  id: '00000000-0000-4000-8000-000000000001',
                  functionNodeId: null,
                  locationNodeId: null,
                  productCode: 'K2',
                  description: generateId().slice(0, 0),
                  properties: {},
                },
              },
            ],
          },
        }),
      }),
    );
    const other = '00000000-0000-4000-8000-000000000001';
    const rename = (id: string, productCode: string) => ({ type: 'updateDevice', id, productCode });
    expect(two.editor.execute(pluginEdit([rename(two.device, 'K2')]).command)).toMatchObject({
      ok: false,
      error: { params: { reason: 'duplicateDesignation' } },
    });
    must(
      two.editor.execute(
        pluginEdit([rename(other, 'K3'), rename(two.device, 'K2'), rename(other, 'K1')]).command,
      ),
    );
    expect(two.editor.getState().devices.get(two.device)?.productCode).toBe('K2');
  });

  it('gesperrte Revision lehnt ab', () => {
    const s = scene();
    must(
      s.editor.execute(
        revisionCommands.openRevision({
          label: 'A',
          description: '',
          createdOn: '2026-12-23',
          createdBy: 'x',
        }),
      ),
    );
    const id = def(s.editor.getState().getRevisionIds().at(-1));
    const revision = def(s.editor.getState().revisions.get(id));
    const context = { state: s.editor.getState(), generateId: () => id };
    const changeSet = must(
      pluginEdit([{ type: 'updateText', id: s.text, content: 'x' }]).command.prepare(context),
    );
    for (const status of ['checked', 'released'] as const) {
      const locked = {
        ...context.state,
        getRevisionIds: () => [id],
        revisions: new Map([[id, { ...revision, status }]]),
      };
      expect(checkEditAllowed(locked, changeSet).ok).toBe(false);
    }
    expect(checkEditAllowed(context.state, changeSet).ok).toBe(true);
  });
});
