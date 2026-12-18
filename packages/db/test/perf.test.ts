import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProjectStore } from '../src/index';
import { makeTempDir, removeDir, storeOptions } from './helpers';

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

describe('Performance-Smoketest (großzügige Schranken, gibt Messwerte aus)', () => {
  it('Neu + Speichern + Öffnen + Schließen (Median aus 20 Läufen)', async () => {
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const path = join(root, `p${i}.ecad`);
      const t0 = performance.now();
      const store = createProjectStore(storeOptions(root));
      const c = await store.createNew({ name: `Projekt ${i}`, description: 'x'.repeat(4000) });
      if (!c.ok) throw new Error(c.error.code);
      const sv = await c.value.saveAs(path);
      if (!sv.ok) throw new Error(sv.error.code);
      await c.value.close();
      const o = await store.open(path);
      if (!o.ok) throw new Error(o.error.code);
      await o.value.session.close();
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)] ?? 0;
    // eslint-disable-next-line no-console
    console.log(
      `PERF neu+speichern+öffnen+schließen: median=${median.toFixed(1)}ms min=${times[0]?.toFixed(1)}ms max=${times[times.length - 1]?.toFixed(1)}ms`,
    );
    expect(median).toBeLessThan(1000);
  });
});
