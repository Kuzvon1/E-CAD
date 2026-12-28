import { describe, expect, it } from 'vitest';
import { createResponseGate, ResponseBudget } from './responseBudget';

function clock() {
  let now = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    sleep: (ms: number) => {
      sleeps.push(ms);
      now += ms;
      return Promise.resolve();
    },
  };
}

describe('Vorrat für Antworten (Review M11 W5)', () => {
  it('lässt ehrliche Abfragen nur kurz pausieren', async () => {
    const c = clock();
    const gate = createResponseGate(c);
    for (let i = 0; i < 4; i++) {
      await gate.run('a', () => {
        c.advance(170);
        return Promise.resolve(13 * 1024 * 1024);
      });
    }
    expect(c.sleeps).toEqual([170, 170, 170, 170]);
  });

  it('verzögert bei leerem Vorrat statt abzulehnen und hält die Auslastung niedrig', async () => {
    const c = clock();
    const gate = createResponseGate(c);
    let done = 0;
    for (let i = 0; i < 100; i++) {
      await gate.run('a', () => {
        c.advance(170);
        done++;
        return Promise.resolve(13 * 1024 * 1024);
      });
    }
    expect(done).toBe(100);
    const worked = 100 * 170;
    // Nach dem Vorrat höchstens die Nachfüllung an Rechenzeit.
    expect(worked).toBeLessThanOrEqual(
      ResponseBudget.workMs + (c.now() / 1_000) * ResponseBudget.workMsPerSecond + 170,
    );
  });

  it('nimmt die Instanzen reihum dran, ein Angreifer hungert niemanden aus (Review M11 N15)', async () => {
    const gate = createResponseGate(clock());
    const order: string[] = [];
    const job = (key: string) => () => {
      order.push(key);
      return Promise.resolve(30 * 1024 * 1024);
    };
    const jobs = ['x', 'y', 'z'].flatMap((key) =>
      Array.from({ length: 30 }, () => gate.run(key, job(key))),
    );
    jobs.push(gate.run('ehrlich', job('ehrlich')));
    await Promise.all(jobs);
    // Vor ihm höchstens je eine Anfrage der anderen (und die schon laufende).
    expect(order.indexOf('ehrlich')).toBeLessThanOrEqual(4);
    expect(order).toHaveLength(91);
  });

  it('führt nie zwei gleichzeitig aus', async () => {
    const gate = createResponseGate(clock());
    let running = 0;
    let most = 0;
    const work = async (): Promise<number> => {
      most = Math.max(most, ++running);
      await Promise.resolve();
      running--;
      return 1;
    };
    await Promise.all(Array.from({ length: 10 }, (_, i) => gate.run(String(i % 3), work)));
    expect(most).toBe(1);
  });
});
