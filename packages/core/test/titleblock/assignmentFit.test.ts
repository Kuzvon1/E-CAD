/** M15 T6: Zuweisung, Berichtsformat und Import lehnen eine Vorlage ab, die auf ein benutztes Blatt nicht passt. */
import { describe, expect, it } from 'vitest';
import {
  addTitleBlockTemplate,
  createDocumentEditor,
  createDocumentState,
  reportDefinitionCommandFactories,
  templateDraftOperations as ops,
  updateSettings,
  type Command,
  type DocumentEditor,
  type TitleBlockDefinition,
} from '../../src/index';
import { defaultTitleBlockDefinition } from '../../src/model/defaultTitleBlock';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import { must } from '../helpers';

/** 250 mm breit: passt auf A3 quer, nicht auf A4 hoch. */
const wide: TitleBlockDefinition = ops.setSize(defaultTitleBlockDefinition, 25_000, 3_000);

function setup(): { editor: DocumentEditor; templateId: string } {
  const editor = createDocumentEditor(
    must(createDocumentState(buildGoldenCrossReferenceDocument())),
    { generateId: createSequentialIdGenerator('fit'), now: () => 0 },
  );
  // Berichte auf A3 quer: der Import gelingt, solange keine Seite kleiner ist.
  const { reports } = editor.getState().settings;
  must(
    editor.execute(
      updateSettings({ reports: { ...reports, pageFormat: 'A3', orientation: 'landscape' } }),
    ),
  );
  const added = must(editor.execute(addTitleBlockTemplate('Breit', wide)));
  return { editor, templateId: added.changes[0]?.id ?? '' };
}

const reasonOf = (editor: DocumentEditor, command: Command) => {
  const result = editor.execute(command);
  return result.ok ? 'ok' : result.error.params;
};

const rejected = { reason: 'templateDoesNotFit', format: 'A4', orientation: 'portrait' };

describe('Passprüfung vor der Zuweisung', () => {
  it('Berichtsformat: Wechsel auf ein zu kleines Blatt wird abgelehnt', () => {
    const { editor, templateId } = setup();
    const { reports } = editor.getState().settings;
    must(editor.execute(updateSettings({ reports: { ...reports, templateId } })));
    const small = { ...editor.getState().settings.reports, pageFormat: 'A4' as const };
    expect(
      reasonOf(editor, updateSettings({ reports: { ...small, orientation: 'portrait' } })),
    ).toMatchObject(rejected);
  });

  it('Berichtsvorlage und Vorgabe: zu große Vorlage wird bei A4-Berichten abgelehnt', () => {
    const { editor, templateId } = setup();
    const { reports } = editor.getState().settings;
    must(
      editor.execute(
        updateSettings({ reports: { ...reports, pageFormat: 'A4', orientation: 'portrait' } }),
      ),
    );
    const now = editor.getState().settings.reports;
    expect(reasonOf(editor, updateSettings({ reports: { ...now, templateId } }))).toMatchObject(
      rejected,
    );
    expect(reasonOf(editor, updateSettings({ defaultTemplateId: templateId }))).toMatchObject(
      rejected,
    );
    expect(reasonOf(editor, addTitleBlockTemplate('Noch eine', wide))).toMatchObject(rejected);
  });

  it('Berichtsdefinition mit eigener Vorlage auf A4 hoch wird abgelehnt', () => {
    const { editor, templateId } = setup();
    const input = {
      reportKind: 'deviceList',
      section: 'back',
      title: '',
      designationPrefix: '',
      templateId: null,
      frameTemplateId: templateId,
      pageFormat: 'A4',
      orientation: 'portrait',
    } as unknown as Parameters<typeof reportDefinitionCommandFactories.createDefinition>[0];
    expect(
      reasonOf(editor, reportDefinitionCommandFactories.createDefinition(input)),
    ).toMatchObject(rejected);
  });

  it('andere Änderungen der Einstellungen bleiben frei', () => {
    const { editor } = setup();
    expect(reasonOf(editor, updateSettings({ defaultTemplateId: null }))).toBe('ok');
  });
});
