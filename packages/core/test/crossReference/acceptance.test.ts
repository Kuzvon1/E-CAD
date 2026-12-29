import { describe, expect, it } from 'vitest';
import {
  assignDevice,
  copyToClipboard,
  deleteObjects,
  moveObjects,
  pasteObjects,
  updateConnector,
  updatePage,
  updateSettings,
  DefaultCrossReferenceSettings,
} from '../../src/index';
import { def, must } from '../helpers';
import {
  createHarness,
  deviceByCode,
  expectEngineMatchesFull,
  instanceByKey,
  mirrorTexts,
  pageByNumber,
  targetTexts,
} from './xrefHelpers';

const K = {
  coil: 'test.xref.coil',
  main3: 'test.xref.contact.main3',
  no: 'test.xref.contact.no',
  nc: 'test.xref.contact.nc',
  co: 'test.xref.contact.co',
  button: 'test.xref.pushbutton',
  lamp: 'test.xref.lamp',
};

/** Pfadbreite der Standardvorlage auf A3 quer (Pfadmitten 4,8 mm Raster im Golden-Dokument). */
const PathStep = 4_800;

function setup() {
  const h = createHarness();
  const s = h.state();
  const ids = {
    coil: instanceByKey(s, K.coil, 3).id,
    no5: instanceByKey(s, K.no, 5).id,
    nc7: instanceByKey(s, K.nc, 7).id,
    co: instanceByKey(s, K.co, 1, 'A2').id,
    main3: instanceByKey(s, K.main3, 3).id,
    k2no: instanceByKey(s, K.no, 7).id,
    button: instanceByKey(s, K.button, 3).id,
    lamp: instanceByKey(s, K.lamp, 5).id,
  };
  return { h, ids };
}

