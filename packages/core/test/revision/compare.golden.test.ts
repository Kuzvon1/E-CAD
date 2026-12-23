import { describe, expect, it } from 'vitest';
import type { DocumentState, RevisionComparison } from '../../src/index';
import { compareStates, createDocumentState } from '../../src/index';
import expected from '../fixtures/m10/revision/comparison.expected.json';
import { buildRevisionStands } from '../fixtures/m10/revision/stands';
import { must } from '../helpers';

const stands = buildRevisionStands();
const before = must(createDocumentState(stands.before));
const after = must(createDocumentState(stands.after));

/** Vergleich in der Form der Fixture: Seiten-IDs als Kennzeichnung. */
function readable(result: RevisionComparison, a: DocumentState, b: DocumentState) {
  const all = compareStates(a, b).pages;
  const number = (id: string): string =>
    all.find((p) => p.pageId === id)?.designation ??
    `=A1+S1/${String((b.pages.get(id) ?? a.pages.get(id))?.number)}`;
  return {
    changes: result.changes.map((c) => ({
      subject: c.subject,
      designation: c.designation,
      action: c.action,
      aspects: c.aspects,
      fields: c.fields,
      pages: c.pageIds.map(number),
    })),
    counts: result.counts,
    pages: result.pages.map((p) => ({
      designation: p.designation,
      title: p.title,
      change: p.change,
    })),
  };
}

describe('Fixture m10/revision', () => {
  it('Vergleich entspricht der Erwartung von Hand', () => {
    expect(readable(compareStates(before, after), before, after)).toEqual({
      changes: expected.changes.map(({ change: _change, ...rest }) => rest),
      counts: expected.counts,
      pages: expected.pages,
    });
  });
});
