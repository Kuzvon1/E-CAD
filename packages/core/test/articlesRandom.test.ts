import { describe, expect, it } from 'vitest';
import {
  applyChangeSet,
  articleCommandFactories as A,
  cableCommandFactories as C,
  copyToClipboard,
  createDocumentEditor,
  deleteDevices,
  duplicateObjects,
  duplicatePage,
  pasteObjects,
  reportDefinitionCommandFactories as R,
  resolveArticleUsages,
  terminalCommandFactories as T,
} from '../src/index';
import type { ArticleOwnerRef, ChangeSet, Command, DocumentState, EntityId } from '../src/index';
import type { Rng } from '../src/test-support/index';
import { createRng, createSequentialIdGenerator } from '../src/test-support/index';
import { articleData, expectLoadable, goldenState } from './articlesHelpers';
import { canon, must } from './helpers';

const STEPS = 300;
const PROJECT = 'zufall';
const values = <T>(m: ReadonlyMap<EntityId, T>): T[] => [...m.values()];
const NONE = 'ffffffff-0000-4000-8000-000000000000';

function pickSome<T>(rng: Rng, items: readonly T[], max: number): T[] {
  const out = new Set<T>();
  const n = rng.int(1, Math.max(1, Math.min(max, items.length)));
  for (let i = 0; i < n && items.length > 0; i++) out.add(rng.pick(items));
  return [...out];
}

function randomOwner(rng: Rng, s: DocumentState): ArticleOwnerRef {
  const kinds = ['device', 'stripEntry', 'terminalBridge', 'terminalType', 'cableType'] as const;
  const kind = rng.pick(kinds);
  const pool: readonly { readonly id: EntityId }[] =
    kind === 'device'
      ? values(s.devices)
      : kind === 'stripEntry'
        ? values(s.stripEntries)
        : kind === 'terminalBridge'
          ? values(s.terminalBridges)
          : kind === 'terminalType'
            ? values(s.terminalTypes)
            : values(s.cableTypes);
  return { kind, id: pool.length === 0 || rng.bool(0.04) ? NONE : rng.pick(pool).id };
}

