import { describe, expect, it } from 'vitest';
import type {
  DeviceTreeOptions,
  DocumentEditor,
  EntityId,
  PropertySheet,
  PropertyTarget,
} from '../src/index';
import {
  buildDeviceTree,
  buildPropertySheet,
  createPropertyEditCommand,
  createObjects,
  createStateDesignationFormatter,
  formatPageDesignation,
  getDeviceRepresentations,
  getOrderedPages,
  placeSymbol,
  structureChain,
  updateLayer,
  BuiltinIds,
} from '../src/index';
import { testSymbols } from '../src/test-support/index';
import { def, must } from './helpers';
import {
  UNKNOWN_ID,
  deviceByCode,
  emptyEditor,
  expectInvalid,
  goldenEditor,
  place,
  roundtrip,
  symbolInstances,
} from './m2helpers';

const stroke = { color: null, width: null, lineType: null } as const;

function sheetOf(editor: DocumentEditor, target: PropertyTarget): PropertySheet {
  const state = editor.getState();
  return buildPropertySheet(state, target, {
    formatDesignation: createStateDesignationFormatter(state),
  });
}

function keysOf(sheet: PropertySheet): string[] {
  return sheet.groups.flatMap((g) => g.fields.map((f) => f.key));
}

function withObjects() {
  const editor = goldenEditor('insp');
  const page = def([...editor.getState().pages.values()][0]);
  const known = new Set(editor.getState().pageObjects.keys());
  must(
    editor.execute(
      createObjects([
        {
          kind: 'line',
          pageId: page.id,
          start: { x: 100, y: 200 },
          end: { x: 300, y: 400 },
          stroke,
        },
        {
          kind: 'polyline',
          pageId: page.id,
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 100 },
          ],
          closed: true,
          stroke,
          fill: '#00ff00',
        },
        {
          kind: 'rectangle',
          pageId: page.id,
          origin: { x: 10, y: 20 },
          width: 300,
          height: 200,
          stroke,
          fill: null,
        },
        {
          kind: 'circle',
          pageId: page.id,
          center: { x: 500, y: 500 },
          radius: 250,
          stroke,
          fill: null,
        },
        {
          kind: 'arc',
          pageId: page.id,
          center: { x: 600, y: 600 },
          radius: 250,
          startAngle: 10_000,
          sweepAngle: 90_000,
          stroke,
        },
        {
          kind: 'text',
          pageId: page.id,
          position: { x: 700, y: 700 },
          content: 'Hallo',
          height: 350,
          rotation: 0,
          hAlign: 'left',
          vAlign: 'baseline',
          font: 'standard',
          color: null,
        },
        {
          kind: 'dimension',
          pageId: page.id,
          start: { x: 0, y: 0 },
          end: { x: 1000, y: 0 },
          orientation: 'aligned',
          offset: 300,
          decimals: 1,
          textOverride: null,
          textHeight: 350,
          stroke,
        },
      ]),
    ),
  );
  const ids = [...editor.getState().pageObjects.keys()].filter((id) => !known.has(id));
  const byKind = (kind: string): EntityId =>
    def(ids.find((id) => editor.getState().pageObjects.get(id)?.kind === kind));
  return { editor, page, ids, byKind };
}

