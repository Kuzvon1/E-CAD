/**
 * Review M10 W7: Im fremdsprachigen Vergleich gehört jeder Wert zu genau der Klemme, dem Kanal, der Ader, zu
 * der er im Original steht.
 */
import { applyChangeSet, compareStates, createDocumentState } from '@ecad/core';
import {
  buildGoldenPlcDocument,
  buildGoldenTerminalCableDocument,
  createRng,
} from '@ecad/core/test-support';
import type {
  DocumentSnapshot,
  DocumentState,
  EntityChange,
  PlcChannel,
  RevisionChange,
  StripEntry,
  Translation,
} from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { outputDocument } from '../translations/outputDocument';
import { info } from '../translations/testProject.testkit';
import { inOutputLanguage, type ComparisonExport } from './comparisonExport';

/** Jeder Text hat genau eine Übersetzung `en:<Text>`, so lässt sie sich zurückrechnen. */
const Words = Array.from({ length: 12 }, (_, i) => `Wort${String(i)}`);

const apply = (state: DocumentState, changes: readonly EntityChange[]): DocumentState => {
  const result = applyChangeSet(state, { changes });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
};

function base(snapshot: DocumentSnapshot): DocumentState {
  const created = createDocumentState(snapshot);
  if (!created.ok) throw new Error(created.error.code);
  const state = created.value;
  const translations: Translation[] = Words.map((source, i) => ({
    id: `00000000-0000-4000-a000-${String(i).padStart(12, '0')}`,
    scope: 'all',
    source,
    texts: { en: `en:${source}` },
  }));
  return apply(state, [
    {
      kind: 'settings',
      id: 'settings',
      before: state.settings,
      after: { ...state.settings, languages: { source: 'de', targets: ['en'] } },
    },
    ...translations.map((t): EntityChange => ({
      kind: 'translation',
      id: t.id,
      before: null,
      after: t,
    })),
  ]);
}

const terminals = (state: DocumentState) =>
  [...state.stripEntries.values()].filter(
    (e): e is Extract<StripEntry, { kind: 'terminal' }> => e.kind === 'terminal',
  );

/** Klemmen, Kanäle und Adern zufällig ändern: Namen, Texte, Adern und Querschnitte. */
function edit(state: DocumentState, seed: number, share: number): DocumentState {
  const rng = createRng(seed);
  const pick = (): boolean => rng.next() < share;
  const word = (): string => Words[Math.floor(rng.next() * Words.length)] ?? 'Wort0';
  const changes: EntityChange[] = [];
  terminals(state).forEach((entry, i) => {
    if (!pick()) return;
    const after = {
      ...entry,
      name: rng.next() < 0.5 ? `${String(seed)}-${String(i)}` : entry.name,
      description: word(),
    };
    changes.push({ kind: 'stripEntry', id: entry.id, before: entry, after });
  });
  [...state.plcChannels.values()].forEach((channel, i) => {
    if (!pick()) return;
    const after: PlcChannel = {
      ...channel,
      tagName: rng.next() < 0.5 ? `T${String(seed)}_${String(i)}` : channel.tagName,
      comment: word(),
    };
    changes.push({ kind: 'plcChannel', id: channel.id, before: channel, after });
  });
  [...state.cableCores.values()].forEach((core, i) => {
    if (!pick()) return;
    const after = { ...core, designation: `X${String(seed)}-${String(i)}` };
    changes.push({ kind: 'cableCore', id: core.id, before: core, after });
  });
  return apply(state, changes);
}

function compare(before: DocumentState, after: DocumentState) {
  const comparison = compareStates(before, after);
  const source = {
    before,
    after,
    comparison,
    projectInfo: info,
    output: outputDocument(after, info, 'en', 'de'),
  } as unknown as ComparisonExport;
  return { original: comparison.changes, foreign: inOutputLanguage(source).comparison.changes };
}

/** Übersetzung zurückgerechnet: Dann muss Zeile für Zeile das Original dastehen. */
const back = (changes: readonly RevisionChange[]) =>
  changes.map((c) => ({
    subject: c.subject,
    subjectId: c.subjectId,
    rows: c.fields.map((f) => [f.field, f.before, f.after].map((v) => v?.replaceAll('en:', ''))),
  }));

const Projects = [
  ['Klemmen und Adern', buildGoldenTerminalCableDocument, ['entryName', 'coreDesignation']],
  ['SPS-Kanäle', buildGoldenPlcDocument, ['channelTagName', 'channelComment']],
] as const;

describe.each(Projects)('Fremdsprachiger Revisionsvergleich: %s', (_, build, fields) => {
  it('jede Zeile behält ihre eigenen Werte', () => {
    const start = edit(base(build()), 1, 1);
    const { original, foreign } = compare(start, edit(start, 2, 1));
    const rows = original.flatMap((c) => c.fields);
    for (const field of fields) {
      expect(rows.filter((f) => f.field === field).length, field).toBeGreaterThan(1);
    }
    expect(back(foreign)).toEqual(back(original));
    // Und übersetzt wird wirklich.
    expect(JSON.stringify(foreign)).toContain('en:Wort');
  });

  it('Zufallstest: gleiche Zeilenzahl und gleiche elektrische Werte', () => {
    const start = edit(base(build()), 3, 1);
    for (let seed = 10; seed < 70; seed++) {
      const { original, foreign } = compare(start, edit(start, seed, 0.6));
      expect(back(foreign), `seed ${String(seed)}`).toEqual(back(original));
    }
  });
});