function randomCommand(rng: Rng, s: DocumentState): Command {
  const assignments = values(s.articleAssignments).map((a) => a.id);
  const articles = values(s.articles);
  const pages = values(s.pages);
  const pageId = rng.pick(pages).id;
  const objsOnPage = values(s.pageObjects)
    .filter((o) => o.pageId === pageId)
    .map((o) => o.id);
  const anyAssignment = (): EntityId =>
    assignments.length === 0 || rng.bool(0.04) ? NONE : rng.pick(assignments);
  const articleDataFor = () =>
    rng.bool(0.5) && articles.length > 0
      ? (() => {
          const { id: _id, ...d } = rng.pick(articles);
          return d;
        })()
      : articleData(`R-${String(rng.int(1, 40))}`, rng.bool(0.3) ? { unit: 'meter' } : {});
  const roll = rng.int(0, 27);
  switch (roll) {
    case 0:
    case 1:
    case 2:
    case 3: {
      const data = articleDataFor();
      return A.assignArticle({
        owners: pickSome(rng, [randomOwner(rng, s), randomOwner(rng, s), randomOwner(rng, s)], 2),
        article: data,
        accessories: rng.bool(0.2) ? [articleData(`ACC-${String(rng.int(1, 5))}`)] : [],
        quantity: rng.int(0, 5) * 1000 + (rng.bool(0.2) ? 500 : 0),
        quantityMode: rng.bool(0.15) ? 'perCableLength' : 'fixed',
        purpose: rng.bool(0.15) ? 'endPlate' : 'part',
        variant: rng.bool(0.2) ? 'USA' : '',
        onDifferentProjectArticle: rng.bool() ? 'updateProject' : 'keepProject',
      });
    }
    case 4:
    case 5:
      return A.updateAssignment(anyAssignment(), {
        quantity: rng.int(0, 4) * 1000,
        ...(rng.bool(0.3) ? { variant: rng.bool() ? '' : 'USA' } : {}),
        ...(rng.bool(0.2) && articles.length > 0 ? { articleId: rng.pick(articles).id } : {}),
      });
    case 6:
      return A.moveAssignments(
        pickSome(rng, assignments.length === 0 ? [NONE] : assignments, 3),
        rng.bool(0.3) ? null : anyAssignment(),
      );
    case 7:
      return A.removeAssignments(pickSome(rng, assignments.length === 0 ? [NONE] : assignments, 3));
    case 8:
      return A.copyAssignments(randomOwner(rng, s), [randomOwner(rng, s), randomOwner(rng, s)]);
    case 9:
      return A.upsertProjectArticles([articleDataFor(), articleDataFor()]);
    case 10: {
      const a = articles.length === 0 ? undefined : rng.pick(articles);
      const { id: _id, ...d } = a ?? { ...articleData('x'), id: NONE };
      return A.updateProjectArticle(a?.id ?? NONE, {
        ...d,
        description: `d${String(rng.int(1, 9))}`,
        ...(rng.bool(0.2) ? { orderNumber: `K-${String(rng.int(1, 9))}` } : {}),
      });
    }
    case 11:
      return rng.bool(0.4)
        ? A.deleteProjectArticles()
        : A.deleteProjectArticles(
            pickSome(rng, articles.length === 0 ? [NONE] : articles.map((a) => a.id), 2),
          );
    case 12:
      return A.setArticleSettings({
        ...(rng.bool() ? { activeVariant: rng.bool() ? '' : 'USA' } : {}),
        ...(rng.bool(0.3) ? { warnDevicesWithoutArticle: rng.bool() } : {}),
      });
    case 13:
      return deleteDevices(pickSome(rng, values(s.devices), 2).map((d) => d.id));
    case 14: {
      const entries = values(s.stripEntries);
      return T.deleteEntries(
        pickSome(rng, entries.length === 0 ? [NONE] : entries.map((e) => e.id), 2),
      );
    }
    case 15: {
      const bridges = values(s.terminalBridges);
      return T.deleteBridge(bridges.length === 0 ? NONE : rng.pick(bridges).id);
    }
    case 16:
      return rng.bool(0.5)
        ? T.createTerminalType({
            name: `Typ ${String(rng.int(1, 6))}`,
            description: '',
            functionKind: 'terminal',
            levelCount: 1,
            ratedCrossSection: 2_500,
            width: null,
            color: null,
            requiresEndPlate: rng.bool(),
          })
        : T.deleteTerminalType(rng.pick([...values(s.terminalTypes).map((t) => t.id), NONE]));
    case 17:
      return rng.bool(0.5)
        ? C.createCableType({
            name: `KT ${String(rng.int(1, 5))}`,
            description: '',
            cores: [{ designation: '1', color: 'BK', crossSection: 750, role: 'conductor' }],
            outerDiameter: null,
            voltageRating: '',
          })
        : C.deleteCableType(rng.pick([...values(s.cableTypes).map((t) => t.id), NONE]));
    case 18:
      return rng.bool()
        ? R.createDefaultDefinitions()
        : R.deleteDefinitions(
            pickSome(rng, [...values(s.reportDefinitions).map((d) => d.id), NONE], 2),
          );
    case 19:
      return rng.bool()
        ? R.createTemplate({
            reportKind: 'billOfMaterials',
            name: `V${String(rng.int(1, 4))}`,
            description: '',
            columns: [],
            sort: [],
            groupBy: null,
            filters: [],
            sums: [],
            newPagePerGroup: false,
            options: {},
            coverSheet: null,
          })
        : R.deleteTemplate(rng.pick([...values(s.reportTemplates).map((t) => t.id), NONE]));
    case 20: {
      const t = values(s.reportTemplates)[0];
      return R.createDefinition({
        reportKind: 'billOfMaterials',
        section: rng.bool() ? 'front' : 'back',
        title: '',
        templateId: t?.id ?? null,
        filter: {},
        pageFormat: null,
        orientation: null,
        frameTemplateId: null,
        designationPrefix: '',
      });
    }
    case 21:
    case 22:
      return pasteObjects(copyToClipboard(s, pickSome(rng, objsOnPage, 6), PROJECT), {
        targetPageId: rng.pick(pages).id,
        position: { x: rng.int(1, 40) * 400, y: rng.int(1, 28) * 400 },
        designation: rng.bool() ? 'keep' : 'renumber',
        projectId: rng.bool(0.8) ? PROJECT : 'anderes',
      });
    case 23:
    case 24:
      return duplicateObjects(
        pickSome(rng, objsOnPage, 5),
        { x: 800, y: 800 },
        { designation: rng.bool() ? 'keep' : 'renumber' },
      );
    case 25:
      return pages.length < 6 ? duplicatePage(pageId) : A.setArticleSettings({});
    default: {
      const defs = values(s.reportDefinitions);
      return defs.length === 0
        ? R.createDefaultDefinitions()
        : R.moveDefinitions(
            pickSome(rng, defs, 2).map((d) => d.id),
            rng.bool() ? 'front' : 'back',
            rng.bool(0.4) ? null : rng.pick(defs).id,
          );
    }
  }
}