describe('Eigenschaftenfenster: Sheets je Zielart', () => {
  it('Snapshots je Objektart, Betriebsmittel und Seite', () => {
    const { editor, page, byKind } = withObjects();
    const sheets: Record<string, PropertySheet> = {};
    for (const kind of ['line', 'polyline', 'rectangle', 'circle', 'arc', 'text', 'dimension']) {
      sheets[kind] = sheetOf(editor, { type: 'objects', ids: [byKind(kind)] });
    }
    const state = editor.getState();
    const k1 = deviceByCode(state, 'K1');
    const coil = def(symbolInstances(state).find((i) => i.deviceId === k1.id && i.role === 'main'));
    sheets['symbol'] = sheetOf(editor, { type: 'objects', ids: [coil.id] });
    sheets['device'] = sheetOf(editor, { type: 'device', id: k1.id });
    sheets['page'] = sheetOf(editor, { type: 'page', id: page.id });
    expect(sheets).toMatchSnapshot();
  });

  it('Mehrfachauswahl Linie + Kreis zeigt nur gemeinsame Felder, abweichende Werte als mixed', () => {
    const { editor, byKind } = withObjects();
    const sheet = sheetOf(editor, { type: 'objects', ids: [byKind('line'), byKind('circle')] });
    expect(keysOf(sheet)).toEqual([
      'object.layerId',
      'style.stroke.color',
      'style.stroke.width',
      'style.stroke.lineType',
    ]);
    expect(sheet.count).toBe(2);
    expect(sheet.titleKey).toBe('inspector.title.mixed');
    const two = sheetOf(editor, {
      type: 'objects',
      ids: [byKind('rectangle'), byKind('circle')],
    });
    const radius = two.groups.flatMap((g) => g.fields).find((f) => f.key === 'geometry.radius');
    expect(radius).toBeUndefined();
    const fill = two.groups.flatMap((g) => g.fields).find((f) => f.key === 'style.fill');
    expect(fill?.value).toBe(null);
  });

  it('Mehrere Symbolinstanzen: Gerätegruppe nur bei gleichem Betriebsmittel; mixed bei Drehung', () => {
    const editor = goldenEditor('multi');
    const state = editor.getState();
    const k1 = deviceByCode(state, 'K1');
    const k1Inst = symbolInstances(state).filter((i) => i.deviceId === k1.id);
    const same = sheetOf(editor, { type: 'objects', ids: k1Inst.map((i) => i.id) });
    expect(keysOf(same)).toContain('device.designation');
    const rot = same.groups.flatMap((g) => g.fields).find((f) => f.key === 'symbol.rotation');
    expect(rot?.value).toEqual({ mixed: true });
    const k2 = deviceByCode(state, 'K2');
    const other = symbolInstances(state).find((i) => i.deviceId === k2.id);
    const diff = sheetOf(editor, { type: 'objects', ids: [def(k1Inst[0]).id, def(other).id] });
    expect(keysOf(diff)).not.toContain('device.designation');
    expect(keysOf(diff)).toContain('device.description');
    expect(sheetOf(editor, { type: 'objects', ids: [UNKNOWN_ID] }).groups).toHaveLength(0);
    expect(sheetOf(editor, { type: 'device', id: UNKNOWN_ID }).groups).toHaveLength(0);
  });

  it('Bearbeiten: Kennzeichen -K5, Drehung, gespiegelt, Anschlussname, Textsichtbarkeit (ein Undo-Schritt)', () => {
    const editor = goldenEditor('edit');
    const state = editor.getState();
    const k1 = deviceByCode(state, 'K1');
    const contact = def(
      symbolInstances(state).find((i) => i.deviceId === k1.id && i.role === 'secondary'),
    );
    const target: PropertyTarget = { type: 'objects', ids: [contact.id] };
    const cmd = must(
      createPropertyEditCommand(target, [
        { key: 'device.designation', value: '-K5' },
        { key: 'symbol.rotation', value: 180_000 },
        { key: 'symbol.mirrored', value: true },
        { key: 'symbol.connectionName.c1', value: '33' },
        { key: 'symbol.textVisible.designation', value: false },
        { key: 'device.description', value: 'Neu' },
        { key: 'device.property.technicalData', value: '24 V' },
      ]),
    );
    const depth = editor.canUndo();
    roundtrip(editor, cmd);
    expect(depth).toBe(false);
    const s = editor.getState();
    expect(s.devices.get(k1.id)).toMatchObject({
      productCode: 'K5',
      description: 'Neu',
      properties: { technicalData: '24 V' },
    });
    expect(s.pageObjects.get(contact.id)).toMatchObject({
      rotation: 180_000,
      mirrored: true,
      connectionNames: { c1: '33' },
      textPlacements: { designation: { offset: { x: 0, y: 0 }, visible: false } },
    });
    // zurück auf Standardwerte entfernt die Überschreibungen
    must(
      editor.execute(
        must(
          createPropertyEditCommand(target, [
            { key: 'symbol.connectionName.c1', value: '13' },
            { key: 'symbol.textVisible.designation', value: true },
          ]),
        ),
      ),
    );
    expect(editor.getState().pageObjects.get(contact.id)).toMatchObject({
      connectionNames: {},
      textPlacements: {},
    });
  });

  it('vorhandenes Kennzeichen → duplicateDesignation mit Verweis auf das andere Betriebsmittel', () => {
    const editor = goldenEditor('dup');
    const state = editor.getState();
    const k1 = deviceByCode(state, 'K1');
    const k2 = deviceByCode(state, 'K2');
    const cmd = must(
      createPropertyEditCommand({ type: 'device', id: k1.id }, [
        { key: 'device.designation', value: '-K2' },
      ]),
    );
    const r = editor.execute(cmd);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.params?.['reason']).toBe('duplicateDesignation');
      expect(r.error.params?.['deviceId']).toBe(k2.id);
    }
    // vollständige Schreibweise mit Struktur
    const full = must(
      createPropertyEditCommand({ type: 'device', id: k1.id }, [
        { key: 'device.designation', value: '=A1+S1-K9' },
      ]),
    );
    roundtrip(editor, full);
    expect(editor.getState().devices.get(k1.id)?.productCode).toBe('K9');
    // unbekannter Strukturknoten
    expectInvalid(
      editor,
      must(
        createPropertyEditCommand({ type: 'device', id: k1.id }, [
          { key: 'device.designation', value: '=Z9-K9' },
        ]),
      ),
      'unknownStructureNode',
    );
    expectInvalid(
      editor,
      must(
        createPropertyEditCommand({ type: 'device', id: k1.id }, [
          { key: 'device.designation', value: '-k 9' },
        ]),
      ),
      'invalidDesignation',
    );
  });

  it('Fehler beim Erzeugen: unbekannt, schreibgeschützt, Typ, nicht zutreffend', () => {
    const target: PropertyTarget = { type: 'objects', ids: [UNKNOWN_ID] };
    const reasonOf = (t: PropertyTarget, key: string, value: string | number | boolean | null) => {
      const r = createPropertyEditCommand(t, [{ key, value }]);
      expect(r.ok).toBe(false);
      return r.ok ? '' : (r.error.params?.['reason'] ?? '');
    };
    expect(reasonOf(target, 'nope', 1)).toBe('unknownField');
    expect(reasonOf(target, 'symbol.name', 'x')).toBe('readOnly');
    expect(reasonOf(target, 'geometry.start.x', 'x')).toBe('invalidValue');
    expect(reasonOf(target, 'style.stroke.lineType', 'wavy')).toBe('invalidValue');
    expect(reasonOf(target, 'object.layerId', null)).toBe('invalidValue');
    expect(reasonOf({ type: 'page', id: UNKNOWN_ID }, 'geometry.start.x', 1)).toBe('notApplicable');
    expect(reasonOf({ type: 'device', id: UNKNOWN_ID }, 'symbol.rotation', 0)).toBe(
      'notApplicable',
    );
  });

  it('Objekte bearbeiten: Geometrie, Stil, Layer; Fehlerfälle beim prepare', () => {
    const { editor, byKind, ids } = withObjects();
    const line = byKind('line');
    const circle = byKind('circle');
    roundtrip(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [line] }, [
          { key: 'geometry.start.x', value: 123.4 },
          { key: 'style.stroke.width', value: 50 },
          { key: 'style.stroke.lineType', value: 'dashed' },
        ]),
      ),
    );
    expect(editor.getState().pageObjects.get(line)).toMatchObject({
      start: { x: 123, y: 200 },
      stroke: { width: 50, lineType: 'dashed', color: null },
    });
    // nicht zutreffendes Feld für diese Objektart
    expectInvalid(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [circle] }, [
          { key: 'geometry.start.x', value: 1 },
        ]),
      ),
      'notApplicable',
    );
    // Text, Maß, Rechteck, Polylinie
    roundtrip(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [byKind('text')] }, [
          { key: 'text.content', value: 'Neu' },
          { key: 'text.rotation', value: 90_000 },
          { key: 'text.hAlign', value: 'center' },
        ]),
      ),
    );
    roundtrip(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [byKind('dimension')] }, [
          { key: 'dimension.textOverride', value: 'X' },
          { key: 'dimension.decimals', value: 2 },
        ]),
      ),
    );
    roundtrip(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [byKind('polyline')] }, [
          { key: 'geometry.closed', value: false },
        ]),
      ),
    );
    expectInvalid(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [ids[0] ?? ''] }, [
          { key: 'object.layerId', value: UNKNOWN_ID },
        ]),
      ),
      'unknownLayer',
    );
    expectInvalid(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [UNKNOWN_ID] }, [
          { key: 'geometry.start.x', value: 1 },
        ]),
      ),
      'unknownObject',
    );
    must(editor.execute(updateLayer(BuiltinIds.layers.graphics, { locked: true })));
    expectInvalid(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [line] }, [
          { key: 'geometry.start.x', value: 5 },
        ]),
      ),
      'layerLocked',
    );
  });

  it('Symbolrolle main über das Fenster ersetzt das bisherige Hauptsymbol; ungültige Drehung', () => {
    const editor = goldenEditor('role');
    const state = editor.getState();
    const k1 = deviceByCode(state, 'K1');
    const contact = def(
      symbolInstances(state).find((i) => i.deviceId === k1.id && i.role === 'secondary'),
    );
    roundtrip(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [contact.id] }, [
          { key: 'symbol.role', value: 'main' },
        ]),
      ),
    );
    expect(
      symbolInstances(editor.getState()).filter((i) => i.deviceId === k1.id && i.role === 'main'),
    ).toHaveLength(1);
    expectInvalid(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [contact.id] }, [
          { key: 'symbol.rotation', value: 45_000 },
        ]),
      ),
      'invalidRotation',
    );
  });

  it('Seite bearbeiten (M1-Felder)', () => {
    const editor = goldenEditor('page');
    const page = def([...editor.getState().pages.values()][0]);
    roundtrip(
      editor,
      must(
        createPropertyEditCommand({ type: 'page', id: page.id }, [
          { key: 'page.title', value: 'Neuer Titel' },
          { key: 'page.format', value: 'A4' },
          { key: 'page.gridSize', value: null },
          { key: 'page.locationNodeId', value: '' },
        ]),
      ),
    );
    expect(editor.getState().pages.get(page.id)).toMatchObject({
      title: 'Neuer Titel',
      format: 'A4',
      locationNodeId: null,
    });
  });
});

