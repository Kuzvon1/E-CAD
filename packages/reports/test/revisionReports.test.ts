/**
 * Revisionsliste und Revisionsvergleich (M10 T7, Abnahme 1 und 4). Die Erwartungstabellen sind von Hand aus
 * der Fixture `core/test/fixtures/m10/revision` geschrieben.
 */
import { describe, expect, it } from 'vitest';
import {
  compareStates,
  createDocumentState,
  localizeDocument,
  type DocumentState,
  type ProjectInfo,
  type ReportTable,
  type Translation,
} from '@ecad/core';
import {
  buildEveryKindDocument,
  buildRandomProject,
  createRng,
  createSequentialIdGenerator,
  generateRandomChangeSet,
} from '@ecad/core/test-support';
import { applyChangeSet } from '@ecad/core';
import {
  buildRevisionComparison,
  buildReportPageSet,
  buildRevisionList,
  createReportBuildContext,
  formatReportTable,
  isKnownRevisionField,
  layoutReportPages,
  reportTableToCsv,
  reportTableToXlsx,
  revisionFieldLabel,
} from '../src/index';
import { expectGoldenPages, layoutContext } from './helpers';
import { revisionSnapshot, revisionStands } from './revisionFixture';
import { articleContext } from './articles';

const stands = revisionStands;

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('fehlt');
  return value;
}

