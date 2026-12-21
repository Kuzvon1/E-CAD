/* eslint-disable no-console -- Messwerte der Budgets ausgeben */
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArticleLibraryLimits, type ArticleData } from '@ecad/core';
import { createArticleLibraryStore } from '../src/articleLibrary/index';
import { fixedNow, makeTempDir, memoryLogger, removeDir } from './helpers';

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  for (const s of opened.splice(0)) s.close();
  await removeDir(root);
});

const groups = ['Schütze', 'Taster', 'Relais', 'Klemmen', 'Leitungen', 'Schalter', 'Sicherungen'];
const makers = ['Nord', 'Süd', 'Ost', 'West'];

function gen(n: number, from = 0): ArticleData[] {
  return Array.from({ length: n }, (_, i) => {
    const k = from + i;
    return {
      manufacturer: `Beispielwerk ${makers[k % 4] ?? 'Nord'}`,
      orderNumber: `ART-${String(k).padStart(6, '0')}`,
      typeDesignation: `Typ ${String(k % 977)}`,
      description: `Bauteil ${groups[k % groups.length] ?? ''} Nummer ${String(k)} 24 V DC`,
      category: groups[k % groups.length] ?? '',
      unit: 'piece',
      price: { amount: 10_000 + k, currency: 'EUR' },
      dimensions: { width: 1800, height: 9000, depth: 6000 },
      datasheetUrl: `https://example.invalid/${String(k)}.pdf`,
      eclassCode: `27-${String(10 + (k % 40))}-${String(k % 90).padStart(2, '0')}-01`,
      eclassVersion: '14.0',
      accessories: [],
      properties: { color: k % 2 === 0 ? 'grau' : 'rot' },
    };
  });
}

/**
 * Bester von mehreren Läufen (STATUS: Zeitmessungen in Unit-Tests), Budgets unverändert: mindestens
 * `minRuns`; über dem Budget wird mit Pausen bis `windowMs` weiter gemessen, damit auch ein Lauf außerhalb
 * der Spitzenlast paralleler Test-Worker dabei ist.
 */
async function bestMs(minRuns: number, windowMs: number, budget: number, f: () => void) {
  let best = Number.POSITIVE_INFINITY;
  const start = performance.now();
  for (let i = 0; i < minRuns || (best >= budget && performance.now() - start < windowMs); i++) {
    if (i >= minRuns) await new Promise<void>((resolve) => setTimeout(resolve, 500));
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

/** Offene Sitzungen auch bei Testfehlern schließen (sonst EBUSY beim Aufräumen unter Windows). */
const opened: { close(): void }[] = [];

describe('Budgets (ArticleLibraryLimits)', () => {
  it('Import von 20 000 Artikeln in einer Transaktion', () => {
    const store = createArticleLibraryStore({ logger: memoryLogger(), now: () => fixedNow });
    const s = store.open(join(root, 'a.ecadparts'), { createIfMissing: true });
    if (!s.ok) throw new Error(s.error.code);
    opened.push(s.value);
    const records = gen(20_000);
    const t0 = performance.now();
    const r = s.value.upsert(records, 'addNew');
    const tNew = performance.now() - t0;
    expect(r.ok && r.value.added).toBe(20_000);
    const t1 = performance.now();
    const r2 = s.value.upsert(records, 'addAndUpdate');
    const tSame = performance.now() - t1;
    expect(r2.ok && r2.value.unchanged).toBe(20_000);
    console.log(`import 20k: neu ${tNew.toFixed(0)} ms, unveraendert ${tSame.toFixed(0)} ms`);
    expect(tNew).toBeLessThan(ArticleLibraryLimits.import20kBudgetMs);
    expect(tSame).toBeLessThan(ArticleLibraryLimits.import20kBudgetMs);
    s.value.close();
  }, 60_000);

  it('Suche über 100 000 Artikel (bester Lauf)', async () => {
    const store = createArticleLibraryStore({ logger: memoryLogger(), now: () => fixedNow });
    const s = store.open(join(root, 'b.ecadparts'), { createIfMissing: true });
    if (!s.ok) throw new Error(s.error.code);
    const lib = s.value;
    opened.push(lib);
    const t0 = performance.now();
    for (let from = 0; from < 100_000; from += 50_000) {
      const r = lib.upsert(gen(50_000, from), 'addNew');
      if (!r.ok) throw new Error(r.error.code);
    }
    console.log(`import 100k: ${(performance.now() - t0).toFixed(0)} ms`);
    const queries = [
      { text: 'schütz 24', offset: 0, limit: 50 },
      { text: 'bauteil', offset: 500, limit: 50 },
      { text: 'relais nummer 7', manufacturer: 'Beispielwerk Süd', offset: 0, limit: 100 },
      { text: '', category: 'Klemmen', eclassPrefix: '27-15', offset: 0, limit: 500 },
      { text: 'art-09999', offset: 0, limit: 50 },
    ];
    const per: string[] = [];
    const bests: number[] = [];
    for (const query of queries) {
      const best = await bestMs(7, 45_000, ArticleLibraryLimits.searchBudgetMs, () => {
        const r = lib.search(query);
        expect(r.ok).toBe(true);
      });
      bests.push(best);
      per.push(`${query.text || '(leer)'}: ${best.toFixed(1)} ms`);
    }
    console.log(`search 100k bester Lauf: ${per.join('; ')}`);
    // Zur Information: sehr tiefes Blättern (Offset 50 000, alle Treffer) wird gemessen, nicht begrenzt.
    const deep = await bestMs(3, 0, Number.POSITIVE_INFINITY, () => {
      lib.search({ text: 'bauteil', offset: 50_000, limit: 50 });
    });
    console.log(`search 100k tiefes Blaettern (Offset 50000): ${deep.toFixed(0)} ms`);
    for (const m of bests) expect(m).toBeLessThan(ArticleLibraryLimits.searchBudgetMs);
    lib.close();
  }, 180_000);
});
