import { describe, expect, it } from 'vitest';
import {
  computeConnections,
  computeConnectivity,
  createDocumentState,
  createPage,
  queryPluginRecords,
  resolveArticleUsages,
  type DocumentState,
  type PluginRecordKind,
} from '../../src/index';
import {
  buildGoldenArticleDocument,
  buildGoldenTerminalCableDocument,
} from '../../src/test-support/index';
import { def, must } from '../helpers';
import { scene } from './helpers';

const all = <K extends PluginRecordKind>(state: DocumentState, kind: K) =>
  queryPluginRecords(state, kind, { offset: 0, limit: 20_000, revision: 7 });

describe('queryPluginRecords', () => {
  it('Seite: Kennzeichnung, Art, Titel und übergebene Revision', () => {
    const s = scene();
    expect(all(s.editor.getState(), 'page')).toEqual({
      revision: 7,
      total: 1,
      records: [{ id: s.page, designation: '/1', kind: 'schematic', title: 'Steuerung' }],
    });
  });

  it('Betriebsmittel: Funktionsart der Hauptdarstellung, Seiten, Kopie der Eigenschaften', () => {
    const s = scene();
    const state = s.editor.getState();
    const [record] = all(state, 'device').records;
    expect(record).toEqual({
      id: s.device,
      designation: '-K1',
      productCode: 'K1',
      description: '',
      properties: {},
      functionKind: 'contactorCoil',
      pageIds: [s.page],
      articles: [],
    });
    expect(def(record).properties).not.toBe(state.devices.get(s.device)?.properties);
  });

  it('Leitung, Text und Verbindung', () => {
    const s = scene();
    const state = s.editor.getState();
    const net = computeConnectivity(state).netOfObject(s.wire)?.name;
    expect(all(state, 'wire').records).toEqual([
      {
        id: s.wire,
        pageId: s.page,
        electrical: true,
        number: '7',
        crossSection: 1.5,
        color: 'BK',
        net,
      },
    ]);
    expect(net).toBe('L1');
    expect(all(state, 'text').records).toEqual([
      { id: s.text, pageId: s.page, content: 'Hinweis', position: { x: 1_000, y: 1_000 } },
    ]);
    expect(all(state, 'connection').records).toEqual([
      {
        from: '-K1:A1',
        to: 'L1',
        number: '7',
        crossSection: 1.5,
        color: 'BK',
        cableCore: '',
        wireIds: [s.wire],
      },
    ]);
  });

  it('Linien nicht elektrischer Seiten: electrical false, kein Netz, keine Verbindung', () => {
    const s = scene();
    must(s.editor.execute(createPage({ kind: 'fluid' })));
    const state = s.editor.getState();
    expect(all(state, 'page').records.map((p) => p.kind)).toEqual(['schematic', 'fluid']);
    expect(all(state, 'connection').total).toBe(1);
  });

  it('Klemmen und Kabel: Klemmenreferenzen und `Kabel:Ader` wie im Modell abgeleitet', () => {
    const state = must(createDocumentState(buildGoldenTerminalCableDocument()));
    const connections = all(state, 'connection');
    expect(connections.total).toBe(
      computeConnections(state, computeConnectivity(state)).connections.length,
    );
    const cores = connections.records.map((c) => c.cableCore).filter((c) => c !== '');
    expect(cores.length).toBeGreaterThan(0);
    for (const core of cores) expect(core).toMatch(/-W\d+:.+$/);
    expect(connections.records.some((c) => /-X\d+:/.test(c.from + c.to))).toBe(true);
  });

  it('Artikel je Betriebsmittel, Menge in Einheiten, gleich der Artikelauflösung', () => {
    const state = must(createDocumentState(buildGoldenArticleDocument()));
    const sum = resolveArticleUsages(state).usages.reduce((n, u) => n + u.quantity, 0);
    const records = all(state, 'device').records;
    const listed = records.flatMap((d) => d.articles).reduce((n, a) => n + a.quantity, 0);
    expect(sum).toBeGreaterThan(0);
    expect(listed).toBeCloseTo(sum / 1_000, 6);
  });

  it('blättert mit offset und limit bei gleicher Gesamtzahl', () => {
    const state = must(createDocumentState(buildGoldenTerminalCableDocument()));
    for (const kind of ['page', 'device', 'wire', 'text', 'connection'] as const) {
      const full = all(state, kind);
      const part = queryPluginRecords(state, kind, { offset: 1, limit: 2, revision: 0 });
      expect(part.total).toBe(full.total);
      expect(part.records).toEqual(full.records.slice(1, 3));
    }
  });
});
