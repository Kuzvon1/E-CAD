import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DefaultBomOptions,
  computeCrossReferences,
  createDocumentState,
  createPage,
  diffSnapshots,
  placeDeviceFromArticle,
  toDocumentSnapshot,
} from '@ecad/core';
import type { DocumentSnapshot, DocumentState, EntityId } from '@ecad/core/contracts';
import { createProjectStore } from '@ecad/db';
import { readProjectJson, writeProjectJson } from '@ecad/io';
import {
  applyReportTemplate,
  buildBillOfMaterials,
  formatReportTable,
  getBuiltinReportTemplate,
  prepareBomTemplate,
  reportTableToCsv,
} from '@ecad/reports';
import {
  NC,
  NO,
  article,
  assign,
  coil,
  deviceOf,
  drop,
  main,
  namesOf,
  occupancy,
} from '../../../packages/core/test/deviceFunctions/support';
import { def, must } from '../../../packages/core/test/helpers';
import { place, symbolInstances } from '../../../packages/core/test/m2helpers';
import { messagesOf } from '../../../packages/core/test/rules/check/helpers';
import { bench, lib, type Bench } from '../../../packages/core/test/wiring/placementHelpers';
import { storeOptions } from '../../../packages/db/test/helpers';
import { articleContext } from '../../../packages/reports/test/articles';

/**
 * M14 T9, B1 und B2 über alle Pakete: Aus „Gerät einfügen“ folgen Stückliste (Bericht) und Querverweise ohne
 * Handeingabe, und Projektdatei wie JSON-Ordner geben genau das wieder.
 */

/** Schütz mit Artikel; Spule und Hauptkontakte auf Blatt 1, Hilfskontakte auf Blatt 2. */
function contactor() {
  const b = bench('b1');
  must(
    b.editor.execute(
      placeDeviceFromArticle({
        place: place(b.pageId, lib('coil.contactor'), { type: 'new' }),
        article: {
          article: article('SCH', [coil(), main('1/2 3/4 5/6'), ...NO('13/14'), ...NC('21/22')]),
          quantity: 1000,
        },
      }),
    ),
  );
  const coilSymbol = def(symbolInstances(b.state())[0]);
  const k1 = deviceOf(coilSymbol);
  drop(b, 'contactor.main.3p', k1);
  must(b.editor.execute(createPage({ title: 'Steuerung' })));
  const pageId = def([...b.state().pages.keys()].find((id) => id !== b.pageId));
  const second: Bench = { ...b, pageId };
  const contacts = [drop(second, 'contact.no', k1), drop(second, 'contact.nc', k1)];
  return { b, k1, coilSymbol, contacts };
}
const snapshotOf = (b: Bench): DocumentSnapshot => toDocumentSnapshot(b.state(), '', 0);

/** Stückliste, wie sie der Bericht zeigt und als CSV schreibt. */
function bom(state: DocumentState): readonly (readonly string[])[] {
  const options = { ...DefaultBomOptions, grouping: 'none' } as const;
  const model = buildBillOfMaterials(articleContext(undefined, undefined, state), options);
  const builtin = getBuiltinReportTemplate('billOfMaterials', 'de');
  const template = prepareBomTemplate({
    ...builtin,
    options: { ...builtin.options, grouping: 'none' },
  });
  const table = formatReportTable(model, { language: 'de', decimalSeparator: ',' });
  const { rows } = reportTableToCsv(applyReportTemplate(table, template));
  return rows.map((r) => r.map(String));
}

const mirror = (state: DocumentState, id: EntityId) => {
  const m = computeCrossReferences(state).getObjectReferences(id)?.contactMirror;
  const list = (entries: readonly { readonly connectionNames: readonly string[] }[] = []) =>
    entries.map((e) => e.connectionNames.join('/'));
  return [list(m?.main.no), list(m?.auxiliary.no), list(m?.auxiliary.nc)];
};

let root = '';
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ecad-m14accept-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('B1 und B2 über alle Pakete', () => {
  it('Stückliste nennt jeden Artikel einmal am Gerät, Querverweise zeigen jeden Kontakt', () => {
    const { b, k1, coilSymbol, contacts } = contactor();
    const rowOf = (order: string) => bom(b.state()).filter((r) => r.includes(order));
    expect(rowOf('SCH')).toHaveLength(1);
    expect(rowOf('SCH')[0]).toEqual(expect.arrayContaining(['-K1', '1']));
    expect(mirror(b.state(), coilSymbol.id)).toEqual([['1/2', '3/4', '5/6'], ['13/14'], ['21/22']]);
    const references = computeCrossReferences(b.state());
    for (const c of contacts) {
      // Jeder Kontakt verweist zurück auf die Spule.
      expect(JSON.stringify(references.getObjectReferences(c.id))).toContain(coilSymbol.id);
    }
    // B2: Block dazu, zwei Schließer passen, der dritte wird gemeldet.
    assign(b, k1, article('BLOCK', NO('53/54 63/64')));
    for (let i = 0; i < 2; i++) drop(b, 'contact.no', k1);
    expect(messagesOf(b.state(), 'article.contactsExceeded')).toEqual([]);
    const third = drop(b, 'contact.no', k1);
    const messages = messagesOf(b.state(), 'article.contactsExceeded');
    expect(messages).toHaveLength(1);
    expect(JSON.stringify(messages[0])).toContain(third.id);
    for (const order of ['SCH', 'BLOCK']) {
      expect(rowOf(order)).toHaveLength(1);
      expect(rowOf(order)[0]).toEqual(expect.arrayContaining(['-K1', '1']));
    }
  });

  it('JSON-Ordner und Projektdatei: gleicher Inhalt, gleiche Belegung, gleiche Stückliste', async () => {
    const { b, k1, coilSymbol } = contactor();
    assign(b, k1, article('BLOCK', NO('53/54 63/64')));
    const before = snapshotOf(b);

    const files = must(writeProjectJson({ name: 'B1', description: '', snapshot: before }));
    const read = must(readProjectJson(files)).snapshot;

    const store = createProjectStore(storeOptions(root));
    const session = must(await store.createNew({ name: 'B1' }));
    const empty = must(await session.loadDocument());
    must(
      await session.applyChanges({
        sessionId: session.sessionId,
        baseRevision: empty.revision,
        changeSet: must(diffSnapshots(empty, before)),
      }),
    );
    const path = join(root, 'b1.ecad');
    must(await session.saveAs(path));
    await session.close();
    const opened = must(await store.open(path)).session;
    const loaded = must(await opened.loadDocument());
    await opened.close();

    const names = (x: Bench) =>
      symbolInstances(x.state())
        .map((i) => namesOf(x, i.id))
        .sort();
    for (const snapshot of [read, loaded]) {
      const state = must(createDocumentState(snapshot));
      const again: Bench = { ...b, state: () => state };
      expect(must(diffSnapshots(before, snapshot)).changes).toEqual([]);
      expect(occupancy(again, k1)).toEqual(occupancy(b, k1));
      expect(occupancy(again, k1).free).toEqual(['53/54', '63/64']);
      expect(names(again)).toEqual(names(b));
      expect(bom(state)).toEqual(bom(b.state()));
      expect(mirror(state, coilSymbol.id)).toEqual(mirror(b.state(), coilSymbol.id));
    }
  });
});
