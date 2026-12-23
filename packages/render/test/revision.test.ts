/** Schriftfeld mit Änderungsliste (M10 T7): Werte erscheinen auf Schaltplan- und Berichtsseiten. */
import { describe, expect, it } from 'vitest';
import {
  buildRevisionTitleBlockDefinition,
  createDocumentState,
  DefaultReportSettings,
  type DocumentState,
  type PageDisplayList,
  type Revision,
} from '@ecad/core';
import { buildEmptySnapshot } from '@ecad/core/test-support';
import { buildPageDisplayList, buildReportPageDisplayList } from '../src/index';

const pageId = '00000000-0000-4000-8000-00000000d001';
const templateId = '00000000-0000-4000-8000-00000000d002';

function state(): DocumentState {
  const base = buildEmptySnapshot({ sessionId: 'render-revision' });
  const revision: Revision = {
    id: '00000000-0000-4000-8000-00000000d003',
    label: 'B',
    sortIndex: 0,
    status: 'released',
    description: 'Umbau',
    createdBy: 'A. Beispiel',
    createdOn: '2026-12-20',
    checkedBy: '',
    checkedOn: '',
    releasedBy: 'C. Vorlage',
    releasedOn: '2026-12-23',
    pages: [{ pageId, designation: '/1', title: '', change: 'changed', note: 'Notiz' }],
    stateChecksum: 'a'.repeat(64),
  };
  const definition = buildRevisionTitleBlockDefinition();
  const result = createDocumentState({
    ...base,
    titleBlockTemplates: [
      ...base.titleBlockTemplates,
      {
        id: templateId,
        name: 'Liste',
        builtinKey: null,
        definition: {
          ...definition,
          titleBlock: {
            ...definition.titleBlock,
            fields: [
              ...definition.titleBlock.fields,
              {
                key: 'status',
                source: 'revision.status',
                position: { x: 0, y: 0 },
                height: 250,
                hAlign: 'left',
                vAlign: 'top',
                font: 'standard',
                maxWidth: null,
              },
            ],
          },
        },
      },
    ],
    pages: [
      {
        id: pageId,
        kind: 'schematic',
        functionNodeId: null,
        locationNodeId: null,
        number: 1,
        title: '',
        format: 'A3',
        orientation: 'landscape',
        templateId,
        gridSize: null,
        fieldValues: {},
      },
    ],
    revisions: [revision],
  });
  if (!result.ok) throw new Error(result.error.detail);
  return result.value;
}

const projectInfo = {
  projectId: 'p',
  name: '',
  description: '',
  createdAt: '',
  modifiedAt: '',
  createdWithAppVersion: '',
};
const texts = (list: PageDisplayList): string[] =>
  list.items.flatMap((i) => i.commands.flatMap((c) => (c.op === 'text' ? [c.text] : [])));

describe('Schriftfeld mit Änderungsliste', () => {
  it('Schaltplanseite: Zeile, Spaltenköpfe und Status in Projektsprache', () => {
    const list = buildPageDisplayList(pageId, {
      state: state(),
      projectInfo,
      translate: (key) => key,
      language: 'en',
      purpose: 'print',
    });
    expect(texts(list)).toEqual(
      expect.arrayContaining([
        'Index',
        'Datum',
        'Änderung',
        'Name',
        'B',
        '23.12.2026',
        'Notiz',
        'A. Beispiel',
        'freigegeben',
      ]),
    );
  });

  it('Berichtsseite: Änderungsliste zeigt die Revisionen des Projekts, in Berichtssprache', () => {
    const list = buildReportPageDisplayList(
      {
        reportKind: 'revisionList',
        index: 1,
        count: 1,
        format: DefaultReportSettings.pageFormat,
        orientation: DefaultReportSettings.orientation,
        templateId,
        title: 'Revision list',
        designation: 'REV/1',
        functionNodeId: null,
        locationNodeId: null,
        graphics: [],
      },
      { state: state(), projectInfo, language: 'en', translate: (key) => key },
    );
    // Eine Berichtsseite hat keine eigene Seitenzeile: Anlass der Revision statt Seitennotiz.
    expect(texts(list)).toEqual(
      expect.arrayContaining(['released', 'B', '2026-12-23', 'Umbau', 'A. Beispiel']),
    );
    expect(texts(list)).not.toContain('Notiz');
  });
});
