import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDocumentState,
  moveText,
  toDocumentSnapshot,
  type ChangeSet,
  type DocumentSnapshot,
  type EntityChange,
} from '@ecad/core';
import { must } from '../../core/test/helpers';
import { allTexts, textDocuments } from '../../core/test/textPlacementFixture';
import { createProjectStore } from '../src/index';
import { makeTempDir, removeDir, storeOptions } from './helpers';

/** Abnahme M13 T3-4: Verschobene Texte behalten über Speichern und Laden ihre Lage. */

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

/** Leeres Projekt → `target`. */
function replaceWith(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  for (const o of base.pageObjects)
    changes.push({ kind: 'pageObject', id: o.id, before: o, after: null });
  for (const p of base.pages) changes.push({ kind: 'page', id: p.id, before: p, after: null });
  const add = (
    kind: EntityChange['kind'],
    before: readonly { readonly id: string }[],
    after: readonly { readonly id: string }[],
  ) => {
    const known = new Set(before.map((e) => e.id));
    for (const e of after) {
      if (!known.has(e.id))
        changes.push({ kind, id: e.id, before: null, after: e } as EntityChange);
    }
  };
  add('structureNode', base.structureNodes, target.structureNodes);
  add('titleBlockTemplate', base.titleBlockTemplates, target.titleBlockTemplates);
  add('page', [], target.pages);
  add('projectSymbol', base.projectSymbols, target.projectSymbols);
  add('device', base.devices, target.devices);
  add('potential', base.potentials, target.potentials);
  add('pageObject', [], target.pageObjects);
  return { changes };
}

describe('Verschobene Texte in der Projektdatei', () => {
  it('speichern, neu öffnen: jeder Text liegt wie zuvor', async () => {
    const [first] = textDocuments();
    if (first === undefined) throw new Error('Testdokument fehlt');
    const { editor } = first;
    allTexts(editor.getState()).forEach((t, i) => {
      must(editor.execute(moveText(t, { x: 100 + i, y: -100 - i })));
    });
    const target = toDocumentSnapshot(editor.getState(), 'x', 0);

    const created = must(await createProjectStore(storeOptions(root)).createNew({ name: 'Texte' }));
    const base = must(await created.loadDocument());
    must(
      await created.applyChanges({
        sessionId: created.sessionId,
        baseRevision: created.getRevision(),
        changeSet: replaceWith(base, target),
      }),
    );
    const path = join(root, 'texte.ecad');
    must(await created.saveAs(path));
    await created.close();

    const opened = must(await createProjectStore(storeOptions(root)).open(path));
    const loaded = must(await opened.session.loadDocument());
    await opened.session.close();
    expect(allTexts(must(createDocumentState(loaded)))).toEqual(allTexts(editor.getState()));
  });
});
