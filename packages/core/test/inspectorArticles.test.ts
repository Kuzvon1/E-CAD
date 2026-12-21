import { describe, expect, it } from 'vitest';
import type {
  DocumentState,
  PropertyField,
  PropertyTarget,
  SymbolInstanceObject,
} from '../src/index';
import {
  buildArticlePropertyGroup,
  buildPropertySheet,
  createOwnerArticleEditCommand,
  createPropertyEditCommand,
  createStateDesignationFormatter,
} from '../src/index';
import { articleEditor, expectLoadable, goldenArticles } from './articlesHelpers';
import { def, must } from './helpers';

const ids = goldenArticles().ids;

function fields(state: DocumentState, target: PropertyTarget): Map<string, PropertyField> {
  const sheet = buildPropertySheet(state, target, {
    formatDesignation: createStateDesignationFormatter(state),
  });
  return new Map(
    sheet.groups
      .filter((g) => g.id === 'article')
      .flatMap((g) => g.fields.map((f) => [f.key, f] as const)),
  );
}

describe('Eigenschaftenfenster: Gruppe „Artikel“', () => {
  it('Betriebsmittel: eigene Artikel in Zuordnungsreihenfolge, Menge änderbar', () => {
    const e = articleEditor();
    const s = e.getState();
    const f = fields(s, { type: 'device', id: def(ids.devices['P1']) });
    const names = [...f.values()]
      .filter((x) => x.key.endsWith('.name'))
      .map((x) => x.value as string);
    expect(names).toHaveLength(3);
    expect(names[0]).toContain('BWS-ML-KOPF-GN');
    const qty = def([...f.values()].find((x) => x.key.endsWith('.quantity')));
    expect(qty).toMatchObject({ value: 1000, readOnly: false, type: 'integer', min: 1 });
    const cmd = must(
      createPropertyEditCommand({ type: 'device', id: def(ids.devices['P1']) }, [
        { key: qty.key, value: 3000 },
      ]),
    );
    const cs = must(e.execute(cmd));
    expect(cs.changes.map((c) => c.kind)).toEqual(['articleAssignment']);
    expect(e.getState().articleAssignments.get(def(qty.key.split('.')[1]))?.quantity).toBe(3000);
    must(e.undo());
    expect(e.getState()).toBeDefined();
    expectLoadable(e.getState());
  });

  it('Zubehör erscheint schreibgeschützt mit Herkunft Zubehör', () => {
    const s = articleEditor().getState();
    const f = fields(s, { type: 'device', id: def(ids.devices['K1']) });
    const origins = [...f.values()].filter((x) => x.key.endsWith('.origin')).map((x) => x.value);
    expect(origins).toEqual(['own', 'accessory']);
    const accQty = [...f.values()].filter((x) => x.key.endsWith('.quantity'))[1];
    expect(def(accQty).readOnly).toBe(true);
  });

  it('Kabel erbt vom Typ: schreibgeschützt, ausgerechnete Menge sichtbar; Änderung abgelehnt', () => {
    const e = articleEditor();
    const target: PropertyTarget = { type: 'device', id: def(ids.devices['W1']) };
    const f = fields(e.getState(), target);
    expect([...f.values()].find((x) => x.key.endsWith('.origin'))?.value).toBe('cableType');
    const qty = def([...f.values()].find((x) => x.key.endsWith('.quantity')));
    expect(qty.readOnly).toBe(true);
    expect([...f.values()].find((x) => x.key.endsWith('.resolved'))?.value).toBe(12_000);
    const cmd = must(createPropertyEditCommand(target, [{ key: qty.key, value: 2000 }]));
    const r = e.execute(cmd);
    expect(r.ok).toBe(false);
  });

  it('Klemmen-Darstellung: Artikel der Klemme (vom Typ, schreibgeschützt)', () => {
    const s = articleEditor().getState();
    const x2 = def(s.getStripByDevice(def(ids.devices['X2'])));
    const inst = def(
      [...s.pageObjects.values()].find(
        (o): o is SymbolInstanceObject =>
          o.kind === 'symbol' &&
          Object.values(o.stripAssignments ?? {}).some(
            (r) => s.stripEntries.get(r.entryId)?.stripId === x2.id,
          ),
      ),
    );
    const f = fields(s, { type: 'objects', ids: [inst.id] });
    expect([...f.values()].find((x) => x.key.endsWith('.origin'))?.value).toBe('terminalType');
    expect([...f.values()].find((x) => x.key.endsWith('.quantity'))?.readOnly).toBe(true);
  });

  it('Mehrfachauswahl verschiedener Betriebsmittel zeigt keine Artikelgruppe', () => {
    const s = articleEditor().getState();
    const objs = [...s.pageObjects.values()].filter(
      (o): o is SymbolInstanceObject =>
        o.kind === 'symbol' &&
        (o.deviceId === ids.devices['Q1'] || o.deviceId === ids.devices['F1']),
    );
    expect(fields(s, { type: 'objects', ids: objs.map((o) => o.id) }).size).toBe(0);
  });

  it('Typen: Gruppe über buildArticlePropertyGroup, Menge über createOwnerArticleEditCommand', () => {
    const e = articleEditor();
    const type = def(
      [...e.getState().terminalTypes.values()].find((t) => t.name === 'Durchgangsklemme 2,5 mm²'),
    );
    const owner = { kind: 'terminalType' as const, id: type.id };
    const group = def(buildArticlePropertyGroup(e.getState(), owner));
    expect(group.id).toBe('article');
    const qty = def(group.fields.find((x) => x.key.endsWith('.quantity')));
    must(e.execute(must(createOwnerArticleEditCommand(owner, [{ key: qty.key, value: 2000 }]))));
    expect(e.getState().articleAssignments.get(def(qty.key.split('.')[1]))?.quantity).toBe(2000);
    expect(createOwnerArticleEditCommand(owner, [{ key: 'article.x.name', value: 'a' }]).ok).toBe(
      false,
    );
    const bad = must(createOwnerArticleEditCommand(owner, [{ key: qty.key, value: 0 }]));
    expect(e.execute(bad).ok).toBe(false);
  });
});
