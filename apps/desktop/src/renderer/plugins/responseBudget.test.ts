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
      await gate.run(() => {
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
      await gate.run(() => {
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
    await Promise.all(Array.from({ length: 10 }, () => gate.run(work)));
    expect(most).toBe(1);
  });
});
