import { describe, expect, it } from 'vitest';
import type { ChangeSet, DocumentSnapshot, DocumentState, PageObject } from '../src/index';
import {
  BuiltinIds,
  applyChangeSet,
  canonicalJson,
  createDocumentState,
  toDocumentSnapshot,
  validateChangeSet,
} from '../src/index';
import {
  buildEmptySnapshot,
  buildGoldenDocument,
  generatePerfObjects,
} from '../src/test-support/index';
import { bestMedianMsSpaced, canon, def, must } from './helpers';

describe('createDocumentState / toDocumentSnapshot', () => {
  it('Golden-Dokument ergibt gültigen Zustand; Roundtrip ist kanonisch gleich', () => {
    const golden = buildGoldenDocument();
    const state = must(createDocumentState(golden));
    const snap = toDocumentSnapshot(state, golden.sessionId, golden.revision);
    expect(canonicalJson(snap)).toBe(canonicalJson(golden));
    const state2 = must(createDocumentState(snap));
    expect(canon(state2)).toBe(canon(state));
  });

  it('Snapshot-JSON von buildGoldenDocument ist bytegleich bei zwei Aufrufen', () => {
    expect(JSON.stringify(buildGoldenDocument())).toBe(JSON.stringify(buildGoldenDocument()));
  });

  it('Snapshot-Listen sind nach ID sortiert', () => {
    const snap = toDocumentSnapshot(must(createDocumentState(buildGoldenDocument())), 's', 0);
    for (const list of [snap.layers, snap.pages, snap.pageObjects, snap.structureNodes]) {
      const ids = list.map((e) => e.id);
      expect(ids).toEqual([...ids].sort());
    }
  });

  it('leerer Schnappschuss: dreizehn Layer, Standardvorlage, keine Seiten', () => {
    const s = must(createDocumentState(buildEmptySnapshot()));
    expect(s.layers.size).toBe(13);
    expect(s.titleBlockTemplates.has(BuiltinIds.defaultTitleBlockTemplate)).toBe(true);
    expect(s.pages.size).toBe(0);
    expect(s.revision).toBe(0);
    expect(s.getPageObjectIds('unbekannt')).toEqual([]);
  });

  it('Seitenindex in Zeichenreihenfolge (Layer.sortOrder, z, id)', () => {
    const golden = buildGoldenDocument();
    const state = must(createDocumentState(golden));
    const page = golden.pages.find((p) => p.title === 'Gesamtübersicht');
    const ids = state.getPageObjectIds(page?.id ?? '');
    const objs = ids.map((id) => def(state.pageObjects.get(id)));
    expect(objs.length).toBe(golden.pageObjects.filter((o) => o.pageId === page?.id).length);
    for (let i = 1; i < objs.length; i++) {
      const a = def(objs[i - 1]);
      const b = def(objs[i]);
      const la = state.layers.get(a.layerId)?.sortOrder ?? 0;
      const lb = state.layers.get(b.layerId)?.sortOrder ?? 0;
      expect([la, a.z, a.id] <= [lb, b.z, b.id] || la < lb || (la === lb && a.z <= b.z)).toBe(true);
      expect(la < lb || (la === lb && a.z < b.z) || (la === lb && a.z === b.z && a.id < b.id)).toBe(
        true,
      );
    }
  });

  const invalid = (mutate: (s: DocumentSnapshot) => DocumentSnapshot, reason: string): void => {
    const r = createDocumentState(mutate(buildGoldenDocument()));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
      expect(r.error.params?.['reason']).toBe(reason);
    }
  };

  it('lehnt ungültige Schnappschüsse ab', () => {
    invalid(
      (s) => ({ ...s, pageObjects: [...s.pageObjects, ...s.pageObjects.slice(0, 1)] }),
      'duplicateId',
    );
    invalid(
      (s) => ({
        ...s,
        pageObjects: [{ ...def(s.pageObjects[0]), pageId: BuiltinIds.layers.text }],
      }),
      'unknownReference',
    );
    invalid(
      (s) => ({ ...s, layers: s.layers.filter((l) => l.builtinKey !== 'text') }),
      'missingBuiltinLayer',
    );
    invalid(
      (s) => ({
        ...s,
        pages: s.pages.map((p) => ({
          ...p,
          number: 1,
          functionNodeId: null,
          locationNodeId: null,
        })),
      }),
      'duplicatePageNumber',
    );
    invalid(
      (s) => ({
        ...s,
        structureNodes: [
          ...s.structureNodes,
          {
            ...def(s.structureNodes[0]),
            id: '11111111-1111-4111-8111-111111111111',
          },
        ],
      }),
      'duplicateCode',
    );
    invalid((s) => ({ ...s, settings: { ...s.settings, gridSize: 1 } }), 'outOfRange');
    invalid(
      (s) => ({
        ...s,
        settings: { ...s.settings, defaultTemplateId: '11111111-1111-4111-8111-111111111111' },
      }),
      'unknownReference',
    );
  });
});

