import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  articleCommandFactories as A,
  cableCommandFactories as C,
  copyTitleBlockTemplate,
  deleteDevices,
  deleteTitleBlockTemplate,
  reportDefinitionCommandFactories as R,
  terminalCommandFactories as T,
} from '../src/index';
import type { ArticleOwnerRef, DocumentEditor } from '../src/index';
import { articleData, articleEditor, goldenArticles, roundtrip } from './articlesHelpers';
import { def, must } from './helpers';

const ids = goldenArticles().ids;

function assignmentsOf(e: DocumentEditor, owner: ArticleOwnerRef): number {
  return e.getState().getAssignmentIds(owner).length;
}

describe('Lösch-Kaskaden (ADR 0035)', () => {
  it('Betriebsmittel löschen entfernt seine Zuordnungen im selben ChangeSet', () => {
    const e = articleEditor();
    const owner = { kind: 'device' as const, id: def(ids.devices['P1']) };
    expect(assignmentsOf(e, owner)).toBe(3);
    const cs = roundtrip(e, deleteDevices([owner.id]));
    expect(cs.changes.filter((c) => c.kind === 'articleAssignment')).toHaveLength(3);
    expect(assignmentsOf(e, owner)).toBe(0);
    // Projektartikel bleiben bestehen
    expect(e.getState().articles.has(def(ids.articles['BWS-LED-24']))).toBe(true);
  });
  it('Leiste löschen entfernt die Zuordnungen von Leiste, Einträgen und Brücken', () => {
    const e = articleEditor();
    const s = e.getState();
    const x3 = def(ids.devices['X3']);
    const before = s.articleAssignments.size;
    const stripId = def(s.getStripByDevice(x3)).id;
    const entryAssignments = s
      .getStripEntryIds(stripId)
      .reduce((n, id) => n + s.getAssignmentIds({ kind: 'stripEntry', id }).length, 0);
    const bridgeAssignments = s
      .getStripBridgeIds(stripId)
      .reduce((n, id) => n + s.getAssignmentIds({ kind: 'terminalBridge', id }).length, 0);
    expect(entryAssignments + bridgeAssignments).toBeGreaterThan(0);
    roundtrip(e, deleteDevices([x3]));
    expect(e.getState().articleAssignments.size).toBe(
      before - entryAssignments - bridgeAssignments,
    );
  });
  it('Einträge löschen entfernt ihre Zuordnungen; Brücke löschen ebenso', () => {
    const e = articleEditor();
    const s = e.getState();
    const withOwn = [...s.articleAssignments.values()].find((a) => a.owner.kind === 'stripEntry');
    const entryId = def(withOwn).owner.id;
    roundtrip(e, T.deleteEntries([entryId]));
    expect(e.getState().articleAssignments.has(def(withOwn).id)).toBe(false);
    const bridgeA = [...e.getState().articleAssignments.values()].find(
      (a) => a.owner.kind === 'terminalBridge',
    );
    const bridgeId = def(bridgeA).owner.id;
    roundtrip(e, T.deleteBridge(bridgeId));
    expect(e.getState().articleAssignments.has(def(bridgeA).id)).toBe(false);
  });
  it('Klemmentyp und Kabeltyp löschen entfernen ihre Zuordnungen', () => {
    const e = articleEditor();
    must(
      e.execute(
        T.createTerminalType({
          name: 'Nur Test',
          description: '',
          functionKind: 'terminal',
          levelCount: 1,
          ratedCrossSection: 2_500,
          width: null,
          color: null,
          requiresEndPlate: false,
        }),
      ),
    );
    const type = def(e.getState().findTerminalTypeByName('Nur Test'));
    must(
      e.execute(
        A.assignArticle({
          owners: [{ kind: 'terminalType', id: type.id }],
          article: articleData('TYP-1'),
          quantity: 1000,
        }),
      ),
    );
    roundtrip(e, T.deleteTerminalType(type.id));
    expect(assignmentsOf(e, { kind: 'terminalType', id: type.id })).toBe(0);

    must(
      e.execute(
        C.createCableType({
          name: 'Nur Test',
          description: '',
          cores: [{ designation: '1', color: 'BK', crossSection: 750, role: 'conductor' }],
          outerDiameter: null,
          voltageRating: '',
        }),
      ),
    );
    const ct = def(e.getState().findCableTypeByName('Nur Test'));
    must(
      e.execute(
        A.assignArticle({
          owners: [{ kind: 'cableType', id: ct.id }],
          article: articleData('KT-1', { unit: 'meter' }),
          quantity: 1000,
          quantityMode: 'perCableLength',
        }),
      ),
    );
    roundtrip(e, C.deleteCableType(ct.id));
    expect(assignmentsOf(e, { kind: 'cableType', id: ct.id })).toBe(0);
  });
  it('Kabel-Device löschen entfernt die eigenen Zuordnungen', () => {
    const e = articleEditor();
    const w = { kind: 'device' as const, id: def(ids.devices['W1']) };
    must(e.execute(A.assignArticle({ owners: [w], article: articleData('KD-1'), quantity: 1000 })));
    roundtrip(e, deleteDevices([w.id]));
    expect(assignmentsOf(e, w)).toBe(0);
  });
  it('Rahmenvorlage löschen setzt frameTemplateId der Definitionen auf null', () => {
    const e = articleEditor();
    must(e.execute(copyTitleBlockTemplate(BuiltinIds.defaultTitleBlockTemplate, 'Eigener Rahmen')));
    const frame = def(
      [...e.getState().titleBlockTemplates.values()].find((t) => t.name === 'Eigener Rahmen'),
    );
    must(
      e.execute(
        R.createDefinition({
          reportKind: 'billOfMaterials',
          section: 'back',
          title: '',
          templateId: null,
          filter: {},
          pageFormat: null,
          orientation: null,
          frameTemplateId: frame.id,
          designationPrefix: '',
        }),
      ),
    );
    const cs = roundtrip(e, deleteTitleBlockTemplate(frame.id));
    expect(cs.changes.some((c) => c.kind === 'reportDefinition')).toBe(true);
    expect([...e.getState().reportDefinitions.values()][0]?.frameTemplateId).toBeNull();
  });
});