describe('Navigator', () => {
  const pageLabel = (editor: DocumentEditor) => (pageId: EntityId) => {
    const state = editor.getState();
    const page = def(state.pages.get(pageId));
    return formatPageDesignation(
      structureChain(state, page.functionNodeId).map((n) => n.code),
      structureChain(state, page.locationNodeId).map((n) => n.code),
      page.number,
      state.settings.designationStyle,
    );
  };
  function options(
    editor: DocumentEditor,
    patch: Partial<DeviceTreeOptions> = {},
  ): DeviceTreeOptions {
    return {
      grouping: 'structure',
      filter: '',
      language: 'de',
      formatDesignation: createStateDesignationFormatter(editor.getState()),
      formatPageLabel: pageLabel(editor),
      ...patch,
    };
  }

  it('Baum für das Golden-Gerätedokument (Snapshot)', () => {
    const editor = goldenEditor('nav');
    const tree = buildDeviceTree(editor.getState(), options(editor));
    expect(tree).toMatchSnapshot();
    const flat = buildDeviceTree(editor.getState(), options(editor, { grouping: 'flat' }));
    expect(flat.map((n) => (n.type === 'device' ? n.label : ''))).toEqual([
      '=A1+S1-K1',
      '=A1+S1-K2',
      '=A1+S1-M1',
      '=A1+S1-Q1',
    ]);
  });

  it('unplatziertes Betriebsmittel ist placed: false, K1 hat 3 Darstellungen in Seitenreihenfolge', () => {
    const editor = goldenEditor('nav2');
    const state = editor.getState();
    const tree = buildDeviceTree(state, options(editor, { grouping: 'flat' }));
    const dev = (code: string) =>
      def(tree.find((n) => n.type === 'device' && n.label.endsWith(`-${code}`)));
    const q1 = dev('Q1');
    expect(q1.type === 'device' && q1.placed).toBe(false);
    const k1 = dev('K1');
    // Seite.Pfad (M4, ADR 0025)
    expect(k1.type === 'device' && k1.representations.map((r) => r.pageLabel)).toEqual([
      '=A1+S1/1.1',
      '=A1+S1/2.1',
      '=A1+S1/2.2',
    ]);
    const orderedPages = getOrderedPages(state).map((p) => p.id);
    const reps = getDeviceRepresentations(state, deviceByCode(state, 'K1').id, {
      language: 'en',
      formatPageLabel: pageLabel(editor),
    });
    expect(reps.map((r) => orderedPages.indexOf(r.pageId))).toEqual([0, 1, 1]);
    expect(reps[0]?.role).toBe('main');
    expect(reps[0]?.symbolName).toBe('Testspule');
  });

  it('natürliche Sortierung (K2 vor K10), Filter und Gruppe ohne Zuordnung', () => {
    const { editor, page } = emptyEditor('nav3');
    for (const code of ['K10', 'K2', 'K1']) {
      must(
        editor.execute(
          placeSymbol(place(page.id, testSymbols.contactNO, { type: 'new', productCode: code })),
        ),
      );
    }
    const flat = buildDeviceTree(editor.getState(), options(editor, { grouping: 'flat' }));
    expect(flat.map((n) => (n.type === 'device' ? n.label : ''))).toEqual(['-K1', '-K2', '-K10']);
    const grouped = buildDeviceTree(editor.getState(), options(editor));
    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({ type: 'structure', id: null, label: 'ohne Zuordnung' });
    const filtered = buildDeviceTree(
      editor.getState(),
      options(editor, { grouping: 'flat', filter: 'k1' }),
    );
    expect(filtered.map((n) => (n.type === 'device' ? n.label : ''))).toEqual(['-K1', '-K10']);
    expect(
      buildDeviceTree(editor.getState(), options(editor, { filter: 'nichts', language: 'en' })),
    ).toEqual([]);
  });
});
