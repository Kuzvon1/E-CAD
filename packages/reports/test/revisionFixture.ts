/** Fixture `m10/revision` aus core: Stände und die beiden Revisionen der Liste. */
import { readFileSync } from 'node:fs';
import type { DocumentSnapshot } from '@ecad/core';
import { buildRevisionStands, buildRevisions } from '../../core/test/fixtures/m10/revision/stands';

const expected = JSON.parse(
  readFileSync(
    new URL('../../core/test/fixtures/m10/revision/comparison.expected.json', import.meta.url),
    'utf8',
  ),
) as Parameters<typeof buildRevisions>[1];

export const revisionStands = buildRevisionStands();

/** Stand B mit den Revisionen A und B. */
export function revisionSnapshot(): DocumentSnapshot {
  const revisions = buildRevisions(revisionStands, expected);
  return {
    ...revisionStands.after,
    revisions: [...revisions].sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}
