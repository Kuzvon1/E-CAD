/** Schriftfeldquellen `revision.*`, `page.revision.*`, `project.revision.*` (M10 T7, Abnahme 2). */
import { describe, expect, it } from 'vitest';
import type { DocumentState, Revision, RevisionPage } from '../../src/index';
import {
  addRevisionTitleBlockTemplate,
  buildRevisionTitleBlockDefinition,
  createDocumentState,
  defaultTitleBlockDefinition,
  resolveTitleBlockField,
} from '../../src/index';
import { createSequentialIdGenerator } from '../../src/test-support/index';
import { buildRevisionStands } from '../fixtures/m10/revision/stands';
import { def, must } from '../helpers';

const stands = buildRevisionStands();
const base = must(createDocumentState(stands.after));
const pages = [...stands.after.pages].sort((a, b) => a.number - b.number);
const p1 = def(pages[0]);
const p2 = def(pages[1]);

const gen = createSequentialIdGenerator('rev-field');
const listed = (pageId: string, note = ''): RevisionPage => ({
  pageId,
  designation: '',
  title: '',
  change: 'changed',
  note,
});
function revision(label: string, sortIndex: number, patch: Partial<Revision>): Revision {
  return {
    id: gen(),
    label,
    sortIndex,
    status: 'released',
    description: `Anlass ${label}`,
    createdBy: `E${label}`,
    createdOn: '2026-12-01',
    checkedBy: `P${label}`,
    checkedOn: '2026-12-02',
    releasedBy: `F${label}`,
    releasedOn: `2026-12-0${String(sortIndex + 3)}`,
    pages: [],
    stateChecksum: 'a'.repeat(64),
    ...patch,
  };
}
const a = revision('A', 0, { pages: [listed(p1.id), listed(p2.id)] });
const b = revision('B', 1, { pages: [listed(p1.id, 'Notiz Seite 1')] });
const c = revision('C', 2, {
  status: 'open',
  releasedBy: '',
  releasedOn: '',
  checkedBy: '',
  checkedOn: '',
  createdOn: '2026-12-20',
  stateChecksum: null,
});

function withRevisions(...revisions: Revision[]): DocumentState {
  return must(createDocumentState({ ...stands.after, revisions }));
}

function resolve(
  state: DocumentState,
  source: string,
  page = p1,
  extra: { translate?: (key: string) => string; textLanguage?: 'de' | 'en' } = {},
): string {
  return resolveTitleBlockField(source, {
    state,
    page,
    projectInfo: { name: '', description: '' },
    onWarning: (w) => {
      throw new Error(`unbekannt: ${w.source}`);
    },
    ...extra,
  });
}

const sources = [
  'revision.label',
  'revision.status',
  'revision.date',
  'page.revision.label',
  'page.revision.1.label',
  'project.revision.1.description',
  'project.revision.10.releasedBy',
];

