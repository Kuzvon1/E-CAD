import { describe, expect, it } from 'vitest';
import type { DesignationStyle } from '../src/contracts/document';
import {
  buildPageTree,
  createDocumentEditor,
  createDocumentState,
  createObjects,
  createPage,
  createStructureNode,
  deletePage,
  flattenPageTree,
  getOrderedPages,
  moveObjects,
  setProjectProperty,
  bindPageQueries,
  approximateTextMetrics,
  deleteObjects,
  updateObjects,
} from '../src/index';
import {
  formatDesignation,
  formatPageDesignation,
  normalizeStructureCode,
  parseDesignation,
  parsePageDesignation,
  validateStructureCode,
} from '../src/rules/index';
import {
  buildEmptySnapshot,
  buildGoldenDocument,
  createRng,
  createSequentialIdGenerator,
} from '../src/test-support/index';
import { canon, def, must, nowMs } from './helpers';

const styles: DesignationStyle[] = ['repeatPrefix', 'dotSeparated'];
const stroke = { color: null, width: 2, lineType: null } as const;

function newEditor(now: () => number = () => 0) {
  const editor = createDocumentEditor(must(createDocumentState(buildEmptySnapshot())), {
    generateId: createSequentialIdGenerator('ec'),
    now,
  });
  const pageId = def(must(editor.execute(createPage({}))).changes[0]).id;
  return { editor, pageId };
}

const line = (pageId: string, x: number) =>
  ({
    kind: 'line',
    pageId,
    start: { x, y: 0 },
    end: { x: x + 1000, y: 0 },
    stroke,
  }) as const;