describe('Zufallsfolge Artikel (M6 T6, Seed fest)', () => {
  it(`${String(STEPS)} Schritte: Validator grün, Undo/Redo bytegleich, Auflösung wirft nie`, () => {
    const rng = createRng(20_261_221);
    const initial = goldenState();
    const editor = createDocumentEditor(initial, {
      generateId: createSequentialIdGenerator('m6rand'),
      now: () => 0,
      undoLimit: 1000,
    });
    const startCanon = canon(initial);
    const committed: ChangeSet[] = [];
    editor.onCommitted((e) => {
      committed.push(e.changeSet);
    });
    const okByLabel = new Map<string, number>();
    const failures = new Map<string, number>();
    for (let i = 0; i < STEPS; i++) {
      const before = editor.getState();
      const cmd = randomCommand(rng, before);
      const r = editor.execute(cmd);
      if (r.ok) {
        if (r.value.changes.length > 0)
          okByLabel.set(cmd.labelKey, (okByLabel.get(cmd.labelKey) ?? 0) + 1);
        expectLoadable(editor.getState());
        const m = resolveArticleUsages(editor.getState());
        for (const u of m.usages) expect(editor.getState().articles.has(u.articleId)).toBe(true);
      } else {
        expect(
          r.error.params?.['field'],
          `${cmd.labelKey} ${JSON.stringify(r.error)}`,
        ).toBeUndefined();
        const key = `${cmd.labelKey}:${String(r.error.params?.['reason'] ?? r.error.code)}`;
        failures.set(key, (failures.get(key) ?? 0) + 1);
        expect(editor.getState()).toBe(before);
      }
    }
    const info = JSON.stringify([...okByLabel, ...failures]);
    expect(
      [...okByLabel.values()].reduce((a, b) => a + b, 0),
      info,
    ).toBeGreaterThan(120);
    for (const label of [
      'commands.assignArticle',
      'commands.updateAssignment',
      'commands.deleteDevices',
      'commands.pasteObjects',
      'commands.duplicateObjects',
    ]) {
      expect(okByLabel.get(label) ?? 0, `${label} ${info}`).toBeGreaterThan(0);
    }
    const endCanon = canon(editor.getState());
    let copy: DocumentState = initial;
    for (const cs of committed) copy = must(applyChangeSet(copy, cs));
    expect(canon(copy)).toBe(endCanon);
    while (editor.canUndo()) must(editor.undo());
    expect(canon(editor.getState())).toBe(startCanon);
    while (editor.canRedo()) must(editor.redo());
    expect(canon(editor.getState())).toBe(endCanon);
    expectLoadable(editor.getState());
  });
});
