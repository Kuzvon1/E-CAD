import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  canonicalJson,
  type ChangeSet,
  type ContactKind,
  type DocumentSnapshot,
  type EntityChange,
  type ProjectDocumentSession,
  type ProjectSymbol,
} from '@ecad/core';
import { buildEmptySnapshot, buildGoldenDeviceDocument } from '@ecad/core/test-support';
import { createProjectStore } from '../src/index';
import { makeTempDir, removeDir, storeOptions } from './helpers';

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

async function loaded(session: ProjectDocumentSession): Promise<DocumentSnapshot> {
  const r = await session.loadDocument();
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** Legt alle Entitäten des Ziels, die im Ausgang fehlen, als ChangeSet an (nur für leeres Ausgangsprojekt). */
function createAll(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const have = {
    layer: new Set(base.layers.map((e) => e.id)),
    structureNode: new Set(base.structureNodes.map((e) => e.id)),
  };
  const changes: EntityChange[] = [];
  for (const e of target.structureNodes) {
    if (!have.structureNode.has(e.id))
      changes.push({ kind: 'structureNode', id: e.id, before: null, after: e });
  }
  for (const e of target.layers) {
    if (!have.layer.has(e.id)) changes.push({ kind: 'layer', id: e.id, before: null, after: e });
  }
  const basePages = new Set(base.pages.map((p) => p.id));
  for (const e of target.pages) {
    if (!basePages.has(e.id)) changes.push({ kind: 'page', id: e.id, before: null, after: e });
  }
  for (const e of target.projectSymbols)
    changes.push({ kind: 'projectSymbol', id: e.id, before: null, after: e });
  for (const e of target.devices)
    changes.push({ kind: 'device', id: e.id, before: null, after: e });
  for (const e of target.pageObjects)
    changes.push({ kind: 'pageObject', id: e.id, before: null, after: e });
  return { changes };
}

describe('contactKind: Projektsymbol speichern und wieder laden', () => {
  it('NO, NC, CO und fehlendes Feld bleiben über saveAs und open erhalten', async () => {
    const created = await createProjectStore(storeOptions(root)).createNew({ name: 'CK' });
    if (!created.ok) throw new Error(JSON.stringify(created.error));
    const session = created.value;
    const base = await loaded(session);
    const golden = buildGoldenDeviceDocument();
    const template = golden.projectSymbols[0];
    if (template === undefined) throw new Error('kein Projektsymbol');
    const { contactKind: _unused, ...plain } = template.definition;
    expect(_unused).toBeUndefined();
    const variants: [string, ContactKind | undefined][] = [
      ['no', 'NO'],
      ['nc', 'NC'],
      ['co', 'CO'],
      ['none', undefined],
    ];
    const symbols: ProjectSymbol[] = variants.map(([suffix, kind], index) => ({
      ...template,
      id: `00000000-0000-4000-8000-0000000000a${String(index)}`,
      libraryId: 'project',
      definition: {
        ...plain,
        key: `qa.${suffix}`,
        ...(kind === undefined ? {} : { contactKind: kind }),
      },
    }));
    const target: DocumentSnapshot = {
      ...buildEmptySnapshot(),
      projectSymbols: symbols,
    };

    const written = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: createAll(base, target),
    });
    expect(written.ok).toBe(true);
    const path = join(root, 'ck.ecad');
    expect((await session.saveAs(path)).ok).toBe(true);
    await session.close();

    const reopened = await createProjectStore(storeOptions(root)).open(path);
    if (!reopened.ok) throw new Error(JSON.stringify(reopened.error));
    expect(reopened.value.migration).toBeNull();
    const snap = await loaded(reopened.value.session);
    const byId = new Map(snap.projectSymbols.map((s) => [s.id, s]));
    for (const expected of symbols) {
      const got = byId.get(expected.id);
      expect(got, expected.id).toBeDefined();
      expect(got?.definition.contactKind).toBe(expected.definition.contactKind);
      // Das Feld fehlt, wenn es nicht gesetzt war (kein null, kein ""):
      expect('contactKind' in (got?.definition ?? {})).toBe(
        expected.definition.contactKind !== undefined,
      );
      expect(canonicalJson(got)).toBe(canonicalJson(expected));
    }
    await reopened.value.session.close();
  });

  it('ungültiger contactKind wird abgelehnt und ändert nichts', async () => {
    const created = await createProjectStore(storeOptions(root)).createNew({ name: 'CK2' });
    if (!created.ok) throw new Error(JSON.stringify(created.error));
    const session = created.value;
    const base = await loaded(session);
    const golden = buildGoldenDeviceDocument();
    const first = golden.projectSymbols[0];
    if (first === undefined) throw new Error('kein Projektsymbol');
    const bad = {
      ...first,
      definition: { ...first.definition, contactKind: 'XX' as unknown as ContactKind },
    };
    const result = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: { changes: [{ kind: 'projectSymbol', id: bad.id, before: null, after: bad }] },
    });
    expect(result.ok).toBe(false);
    const after = await loaded(session);
    expect(after.projectSymbols).toHaveLength(base.projectSymbols.length);
    await session.close();
  });
});

describe('leeres Projekt', () => {
  it('buildEmptySnapshot hat keine Betriebsmittel und keine Projektsymbole', () => {
    const empty = buildEmptySnapshot();
    expect(empty.devices).toHaveLength(0);
    expect(empty.projectSymbols).toHaveLength(0);
  });
});