describe('Strukturteilung (ADR 0009)', () => {
  const pageId = buildGoldenDocument().pages[0]?.id ?? '';
  const snap: DocumentSnapshot = (() => {
    const g = buildGoldenDocument();
    return {
      ...g,
      pageObjects: [...g.pageObjects, ...generatePerfObjects(g.pages[0]?.id ?? '', 10_000, 7)],
    };
  })();
  const state = must(createDocumentState(snap));

  const editCs = (s: DocumentState, i: number): ChangeSet => {
    const id = def(s.getPageObjectIds(pageId)[5_000]);
    const before = s.pageObjects.get(id) as PageObject & { kind: 'line' | 'text' | 'rectangle' };
    const after = { ...before, z: before.z } as PageObject;
    return {
      changes: [
        {
          kind: 'pageObject',
          id,
          before,
          after:
            after.kind === 'line'
              ? { ...after, end: { x: i % 1000, y: 1000 } }
              : { ...after, z: before.z },
        },
      ],
    };
  };

  it('ändert nur das betroffene Objekt; alles andere bleibt referenzgleich', () => {
    const cs = editCs(state, 3);
    const next = must(applyChangeSet(state, cs));
    const id = cs.changes[0]?.id ?? '';
    expect(next.pageObjects.get(id)).not.toBe(state.pageObjects.get(id));
    for (const [oid, o] of state.pageObjects) {
      if (oid !== id) expect(next.pageObjects.get(oid)).toBe(o);
    }
    expect(next.pages).toBe(state.pages);
    expect(next.layers).toBe(state.layers);
    expect(next.structureNodes).toBe(state.structureNodes);
    expect(next.titleBlockTemplates).toBe(state.titleBlockTemplates);
    expect(next.properties).toBe(state.properties);
    expect(next.settings).toBe(state.settings);
    expect(next.getPageObjectIds(pageId)).toBe(state.getPageObjectIds(pageId)); // Reihenfolge unverändert
    expect(next.revision).toBe(state.revision + 1);
  });

  it('Änderung eines Objekts auf einer Seite mit 10 000 Objekten: Median < 2 ms', async () => {
    // Objekt wählen, das eine Linie ist
    const lineId = def(
      state.getPageObjectIds(pageId).find((id) => state.pageObjects.get(id)?.kind === 'line'),
    );
    const line = state.pageObjects.get(lineId) as PageObject & { kind: 'line' };
    let current = state;
    let i = 0;
    const warm = (): void => {
      const before = def(current.pageObjects.get(lineId));
      const after = { ...line, end: { x: 100 + (i++ % 500), y: 200 } };
      current = must(
        applyChangeSet(current, { changes: [{ kind: 'pageObject', id: lineId, before, after }] }),
      );
    };
    for (let k = 0; k < 20; k++) warm();
    const median = await bestMedianMsSpaced(100, warm, { budget: 1.99 });
    expect(median).toBeLessThan(2);
  });

  it('Seitenindex bleibt bei Layer-/z-Änderung, Anlegen und Löschen konsistent', () => {
    const ids = state.getPageObjectIds(pageId);
    const first = def(state.pageObjects.get(def(ids[0])));
    const moved: PageObject = { ...first, layerId: BuiltinIds.layers.frame, z: 999_999 };
    const del = def(state.pageObjects.get(def(ids[10])));
    const cs: ChangeSet = {
      changes: [
        { kind: 'pageObject', id: first.id, before: first, after: moved },
        { kind: 'pageObject', id: del.id, before: del, after: null },
      ],
    };
    const next = must(applyChangeSet(state, cs));
    const fresh = must(createDocumentState(toDocumentSnapshot(next, 's', 0)));
    expect(next.getPageObjectIds(pageId)).toEqual(fresh.getPageObjectIds(pageId));
    expect(next.getPageObjectIds(pageId).length).toBe(ids.length - 1);
  });

  it('Fehler ändern nichts und liefern INVALID_DOCUMENT_CHANGE', () => {
    const id = def(state.getPageObjectIds(pageId)[0]);
    const o = def(state.pageObjects.get(id));
    const wrongBefore = applyChangeSet(state, {
      changes: [
        { kind: 'pageObject', id, before: { ...o, z: o.z + 1 }, after: { ...o, z: o.z + 2 } },
      ],
    });
    expect(wrongBefore.ok).toBe(false);
    if (!wrongBefore.ok) expect(wrongBefore.error.params?.['reason']).toBe('beforeMismatch');
    const created = applyChangeSet(state, {
      changes: [{ kind: 'pageObject', id, before: null, after: o }],
    });
    expect(created.ok).toBe(false);
    expect(applyChangeSet(state, { changes: [] })).toEqual({ ok: true, value: state });
  });
});