describe('Kennzeichen: Grenzfälle', () => {
  it('Länge: 16 Zeichen gültig, 17 und 0 ungültig', () => {
    const ok16 = `A${'1'.repeat(15)}`;
    expect(validateStructureCode(ok16, 'function').ok).toBe(true);
    expect(validateStructureCode(`${ok16}1`, 'function')).toMatchObject({
      ok: false,
      reason: 'tooLong',
    });
    expect(validateStructureCode('', 'location')).toMatchObject({ ok: false, reason: 'empty' });
  });

  it.each([
    ['A 1', 'invalidChar'],
    ['A-1', 'invalidChar'],
    ['A.1', 'invalidChar'],
    ['A=1', 'invalidChar'],
    ['A+1', 'invalidChar'],
    ['A\u00a01', 'invalidChar'],
    ['A\t1', 'invalidChar'],
    ['A\n', 'invalidChar'],
    ['A\u0000', 'invalidChar'],
    ['\uff21\uff11', 'invalidChar'], // vollbreite Ziffern/Buchstaben
    ['A\u{1f600}', 'invalidChar'],
    ['A1\u0301', 'invalidChar'], // kombinierendes Zeichen
    ['1A', 'mustStartWithLetter'],
    ['9', 'mustStartWithLetter'],
    ['ä1', 'umlaut'],
    ['STRß', 'umlaut'],
    ['abc', 'lowercase'],
  ])('ungültig: %j → %s', (code, reason) => {
    const r = validateStructureCode(code, 'function');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe(reason);
  });

  it('Umlaut-Vorschlag nur, wenn die Umschrift selbst gültig ist', () => {
    const good = validateStructureCode('Ü1', 'function');
    expect(good).toMatchObject({ ok: false, reason: 'umlaut', suggestion: 'UE1' });
    const bad = validateStructureCode('Ü-1', 'function');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.suggestion).toBeUndefined();
    expect(normalizeStructureCode('  groß  ')).toBe('GROSS');
  });

  it('Umlaut-Codes werden vom Command abgelehnt, ohne den Zustand zu ändern', () => {
    const { editor } = newEditor();
    const before = canon(editor.getState());
    const r = editor.execute(createStructureNode({ aspect: 'function', code: 'MÜLL' }));
    expect(r.ok).toBe(false);
    expect(canon(editor.getState())).toBe(before);
  });

  it('Produkt: I und O liefern nur einen Hinweis, kein Fehler', () => {
    expect(validateStructureCode('K1O', 'product')).toMatchObject({
      ok: true,
      hint: { reason: 'ambiguousLetter' },
    });
    expect(validateStructureCode('K1O', 'function')).toEqual({ ok: true });
  });

  it('Property-Test (Seed fest): Parse∘Format ist die Identität für zufällige gültige Ketten', () => {
    const source = createRng(20_260_101);
    const rng = () => source.next();
    const aspects = ['function', 'location', 'product'] as const;
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const alnum = `${letters}0123456789`;
    const pick = (s: string) => s[Math.floor(rng() * s.length)] ?? 'A';
    for (let i = 0; i < 500; i++) {
      const count = 1 + Math.floor(rng() * 6);
      const nodes = Array.from({ length: count }, () => {
        const len = 1 + Math.floor(rng() * 16);
        let code = pick(letters);
        for (let k = 1; k < len; k++) code += pick(alnum);
        return { aspect: aspects[Math.floor(rng() * 3)] ?? 'function', code };
      });
      for (const style of styles) {
        const text = formatDesignation(nodes, style);
        const parsed = parseDesignation(text, style);
        expect(parsed.ok, text).toBe(true);
        if (parsed.ok) expect(formatDesignation(parsed.nodes, style)).toBe(text);
      }
    }
  });

  it('parseDesignation: Leer, nur Präfix, doppelte Präfixe, Leerzeichen und Müll melden Fehler mit Position', () => {
    for (const style of styles) {
      for (const text of [
        '',
        '=',
        '==A',
        '=A=',
        '= A',
        '=A +B',
        '=a1',
        '=A1\n',
        '=Ä1',
        '#A',
        'A1',
      ]) {
        const r = parseDesignation(text, style);
        expect(r.ok, JSON.stringify(text)).toBe(false);
        if (!r.ok) {
          expect(r.position).toBeGreaterThanOrEqual(0);
          expect(r.position).toBeLessThanOrEqual(text.length);
          expect(r.messageKey.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('parseDesignation: sehr lange Eingaben bleiben schnell (kein katastrophales Backtracking)', () => {
    const t0 = nowMs();
    for (const style of styles) {
      parseDesignation(`=${'A'.repeat(200_000)}`, style);
      parseDesignation(`${'=A'.repeat(50_000)}!`, style);
      parseDesignation(`=A${'.A'.repeat(50_000)}!`, style);
    }
    expect(nowMs() - t0).toBeLessThan(1_500);
  });

  it('Seitenkennzeichnung: ohne Ketten, Nummer 0, negativ und überlang', () => {
    for (const style of styles) {
      expect(formatPageDesignation([], [], 7, style)).toBe('/7');
      expect(parsePageDesignation('/7', style)).toMatchObject({
        ok: true,
        functionChain: [],
        locationChain: [],
        pageNumber: 7,
      });
      for (const bad of [
        '/0',
        '/-1',
        '/',
        '=A1',
        '=A1+S1/',
        '=A1+S1/x',
        '=A1/1/2',
        '/1.5',
        '/99999999999999999999',
      ]) {
        expect(parsePageDesignation(bad, style).ok, bad).toBe(false);
      }
    }
  });
});

describe('Undo: Zeitfenster und Limit', () => {
  const move = (id: string) => moveObjects([id], 10, 0, 'k');

  it('Zusammenfassen: genau am Fensterrand (1000 ms) noch ja, 1001 ms nicht', () => {
    let t = 0;
    const { editor, pageId } = newEditor(() => t);
    const id = def(must(editor.execute(createObjects([line(pageId, 0)]))).changes[0]).id;
    must(editor.execute(move(id)));
    t = 1_000;
    must(editor.execute(move(id)));
    must(editor.undo());
    expect(editor.undoLabelKey()).toBe('commands.drawLine');

    t = 10_000;
    must(editor.redo());
    must(editor.execute(move(id)));
    t = 11_001;
    must(editor.execute(move(id)));
    must(editor.undo());
    expect(editor.undoLabelKey()).toBe('commands.moveObjects');
  });

  it('das Fenster gleitet: Schritte alle 900 ms bleiben ein einziger Eintrag', () => {
    let t = 0;
    const { editor, pageId } = newEditor(() => t);
    const id = def(must(editor.execute(createObjects([line(pageId, 0)]))).changes[0]).id;
    for (let i = 0; i < 20; i++) {
      t += 900;
      must(editor.execute(move(id)));
    }
    must(editor.undo());
    expect(editor.undoLabelKey()).toBe('commands.drawLine');
    expect(editor.canUndo()).toBe(true);
  });

  it('Zusammenfassen über andere Schritte hinweg gibt es nicht', () => {
    const t = 0;
    const { editor, pageId } = newEditor(() => t);
    const id = def(must(editor.execute(createObjects([line(pageId, 0)]))).changes[0]).id;
    must(editor.execute(move(id)));
    must(editor.execute(setProjectProperty('customer', 'x')));
    must(editor.execute(move(id)));
    let n = 0;
    while (editor.canUndo()) {
      must(editor.undo());
      n++;
    }
    expect(n).toBe(5); // Seite, Linie, Move, Eigenschaft, Move
  });

  it('Limit 500: 600 zusammengefasste Moves belegen nur einen Eintrag und verdrängen nichts', () => {
    const { editor, pageId } = newEditor(() => 0);
    const id = def(must(editor.execute(createObjects([line(pageId, 0)]))).changes[0]).id;
    for (let i = 0; i < 600; i++) must(editor.execute(move(id)));
    let n = 0;
    while (editor.canUndo()) {
      must(editor.undo());
      n++;
    }
    expect(n).toBe(3);
  });

  it('Limit 500: nach 500 Schritten noch nichts verloren, Schritt 501 verdrängt den ältesten; Redo bleibt konsistent', () => {
    const { editor } = newEditor(() => 0);
    // newEditor hat bereits 1 Eintrag (Seite)
    for (let i = 0; i < 499; i++) must(editor.execute(setProjectProperty('k', `v${String(i)}`)));
    expect(editor.getState().pages.size).toBe(1);
    let steps = 0;
    for (; editor.canUndo(); steps++) must(editor.undo());
    expect(steps).toBe(500);
    expect(editor.getState().pages.size).toBe(0);
    for (let i = 0; i < 500; i++) must(editor.redo());
    expect(editor.canRedo()).toBe(false);
    must(editor.execute(setProjectProperty('k', 'letzter')));
    steps = 0;
    for (; editor.canUndo(); steps++) must(editor.undo());
    expect(steps).toBe(500);
    // Die Seite ist nun der verdrängte Eintrag und bleibt bestehen.
    expect(editor.getState().pages.size).toBe(1);
  });

  it('Undo und Redo bei leerem Stapel sind keine Fehler und ändern nichts', () => {
    const { editor } = newEditor();
    while (editor.canUndo()) must(editor.undo());
    const empty = canon(editor.getState());
    expect(must(editor.undo())).toBeNull();
    expect(must(editor.undo())).toBeNull();
    expect(canon(editor.getState())).toBe(empty);
    while (editor.canRedo()) must(editor.redo());
    const full = canon(editor.getState());
    expect(must(editor.redo())).toBeNull();
    expect(canon(editor.getState())).toBe(full);
    expect(full).not.toBe(empty);
  });
});

describe('R-Baum: Löschen und Verschieben über Commands, Undo und Redo', () => {
  it('Trefferbereich folgt Löschen, Verschieben, Undo und Redo; gelöschte Seite liefert nichts', () => {
    const { editor, pageId } = newEditor();
    const q = bindPageQueries(editor, approximateTextMetrics);
    const ids = [0, 5000, 10_000].map(
      (x) => def(must(editor.execute(createObjects([line(pageId, x)]))).changes[0]).id,
    );
    const hit = (x: number) => q.hitTest(pageId, { x, y: 0 }, 20).map((h) => h.objectId);
    expect(hit(500)).toEqual([ids[0]]);

    must(editor.execute(deleteObjects([ids[0] ?? ''])));
    expect(hit(500)).toEqual([]);
    must(editor.undo());
    expect(hit(500)).toEqual([ids[0]]);
    must(editor.redo());
    expect(hit(500)).toEqual([]);
    must(editor.undo());

    must(editor.execute(moveObjects([ids[1] ?? ''], 0, 5000)));
    expect(hit(5500)).toEqual([]);
    expect(q.hitTest(pageId, { x: 5500, y: 5000 }, 20).map((h) => h.objectId)).toEqual([ids[1]]);
    must(editor.undo());
    expect(hit(5500)).toEqual([ids[1]]);

    // Verschieben aller auf einmal, dann Seite löschen
    must(editor.execute(moveObjects(ids, 100_000, 0)));
    expect(hit(500)).toEqual([]);
    expect(hit(100_500)).toEqual([ids[0]]);
    must(editor.execute(deletePage(pageId)));
    expect(q.hitTest(pageId, { x: 100_500, y: 0 }, 20)).toEqual([]);
    must(editor.undo());
    expect(hit(100_500)).toEqual([ids[0]]);
  });

  it('Änderung von Eckpunkten über updateObjects verschiebt den Hüllkörper (kein veralteter Eintrag)', () => {
    const { editor, pageId } = newEditor();
    const q = bindPageQueries(editor, approximateTextMetrics);
    const id = def(must(editor.execute(createObjects([line(pageId, 0)]))).changes[0]).id;
    must(
      editor.execute(
        updateObjects([{ id, patch: { start: { x: 50_000, y: 0 }, end: { x: 51_000, y: 0 } } }]),
      ),
    );
    expect(q.hitTest(pageId, { x: 500, y: 0 }, 20)).toEqual([]);
    expect(q.hitTest(pageId, { x: 50_500, y: 0 }, 20).map((h) => h.objectId)).toEqual([id]);
  });
});

describe('Seitenbaum: große Projekte und Sonderfälle', () => {
  it('600 Seiten: Baum und Blattzählung stimmen, Aufbau schnell', () => {
    const { editor } = newEditor();
    const fn = def(
      must(editor.execute(createStructureNode({ aspect: 'function', code: 'A1' }))).changes[0],
    ).id;
    const loc = def(
      must(editor.execute(createStructureNode({ aspect: 'location', code: 'S1' }))).changes[0],
    ).id;
    for (let i = 0; i < 599; i++) {
      must(
        editor.execute(
          createPage(
            i % 3 === 0
              ? { functionNodeId: fn, locationNodeId: loc }
              : i % 3 === 1
                ? { functionNodeId: fn }
                : {},
          ),
        ),
      );
    }
    const state = editor.getState();
    expect(state.pages.size).toBe(600);
    const t0 = nowMs();
    const tree = buildPageTree(state);
    const ms = nowMs() - t0;
    expect(ms).toBeLessThan(500);
    expect(tree.pageCount).toBe(600);
    const flat = flattenPageTree(tree);
    expect(flat.map((p) => p.index)).toEqual(Array.from({ length: 600 }, (_, i) => i + 1));
    expect(new Set(flat.map((p) => p.pageId)).size).toBe(600);
    expect(getOrderedPages(state).map((p) => p.id)).toEqual(flat.map((p) => p.pageId));
    // Seitennummern je Funktion/Ort fortlaufend vergeben
    const nums = flat.filter((p) => p.designation.startsWith('=A1+S1/')).map((p) => p.number);
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('Löschen der letzten Seite und Undo: Baum und Reihenfolge stimmen wieder', () => {
    const { editor } = newEditor();
    const second = def(must(editor.execute(createPage({}))).changes[0]).id;
    expect(buildPageTree(editor.getState()).pageCount).toBe(2);
    must(editor.execute(deletePage(second)));
    expect(buildPageTree(editor.getState()).pageCount).toBe(1);
    must(editor.undo());
    expect(buildPageTree(editor.getState()).pageCount).toBe(2);
  });

  it('leeres Projekt: leerer Baum', () => {
    const state = must(createDocumentState(buildEmptySnapshot()));
    const tree = buildPageTree(state);
    expect(tree.pageCount).toBe(0);
    expect(tree.roots).toEqual([]);
    expect(flattenPageTree(tree)).toEqual([]);
  });

  it('Golden-Dokument: Seitenbaum ist deterministisch', () => {
    const a = must(createDocumentState(buildGoldenDocument()));
    const b = must(createDocumentState(buildGoldenDocument()));
    expect(JSON.stringify(buildPageTree(a))).toBe(JSON.stringify(buildPageTree(b)));
  });
});