describe('ROADMAP-Abnahme M4: Spule Seite 3, Kontakte Seite 5/7 (T3-1)', () => {
  it('Ausgangslage: Kontaktspiegel und Querverweise', () => {
    const { h, ids } = setup();
    const m = h.model();
    expect(mirrorTexts(m.getObjectReferences(ids.coil))).toEqual({
      mainNo: ['1 2 /3.1', '3 4 /3.1', '5 6 /3.1'],
      mainNc: [],
      auxNo: ['13 14 /5.3', '31 34 =A2/1.2'],
      auxNc: ['21 22 /7.1', '31 32 =A2/1.2'],
    });
    expect(targetTexts(m.getObjectReferences(ids.no5))).toEqual(['/3.2']);
    expect(targetTexts(m.getObjectReferences(ids.nc7))).toEqual(['/3.2']);
    expect(targetTexts(m.getObjectReferences(ids.co))).toEqual(['=A1/3.2']);
    expect(targetTexts(m.getObjectReferences(ids.main3))).toEqual(['/3.2']);
    // Leuchtdrucktaster: Leuchte (ohne Pole) als Zieltext am Taster, Taster an der Leuchte.
    expect(targetTexts(m.getObjectReferences(ids.button))).toEqual(['/5.4']);
    expect(m.getObjectReferences(ids.button)?.contactMirror).toBeNull();
    expect(targetTexts(m.getObjectReferences(ids.lamp))).toEqual(['/3.4']);
    // -K2 ohne Spule: Kontakt zeigt nichts.
    expect(m.getObjectReferences(ids.k2no)).toBeNull();
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('a. Kontakt Seite 5 von Pfad 3 nach Pfad 6: Spule zeigt /5.6, geändert nur Spule und Kontakt', () => {
    const { h, ids } = setup();
    h.mark();
    must(h.editor.execute(moveObjects([ids.no5], 3 * PathStep, 0)));
    const u = h.since();
    expect(u.all).toBe(false);
    expect([...u.changedObjectIds].sort()).toEqual([ids.coil, ids.no5].sort());
    expect(mirrorTexts(h.model().getObjectReferences(ids.coil))?.auxNo).toEqual([
      '13 14 /5.6',
      '31 34 =A2/1.2',
    ]);
    expect(targetTexts(h.model().getObjectReferences(ids.no5))).toEqual(['/3.2']);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('b. Kontakt Seite 7 löschen, Undo, Redo', () => {
    const { h, ids } = setup();
    const nc = () => mirrorTexts(h.model().getObjectReferences(ids.coil))?.auxNc;
    h.mark();
    must(h.editor.execute(deleteObjects([ids.nc7])));
    expect(nc()).toEqual(['31 32 =A2/1.2']);
    expect(h.since().changedObjectIds.has(ids.coil)).toBe(true);
    expect(h.model().getObjectReferences(ids.nc7)).toBeNull();
    expect(expectEngineMatchesFull(h)).toBe(true);
    must(h.editor.undo());
    expect(nc()).toEqual(['21 22 /7.1', '31 32 =A2/1.2']);
    expect(targetTexts(h.model().getObjectReferences(ids.nc7))).toEqual(['/3.2']);
    expect(expectEngineMatchesFull(h)).toBe(true);
    must(h.editor.redo());
    expect(nc()).toEqual(['31 32 =A2/1.2']);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('c. Spule nach Pfad 4: alle Kontakte zeigen /3.4', () => {
    const { h, ids } = setup();
    h.mark();
    must(h.editor.execute(moveObjects([ids.coil], 2 * PathStep, 0)));
    for (const id of [ids.no5, ids.nc7, ids.main3]) {
      expect(targetTexts(h.model().getObjectReferences(id))).toEqual(['/3.4']);
      expect(h.since().changedObjectIds.has(id)).toBe(true);
    }
    expect(targetTexts(h.model().getObjectReferences(ids.co))).toEqual(['=A1/3.4']);
    expect(h.since().changedObjectIds.has(ids.button)).toBe(false);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('d. Seite 5 in Seite 6 umnummerieren: all, Spule zeigt /6.3', () => {
    const { h, ids } = setup();
    must(h.editor.execute(updatePage(pageByNumber(h.state(), 5), { number: 6 })));
    expect(h.last().all).toBe(true);
    expect(h.last().changedObjectIds.size).toBe(0);
    expect(mirrorTexts(h.model().getObjectReferences(ids.coil))?.auxNo).toEqual([
      '13 14 /6.3',
      '31 34 =A2/1.2',
    ]);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('e. Kontakt einem anderen Betriebsmittel zuordnen: verschwindet bei -K1, erscheint bei -S1', () => {
    const { h, ids } = setup();
    h.mark();
    const s1 = deviceByCode(h.state(), 'S1');
    must(h.editor.execute(assignDevice([ids.no5], { type: 'existing', deviceId: s1 })));
    expect(mirrorTexts(h.model().getObjectReferences(ids.coil))?.auxNo).toEqual(['31 34 =A2/1.2']);
    // -S1 trägt selbst 13/14, der neue Schließer zählt weiter (ADR 0081)
    expect(mirrorTexts(h.model().getObjectReferences(ids.button))?.auxNo).toEqual(['23 24 /5.3']);
    expect(targetTexts(h.model().getObjectReferences(ids.no5))).toEqual(['/3.4']);
    const changed = h.since().changedObjectIds;
    for (const id of [ids.coil, ids.button, ids.no5]) expect(changed.has(id)).toBe(true);
    expect(expectEngineMatchesFull(h)).toBe(true);
    must(h.editor.undo());
    expect(mirrorTexts(h.model().getObjectReferences(ids.coil))?.auxNo).toEqual([
      '13 14 /5.3',
      '31 34 =A2/1.2',
    ]);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('f. Seite 5 auf Vorlage mit 10 Spalten: Pfad neu berechnet', () => {
    const { h, ids } = setup();
    const page5 = pageByNumber(h.state(), 5);
    const page7 = def(h.state().pages.get(pageByNumber(h.state(), 7)));
    must(h.editor.execute(updatePage(page5, { templateId: page7.templateId })));
    expect(h.last().all).toBe(true);
    const layout = def(h.model().pathLayouts.get(page5));
    expect(layout.columns).toHaveLength(10);
    const label = def(h.model().getLocation(ids.no5)?.path).label;
    expect(label).not.toBe('3');
    expect(mirrorTexts(h.model().getObjectReferences(ids.coil))?.auxNo[0]).toBe(
      `13 14 /5.${label}`,
    );
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('g. Spule löschen: Kontakte zeigen nichts; Undo stellt her', () => {
    const { h, ids } = setup();
    h.mark();
    must(h.editor.execute(deleteObjects([ids.coil])));
    for (const id of [ids.no5, ids.nc7, ids.main3, ids.co]) {
      expect(h.model().getObjectReferences(id)).toBeNull();
      expect(h.since().changedObjectIds.has(id)).toBe(true);
    }
    expect(expectEngineMatchesFull(h)).toBe(true);
    must(h.editor.undo());
    expect(targetTexts(h.model().getObjectReferences(ids.no5))).toEqual(['/3.2']);
    expect(mirrorTexts(h.model().getObjectReferences(ids.coil))?.mainNo).toHaveLength(3);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('Ausschneiden/Einfügen auf eine andere Seite (Betriebsmittel behalten), Undo/Redo', () => {
    const { h, ids } = setup();
    const payload = copyToClipboard(h.state(), [ids.no5], 'p');
    const tx = must(h.editor.beginTransaction('commands.cut'));
    must(tx.execute(deleteObjects([ids.no5])));
    must(
      tx.execute(
        pasteObjects(payload, {
          targetPageId: pageByNumber(h.state(), 7),
          position: { x: 24_000, y: 12_000 },
          designation: 'keep',
          projectId: 'p',
        }),
      ),
    );
    must(tx.commit());
    const aux = mirrorTexts(h.model().getObjectReferences(ids.coil))?.auxNo ?? [];
    expect(aux.some((t) => t.startsWith('13 14 /7.'))).toBe(true);
    expect(expectEngineMatchesFull(h)).toBe(true);
    must(h.editor.undo());
    expect(mirrorTexts(h.model().getObjectReferences(ids.coil))?.auxNo[0]).toBe('13 14 /5.3');
    expect(expectEngineMatchesFull(h)).toBe(true);
    must(h.editor.redo());
    expect(expectEngineMatchesFull(h)).toBe(true);
  });
});

describe('Unterbrechungsstellen, Potenzialverbinder, Einstellungen (T3-2)', () => {
  function connectors(h: ReturnType<typeof createHarness>) {
    const s = h.state();
    const list = [...s.pageObjects.values()].filter(
      (o) => o.kind === 'continuation' || o.kind === 'potentialConnector',
    );
    const find = (kind: string, name: string | null, page: number) =>
      def(
        list.find(
          (o) =>
            o.kind === kind &&
            (name === null || (o.kind === 'continuation' && o.name === name)) &&
            s.pages.get(o.pageId)?.number === page,
        ),
      ).id;
    return {
      x1p3: find('continuation', 'X1', 3),
      x1p5: find('continuation', 'X1', 5),
      x2p3: find('continuation', 'X2', 3),
      x2p5: find('continuation', 'X2', 5),
      x2p7: find('continuation', 'X2', 7),
      l1p3: find('potentialConnector', null, 3),
      l1p5: find('potentialConnector', null, 5),
      l1p7: find('potentialConnector', null, 7),
    };
  }

  it('X1 gegenseitig, X2 je die zwei anderen, L1 vorheriger und nächster', () => {
    const h = createHarness();
    const c = connectors(h);
    const m = h.model();
    expect(targetTexts(m.getObjectReferences(c.x1p3))).toEqual(['/5.1']);
    expect(targetTexts(m.getObjectReferences(c.x1p5))).toEqual(['/3.7']);
    expect(targetTexts(m.getObjectReferences(c.x2p5))).toEqual(['/3.7', '/7.1']);
    expect(targetTexts(m.getObjectReferences(c.x2p3))).toHaveLength(2);
    expect(targetTexts(m.getObjectReferences(c.l1p5))).toEqual(['/3.5', '/7.6']);
    expect(targetTexts(m.getObjectReferences(c.l1p3))).toEqual(['/5.5']);
    expect(targetTexts(m.getObjectReferences(c.l1p7))).toEqual(['/5.5']);
  });

  it('Umbenennen wirkt auf alte und neue Gruppe', () => {
    const h = createHarness();
    const c = connectors(h);
    h.mark();
    must(h.editor.execute(updateConnector(c.x2p7, { name: 'X1' })));
    const m = h.model();
    expect(targetTexts(m.getObjectReferences(c.x1p3))).toEqual(['/5.1', '/7.1']);
    expect(targetTexts(m.getObjectReferences(c.x2p3))).toEqual(['/5.1']);
    expect(targetTexts(m.getObjectReferences(c.x2p5))).toEqual(['/3.7']);
    const changed = h.since().changedObjectIds;
    for (const id of [c.x1p3, c.x1p5, c.x2p3, c.x2p5, c.x2p7]) expect(changed.has(id)).toBe(true);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });

  it('Einstellungen off/list/maxTargetsPerText wirken', () => {
    const { h, ids } = setup();
    const c = connectors(h);
    const set = (patch: Partial<typeof DefaultCrossReferenceSettings>) =>
      must(
        h.editor.execute(
          updateSettings({ crossReferences: { ...h.state().settings.crossReferences, ...patch } }),
        ),
      );
    set({ contactMirror: 'list' });
    expect(h.last().all).toBe(true);
    const list = h.model().getObjectReferences(ids.coil);
    expect(list?.contactMirror).toBeNull();
    expect(targetTexts(list)).toEqual(['/3.1', '/5.3', '/7.1', '=A2/1.2']);
    set({ maxTargetsPerText: 2 });
    expect(targetTexts(h.model().getObjectReferences(ids.coil))).toEqual(['/3.1', '/5.3']);
    expect(h.model().getObjectReferences(ids.coil)?.overflow).toBe(2);
    set({ contactMirror: 'off' });
    expect(h.model().getObjectReferences(ids.coil)).toBeNull();
    set({ showMainOnSecondary: false, continuations: 'off', potentialConnectors: 'off' });
    expect(h.model().getObjectReferences(ids.no5)).toBeNull();
    expect(h.model().getObjectReferences(c.x1p3)).toBeNull();
    expect(h.model().getObjectReferences(c.l1p5)).toBeNull();
    set({ ...DefaultCrossReferenceSettings, contactMirrorConnectionNames: false });
    expect(mirrorTexts(h.model().getObjectReferences(ids.coil))?.mainNo).toEqual([
      '/3.1',
      '/3.1',
      '/3.1',
    ]);
    expect(expectEngineMatchesFull(h)).toBe(true);
  });
});