describe('validateChangeSet (mit Zustand)', () => {
  const state = must(createDocumentState(buildGoldenDocument()));
  const golden = buildGoldenDocument();
  const page = golden.pages[0];
  const obj = def(golden.pageObjects.find((o) => o.pageId === page?.id));
  const reason = (cs: ChangeSet, s?: DocumentState): string | null => {
    const r = validateChangeSet(cs, s);
    return r.ok ? null : String(r.error.params?.['reason']);
  };

  it('Referenzen am Ende, nicht in der Mitte', () => {
    // Seite löschen ohne Objekte → inUse
    expect(
      reason(
        { changes: [{ kind: 'page', id: page?.id ?? '', before: page ?? null, after: null }] },
        state,
      ),
    ).toBe('inUse');
    // Seite samt Objekten löschen → ok
    const objs = golden.pageObjects.filter((o) => o.pageId === page?.id);
    const cs: ChangeSet = {
      changes: [
        { kind: 'page', id: page?.id ?? '', before: page ?? null, after: null },
        ...objs.map((o) => ({ kind: 'pageObject' as const, id: o.id, before: o, after: null })),
      ],
    };
    expect(reason(cs, state)).toBeNull();
    expect(reason(cs)).toBeNull();
  });

  it('Layer: mitgelieferter Layer nicht löschbar; benutzter Layer nicht löschbar', () => {
    const graphics = golden.layers.find((l) => l.builtinKey === 'graphics');
    expect(
      reason({
        changes: [{ kind: 'layer', id: graphics?.id ?? '', before: graphics ?? null, after: null }],
      }),
    ).toBe('builtinDelete');
    const custom = golden.layers.find((l) => l.builtinKey === null);
    expect(
      reason(
        { changes: [{ kind: 'layer', id: custom?.id ?? '', before: custom ?? null, after: null }] },
        state,
      ),
    ).toBe('inUse');
    if (graphics !== undefined) {
      expect(
        reason({
          changes: [
            {
              kind: 'layer',
              id: graphics.id,
              before: graphics,
              after: { ...graphics, builtinKey: null },
            },
          ],
        }),
      ).toBe('builtinKeyChange');
    }
  });

  it('Objekte: unbekannte Seite/Layer, Doppel-(kind,id), leere und unpassende Änderungen', () => {
    const unknownLayer = {
      ...obj,
      id: '22222222-2222-4222-8222-222222222222',
      layerId: '33333333-3333-4333-8333-333333333333',
    };
    expect(
      reason(
        {
          changes: [{ kind: 'pageObject', id: unknownLayer.id, before: null, after: unknownLayer }],
        },
        state,
      ),
    ).toBe('unknownReference');
    const unknownPage = {
      ...unknownLayer,
      layerId: obj.layerId,
      pageId: '33333333-3333-4333-8333-333333333333',
    };
    expect(
      reason(
        { changes: [{ kind: 'pageObject', id: unknownPage.id, before: null, after: unknownPage }] },
        state,
      ),
    ).toBe('unknownReference');
    const ok1 = {
      kind: 'pageObject' as const,
      id: unknownPage.id,
      before: null,
      after: { ...unknownPage, pageId: obj.pageId },
    };
    expect(reason({ changes: [ok1] }, state)).toBeNull();
    expect(reason({ changes: [ok1, ok1] })).toBe('duplicateChange');
    expect(
      reason({ changes: [{ kind: 'pageObject', id: obj.id, before: null, after: null }] }),
    ).toBe('emptyChange');
    expect(
      reason({ changes: [{ kind: 'pageObject', id: 'andere', before: null, after: obj }] }),
    ).toBe('idMismatch');
    expect(
      reason({
        changes: [{ kind: 'pageObject', id: obj.id, before: null, after: { ...obj, z: 0.5 } }],
      }),
    ).toBe('notInteger');
    expect(
      reason({ changes: [{ kind: 'nope', id: 'x', before: null, after: null } as never] }),
    ).toBe('invalidEnum');
  });

  it('Eindeutigkeit: Strukturcode und Seitennummer', () => {
    const node = golden.structureNodes[0];
    if (node === undefined || page === undefined) throw new Error('fixture');
    const dup = { ...node, id: '44444444-4444-4444-8444-444444444444' };
    expect(
      reason({ changes: [{ kind: 'structureNode', id: dup.id, before: null, after: dup }] }, state),
    ).toBe('duplicateCode');
    expect(
      reason(
        {
          changes: [
            { kind: 'structureNode', id: dup.id, before: null, after: { ...dup, code: 'A2' } },
          ],
        },
        state,
      ),
    ).toBeNull();
    const dupPage = { ...page, id: '55555555-5555-4555-8555-555555555555' };
    expect(
      reason({ changes: [{ kind: 'page', id: dupPage.id, before: null, after: dupPage }] }, state),
    ).toBe('duplicatePageNumber');
    expect(
      reason(
        {
          changes: [
            { kind: 'page', id: dupPage.id, before: null, after: { ...dupPage, number: 2 } },
          ],
        },
        state,
      ),
    ).toBeNull();
  });

  it('Struktur: Zyklus, Aspektwechsel, Löschen mit Kindern oder Seitenverweis', () => {
    const [a, b] = golden.structureNodes;
    if (a === undefined || b === undefined) throw new Error('fixture');
    expect(
      reason(
        {
          changes: [
            { kind: 'structureNode', id: a.id, before: a, after: { ...a, parentId: b.id } },
          ],
        },
        state,
      ),
    ).toBe('aspectMismatch');
    expect(
      reason({ changes: [{ kind: 'structureNode', id: a.id, before: a, after: null }] }, state),
    ).toBe('inUse');
    // Zyklus: c unter a, dann a unter c
    const c = { ...a, id: '66666666-6666-4666-8666-666666666666', code: 'C1', parentId: a.id };
    const cycle = reason(
      {
        changes: [
          { kind: 'structureNode', id: c.id, before: null, after: c },
          { kind: 'structureNode', id: a.id, before: a, after: { ...a, parentId: c.id } },
        ],
      },
      state,
    );
    expect(cycle).toBe('cycle');
  });

  it('Vorlage mit builtinKey lässt sich nicht per ChangeSet anlegen', () => {
    const t = golden.titleBlockTemplates[0];
    if (t === undefined) throw new Error('fixture');
    const fake = { ...t, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', builtinKey: 'x' };
    expect(
      reason({ changes: [{ kind: 'titleBlockTemplate', id: fake.id, before: null, after: fake }] }),
    ).toBe('builtinCreate');
    const user = { ...fake, builtinKey: null };
    expect(
      reason({ changes: [{ kind: 'titleBlockTemplate', id: user.id, before: null, after: user }] }),
    ).toBeNull();
  });

  it('mitgelieferte Vorlage nicht ändern/löschen, benutzte nicht löschen', () => {
    const t = golden.titleBlockTemplates[0];
    if (t === undefined) throw new Error('fixture');
    expect(
      reason({
        changes: [{ kind: 'titleBlockTemplate', id: t.id, before: t, after: { ...t, name: 'X' } }],
      }),
    ).toBe('builtinModify');
    expect(
      reason({ changes: [{ kind: 'titleBlockTemplate', id: t.id, before: t, after: null }] }),
    ).toBe('builtinDelete');
    const copy = {
      ...t,
      id: '77777777-7777-4777-8777-777777777777',
      builtinKey: null,
      name: 'Kopie',
    };
    const withCopy = must(
      applyChangeSet(state, {
        changes: [{ kind: 'titleBlockTemplate', id: copy.id, before: null, after: copy }],
      }),
    );
    const usePage = golden.pages[0];
    if (usePage === undefined) throw new Error('fixture');
    const used = must(
      applyChangeSet(withCopy, {
        changes: [
          {
            kind: 'page',
            id: usePage.id,
            before: usePage,
            after: { ...usePage, templateId: copy.id },
          },
        ],
      }),
    );
    expect(
      reason(
        { changes: [{ kind: 'titleBlockTemplate', id: copy.id, before: copy, after: null }] },
        used,
      ),
    ).toBe('inUse');
    expect(
      reason(
        { changes: [{ kind: 'titleBlockTemplate', id: copy.id, before: copy, after: null }] },
        withCopy,
      ),
    ).toBeNull();
  });

  it('Einstellungen nicht löschbar, Vorlagenverweis muss existieren', () => {
    expect(
      reason({
        changes: [{ kind: 'settings', id: 'settings', before: state.settings, after: null }],
      }),
    ).toBe('settingsNotDeletable');
    expect(
      reason(
        {
          changes: [
            {
              kind: 'settings',
              id: 'settings',
              before: state.settings,
              after: {
                ...state.settings,
                defaultTemplateId: '88888888-8888-4888-8888-888888888888',
              },
            },
          ],
        },
        state,
      ),
    ).toBe('unknownReference');
  });

  it('Fehler tragen index und kind', () => {
    const r = validateChangeSet({
      changes: [
        { kind: 'property', id: 'customer', before: null, after: { key: 'customer', value: 'ok' } },
        {
          kind: 'property',
          id: 'x1',
          before: null,
          after: { key: 'x1', value: 5 as unknown as string },
        },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.params?.['index']).toBe(1);
      expect(r.error.params?.['kind']).toBe('property');
      expect(r.error.messageKey).toBe('errors.INVALID_DOCUMENT_CHANGE');
    }
  });
});