describe('Schriftfeld: Revisionen', () => {
  it('ohne Revision sind alle Quellen leer und bekannt', () => {
    for (const source of sources) expect(resolve(base, source), source).toBe('');
  });

  it('in Arbeit: Index, Status, Anlagedatum', () => {
    const state = withRevisions(a, b, c);
    expect(resolve(state, 'revision.label')).toBe('C');
    expect(resolve(state, 'revision.status')).toBe('in Arbeit');
    expect(resolve(state, 'revision.date')).toBe('20.12.2026');
  });

  it('freigegeben: Freigabedatum; Englisch im Format JJJJ-MM-TT', () => {
    const state = withRevisions(a, b);
    expect(resolve(state, 'revision.label')).toBe('B');
    expect(resolve(state, 'revision.status')).toBe('freigegeben');
    expect(resolve(state, 'revision.date')).toBe('04.12.2026');
    expect(resolve(state, 'revision.status', p1, { textLanguage: 'en' })).toBe('released');
    expect(resolve(state, 'revision.date', p1, { textLanguage: 'en' })).toBe('2026-12-04');
  });

  it('Übersetzer mit Schlüssel revision.status.<status> geht vor; unbekannter Schlüssel nicht', () => {
    const state = withRevisions(a);
    const translate = (key: string): string => (key === 'revision.status.released' ? 'frei' : key);
    expect(resolve(state, 'revision.status', p1, { translate })).toBe('frei');
    expect(resolve(state, 'revision.status', p1, { translate: (key) => key })).toBe('freigegeben');
  });

  it('Seite ohne Änderung zeigt den letzten Index, der sie betraf', () => {
    const state = withRevisions(a, b, c);
    expect(resolve(state, 'page.revision.label', p1)).toBe('B');
    expect(resolve(state, 'page.revision.label', p2)).toBe('A');
    expect(resolve(state, 'page.revision.label', def(pages[2]))).toBe('');
  });

  it('Zeile 1 ist die neueste; Seitenzeilen mit Notiz statt Anlass; leere Zeilen leer', () => {
    const state = withRevisions(a, b, c);
    expect(resolve(state, 'project.revision.1.label')).toBe('C');
    expect(resolve(state, 'project.revision.2.description')).toBe('Anlass B');
    expect(resolve(state, 'project.revision.2.date')).toBe('04.12.2026');
    expect(resolve(state, 'project.revision.3.author')).toBe('EA');
    expect(resolve(state, 'project.revision.3.checkedBy')).toBe('PA');
    expect(resolve(state, 'project.revision.3.releasedBy')).toBe('FA');
    expect(resolve(state, 'project.revision.4.label')).toBe('');
    expect(resolve(state, 'page.revision.1.label', p1)).toBe('B');
    expect(resolve(state, 'page.revision.1.description', p1)).toBe('Notiz Seite 1');
    expect(resolve(state, 'page.revision.2.description', p1)).toBe('Anlass A');
    expect(resolve(state, 'page.revision.1.label', p2)).toBe('A');
    expect(resolve(state, 'page.revision.2.label', p2)).toBe('');
  });

  it('Zeilen 0 und 11 sowie unbekannte Spalten sind keine Quellen', () => {
    const state = withRevisions(a);
    for (const source of [
      'page.revision.0.label',
      'page.revision.11.label',
      'project.revision.1.pages',
      'project.revision.1.constructor',
    ]) {
      expect(() => resolve(state, source), source).toThrow('unbekannt');
    }
  });
});

describe('Vorlage „mit Änderungsliste“', () => {
  const definition = buildRevisionTitleBlockDefinition();
  const own = defaultTitleBlockDefinition.titleBlock;

  it('Standardvorlage darunter unverändert, drei Zeilen darüber', () => {
    const added = definition.titleBlock.height - own.height;
    expect(added).toBe(2_400);
    expect(definition.frame).toEqual(defaultTitleBlockDefinition.frame);
    const shifted = definition.titleBlock.fields.slice(0, own.fields.length);
    expect(shifted).toEqual(
      own.fields.map((f) => ({ ...f, position: { x: f.position.x, y: f.position.y + added } })),
    );
    expect(definition.titleBlock.fields.slice(own.fields.length).map((f) => f.source)).toEqual(
      [1, 2, 3].flatMap((n) =>
        ['label', 'date', 'description', 'author'].map(
          (col) => `page.revision.${String(n)}.${col}`,
        ),
      ),
    );
    const keys = definition.titleBlock.fields.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('Befehl legt eine eigene Vorlage an, die das Modell annimmt', () => {
    const result = addRevisionTitleBlockTemplate('Mit Änderungsliste').prepare({
      state: base,
      generateId: createSequentialIdGenerator('rev-tpl'),
    });
    const change = def(must(result).changes[0]);
    expect(change.kind).toBe('titleBlockTemplate');
    expect(change.after).toMatchObject({
      name: 'Mit Änderungsliste',
      builtinKey: null,
      definition,
    });
  });
});