function stateOf(snapshot: Parameters<typeof createDocumentState>[0]): DocumentState {
  const r = createDocumentState(snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const revisions = revisionSnapshot().revisions;
const before = stateOf(stands.before);
const after = stateOf(revisionSnapshot());

const de = { language: 'de', decimalSeparator: ',' } as const;
const en = { language: 'en', decimalSeparator: '.' } as const;

const cells = (table: ReportTable): string[][] =>
  table.groups.flatMap((g) => g.rows.map((r) => [...r.cells]));

const p = (n: number): string => `=A1+S1/${String(n)}`;

// Spalten: Revision, Status, Datum, Seite, Titel, Seitenänderung, Anlass/Notiz, erstellt, freigegeben
const listB = [
  [
    'B',
    'freigegeben',
    '23.12.2026',
    '',
    '',
    '',
    'Umbau Steuerung nach Inbetriebnahme',
    'A. Beispiel',
    'C. Vorlage',
  ],
  ['B', '', '', p(1), 'Hauptstromkreis', 'geändert', '', '', ''],
  [
    'B',
    '',
    '',
    p(2),
    'Steuerung',
    'geändert',
    'Klemme -X3:7 ergänzt, Querschnitt 24 V erhöht',
    '',
    '',
  ],
  ['B', '', '', p(3), 'SPS', 'geändert', '-S3 in -S4 umbenannt, Adresse E1.1', '', ''],
  ['B', '', '', p(4), 'Freigaben', 'abgeleitet', '', '', ''],
  ['B', '', '', p(6), 'Wartung', 'neu', '', '', ''],
  ['B', '', '', p(5), 'Reserve', 'entfernt', '', '', ''],
];
const listA = [
  ['A', 'freigegeben', '03.12.2026', '', '', '', 'Erstausgabe', 'A. Beispiel', 'C. Vorlage'],
  ['A', '', '', p(1), 'Hauptstrom', 'Erstausgabe', '', '', ''],
  ['A', '', '', p(2), 'Steuerung', 'Erstausgabe', '', '', ''],
  ['A', '', '', p(3), 'SPS', 'Erstausgabe', '', '', ''],
  ['A', '', '', p(4), 'Freigaben', 'Erstausgabe', '', '', ''],
  ['A', '', '', p(5), 'Reserve', 'Erstausgabe', '', '', ''],
];

// Spalten: Bereich, Nr., Art, Kennzeichen, Angabe, Vorher, Nachher, Seiten, Aspekt
const comparisonRows = [
  ['Seite', '1', 'geändert', p(1), 'Titel', 'Hauptstrom', 'Hauptstromkreis', p(1), 'Text'],
  ['Seite', '2', 'entfernt', p(5), '', '', '', p(5), 'Text, Lage'],
  ['Seite', '3', 'hinzugefügt', p(6), '', '', '', p(6), 'Text, Lage'],
  [
    'Betriebsmittel',
    '4',
    'geändert',
    '=A1+B1-S4',
    'Kennbuchstabe und Nummer',
    'S3',
    'S4',
    p(3),
    'Text',
  ],
  [
    'Betriebsmittel',
    '5',
    'geändert',
    '=A1+S1-K2',
    'Artikel',
    'Beispielwerk Nord BWN-HR-24',
    'Beispielwerk Nord BWN-HR-24N',
    p(3),
    'Teile',
  ],
  [
    'Betriebsmittel',
    '6',
    'geändert',
    '=A1+S1-K3',
    'Symbol: Seite',
    p(2),
    p(1),
    `${p(1)}, ${p(2)}`,
    'Lage',
  ],
  [
    'Betriebsmittel',
    '6',
    'geändert',
    '=A1+S1-K3',
    'Symbol: Position',
    '136/168',
    '240/96',
    `${p(1)}, ${p(2)}`,
    'Lage',
  ],
  [
    'Betriebsmittel',
    '7',
    'geändert',
    '=A1+S1-P1',
    'Symbol: Position',
    '256/104',
    '260/104',
    p(2),
    'Lage',
  ],
  [
    'Leitung',
    '8',
    'geändert',
    '24V – =A1+S1-X3:1',
    'Querschnitt',
    '0,75',
    '1,5',
    p(2),
    'elektrisch',
  ],
  [
    'Klemmenleiste',
    '9',
    'geändert',
    '=A1+S1-X3',
    'Klemme/Zubehör',
    '',
    '7',
    p(2),
    'elektrisch, Teile',
  ],
  ['Klemmenleiste', '9', 'geändert', '=A1+S1-X3', 'Symbol', '', p(2), p(2), 'elektrisch, Teile'],
  [
    'SPS',
    '10',
    'geändert',
    '=A1+S1-A2',
    'Kanal: Adresse',
    '1: E0.1',
    '1: E1.1',
    p(3),
    'elektrisch',
  ],
  ['Artikel', '11', 'hinzugefügt', 'Beispielwerk Nord BWN-HR-24N', '', '', '', '', 'Teile'],
];
const affectedRows = [
  ['1', 'geändert', `${p(1)} – Hauptstromkreis`],
  ['2', 'geändert', `${p(2)} – Steuerung`],
  ['3', 'geändert', `${p(3)} – SPS`],
  ['4', 'abgeleitet', `${p(4)} – Freigaben`],
  ['5', 'neu', `${p(6)} – Wartung`],
  ['6', 'entfernt', `${p(5)} – Reserve`],
].map(([n, action, page]) => ['Betroffene Seiten', n, action, page, '', '', '', '', '']);

const listTable = (): ReportTable =>
  formatReportTable(buildRevisionList(createReportBuildContext(after)), de);
const comparisonModel = () =>
  buildRevisionComparison({ before, after, beforeLabel: 'A', afterLabel: 'B' });

describe('Revisionsliste (Abnahme 1)', () => {
  it('Tabelle wie von Hand: neueste Revision zuerst, Kopfzeile und Seiten', () => {
    const table = listTable();
    expect(table.title).toBe('Revisionsliste');
    expect(table.columns.map((c) => c.header)).toEqual([
      'Revision',
      'Status',
      'Datum',
      'Seite',
      'Titel',
      'Seitenänderung',
      'Anlass / Änderung',
      'Erstellt von',
      'Freigegeben von',
    ]);
    expect(table.groups.map((g) => g.title)).toEqual(['Revision B', 'Revision A']);
    expect(cells(table)).toEqual([...listB, ...listA]);
  });

  it('CSV und XLSX nennen jede Zeile mit Revision', () => {
    const csv = reportTableToCsv(listTable());
    expect(csv.rows).toEqual([...listB, ...listA]);
    expect(reportTableToXlsx(listTable()).rows).toHaveLength(listB.length + listA.length);
  });

  it('Seiten: Gruppentitel statt Spalte Revision, alle Texte vorhanden', () => {
    const pages = layoutReportPages(listTable(), layoutContext(undefined, after));
    expect(pages.map((page) => page.designation)).toEqual(['REV/1']);
    const texts = pages.flatMap((page) =>
      page.graphics.flatMap((g) => (g.kind === 'text' ? [g.text] : [])),
    );
    for (const row of [...listB, ...listA]) {
      for (const cell of row.slice(1)) if (cell !== '') expect(texts).toContain(cell);
    }
    expect(texts).toContain('Revision B');
    expect(texts).toContain('Revision A');
    expectGoldenPages('m10.revision-list.pages.json', pages);
  });

  it('Status je Stand: in Arbeit mit Anlagedatum, geprüft mit Prüfdatum', () => {
    const open = {
      ...must(revisions.find((r) => r.label === 'B')),
      status: 'open' as const,
      releasedBy: '',
      releasedOn: '',
      checkedBy: '',
      checkedOn: '',
      stateChecksum: null,
      pages: [],
    };
    const first = (patch: typeof open | (Omit<typeof open, 'status'> & { status: 'checked' })) =>
      cells(
        formatReportTable(
          buildRevisionList({ state: stateOf({ ...stands.after, revisions: [patch] }) }),
          de,
        ),
      )[0]?.slice(1, 3);
    expect(first(open)).toEqual(['in Arbeit', '20.12.2026']);
    expect(first({ ...open, status: 'checked', checkedBy: 'B', checkedOn: '2026-12-21' })).toEqual([
      'geprüft',
      '21.12.2026',
    ]);
  });

  it('ohne Revision: Hinweisseite statt leerer Tabelle', () => {
    const table = formatReportTable(buildRevisionList({ state: before }), de);
    expect(table.groups).toEqual([]);
    const pages = layoutReportPages(table, layoutContext(undefined, before));
    expect(pages[0]?.graphics).toMatchObject([
      { text: 'Keine Daten für diesen Bericht vorhanden.' },
    ]);
  });
});

describe('Revisionsvergleich (Abnahme 1)', () => {
  it('Tabelle wie von Hand: Änderungen und betroffene Seiten', () => {
    const table = formatReportTable(comparisonModel(), de);
    expect(table.title).toBe('Revisionsvergleich A – B');
    expect(table.columns.map((c) => c.header)).toEqual([
      'Bereich',
      'Nr.',
      'Art',
      'Kennzeichen',
      'Angabe',
      'Vorher',
      'Nachher',
      'Seiten',
      'Aspekt',
    ]);
    expect(cells(table)).toEqual([...comparisonRows, ...affectedRows]);
  });

  it('CSV, XLSX und Seiten', () => {
    const table = formatReportTable(comparisonModel(), de);
    expect(reportTableToCsv(table).rows).toEqual([...comparisonRows, ...affectedRows]);
    expect(reportTableToXlsx(table).rows).toHaveLength(comparisonRows.length + affectedRows.length);
    const pages = layoutReportPages(table, layoutContext(undefined, after));
    const texts = pages.flatMap((page) =>
      page.graphics.flatMap((g) => (g.kind === 'text' ? [g.text] : [])),
    );
    for (const row of [...comparisonRows, ...affectedRows]) {
      for (const cell of row.slice(1)) if (cell !== '') expect(texts).toContain(cell);
    }
    expectGoldenPages('m10.revision-comparison.pages.json', pages);
  });

  it('gleiche Stände: keine Zeilen', () => {
    const model = buildRevisionComparison({
      before,
      after: before,
      beforeLabel: 'A',
      afterLabel: 'A',
    });
    expect(formatReportTable(model, de).groups).toEqual([]);
  });

  it('englisch: Bereiche, Aktionen, Aspekte und Feldnamen', () => {
    const rows = cells(formatReportTable(comparisonModel(), en));
    expect(rows[0]).toEqual([
      'Page',
      '1',
      'changed',
      p(1),
      'Title',
      'Hauptstrom',
      'Hauptstromkreis',
      p(1),
      'text',
    ]);
    expect(rows[9]).toEqual([
      'Terminal strip',
      '9',
      'changed',
      '=A1+S1-X3',
      'Terminal/accessory',
      '',
      '7',
      p(2),
      'electrical, parts',
    ]);
  });
});

describe('Berichtsdefinitionen', () => {
  const add = (reportKind: 'revisionList' | 'revisionComparison') =>
    applyChangeSet(after, {
      changes: [
        {
          kind: 'reportDefinition',
          id: '00000000-0000-4000-8000-00000000cccc',
          before: null,
          after: {
            id: '00000000-0000-4000-8000-00000000cccc',
            reportKind,
            section: 'back',
            sortIndex: 10,
            title: '',
            templateId: null,
            filter: {},
            pageFormat: null,
            orientation: null,
            frameTemplateId: null,
            designationPrefix: '',
          },
        },
      ],
    });

  it('Revisionsliste ist eine Berichtsseite, der Vergleich wird abgelehnt', () => {
    const list = add('revisionList');
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    const set = buildReportPageSet(list.value, {
      build: articleContext(revisionSnapshot(), undefined, list.value),
      layout: layoutContext(undefined, list.value),
      language: 'de',
      decimalSeparator: ',',
    });
    const pages = [...set.pages.values()].flat();
    expect(pages.map((page) => [page.reportKind, page.designation])).toEqual([
      ['revisionList', 'REV/1'],
    ]);
    expect(add('revisionComparison').ok).toBe(false);
  });
});

describe('Bezeichnungen der Feldnamen', () => {
  const missing = (fields: Iterable<string>): string[] =>
    [...new Set(fields)].filter((f) => !isKnownRevisionField(f)).sort();
  const fieldsOf = (a: DocumentState, b: DocumentState): string[] =>
    compareStates(a, b).changes.flatMap((c) => c.fields.map((f) => f.field));

  it('jedes Feld aus Fixture und Zufallsänderungen hat eine Bezeichnung', () => {
    const fields = [...fieldsOf(before, after), ...fieldsOf(after, before)];
    for (let seed = 0; seed < 100; seed++) {
      const start = stateOf(seed % 2 === 0 ? buildEveryKindDocument() : buildRandomProject(seed));
      const rng = createRng(seed + 1);
      const gen = createSequentialIdGenerator(`rev-report-${String(seed)}`);
      let end = start;
      for (let i = 0; i < 3; i++) {
        const next = applyChangeSet(end, generateRandomChangeSet(end, rng, gen));
        if (next.ok) end = next.value;
      }
      fields.push(...fieldsOf(start, end), ...fieldsOf(end, start));
    }
    expect(fields.length).toBeGreaterThan(100);
    expect(missing(fields)).toEqual([]);
  });

  it('unbekannte Namen bleiben sichtbar', () => {
    expect(revisionFieldLabel('de', 'somethingNew')).toBe('somethingNew');
    expect(revisionFieldLabel('de', 'symbolSomethingNew')).toBe('symbolSomethingNew');
    expect(revisionFieldLabel('de', 'constructor')).toBe('constructor');
    expect(isKnownRevisionField('somethingNew')).toBe(false);
  });
});

describe('Sprachsicht (Abnahme 4)', () => {
  const info: ProjectInfo = {
    projectId: 'p',
    name: 'Förderband',
    description: '',
    createdAt: '',
    modifiedAt: '',
    createdWithAppVersion: '',
  };
  const gen = createSequentialIdGenerator('rev-tr');
  const entry = (
    scope: Translation['scope'],
    source: string,
    english: string,
    french: string,
  ): Translation => ({ id: gen(), scope, source, texts: { en: english, fr: french } });
  const translations = [
    entry(
      'revision',
      'Umbau Steuerung nach Inbetriebnahme',
      'Control rework',
      'Modification de la commande',
    ),
    entry('page', 'Steuerung', 'Control', 'Commande'),
  ];
  const state = stateOf({ ...revisionSnapshot(), translations });

  for (const [language, reason, title] of [
    ['en', 'Control rework', 'Control'],
    ['fr', 'Modification de la commande', 'Commande'],
  ] as const) {
    it(`Revisionsliste ${language}: Texte übersetzt, feste Texte englisch`, () => {
      const view = localizeDocument(state, info, language);
      const rows = cells(formatReportTable(buildRevisionList({ state: view.state }), en));
      expect(rows[0]).toEqual([
        'B',
        'released',
        '2026-12-23',
        '',
        '',
        '',
        reason,
        'A. Beispiel',
        'C. Vorlage',
      ]);
      expect(rows[2]?.slice(3, 6)).toEqual([p(2), title, 'changed']);
      // ohne Übersetzung bleibt der Quelltext stehen
      expect(rows[1]?.[4]).toBe('Hauptstromkreis');
    });
  }
});
