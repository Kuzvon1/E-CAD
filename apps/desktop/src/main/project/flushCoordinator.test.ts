import { describe, expect, it, vi } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { FlushCoordinator } from './flushCoordinator';

function setup(send: (id: string) => boolean = () => true) {
  const sink = createMemorySink();
  const timers: { cb: () => void; ms: number; cleared: boolean }[] = [];
  const sent: string[] = [];
  const coordinator = new FlushCoordinator({
    sendRequest: (id) => {
      sent.push(id);
      return send(id);
    },
    logger: createLogger({ sink, minLevel: 'debug', scope: 'flush' }),
    setTimer: (cb, ms) => {
      const t = { cb, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  });
  return { coordinator, sink, timers, sent };
}

describe('FlushCoordinator', () => {
  it('löst auf, sobald der Renderer bestätigt, und löscht den Zeitgeber', async () => {
    const { coordinator, sent, timers } = setup();
    const done = vi.fn();
    const promise = coordinator.request().then(done);
    expect(sent).toHaveLength(1);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    expect(coordinator.complete(sent[0] ?? '')).toBe(true);
    await promise;
    expect(done).toHaveBeenCalled();
    expect(timers[0]?.cleared).toBe(true);
    expect(coordinator.complete(sent[0] ?? '')).toBe(false);
  });

  it('fährt nach 2 s Zeitüberschreitung mit Warnung fort', async () => {
    const { coordinator, sink, timers } = setup();
    const promise = coordinator.request();
    expect(timers[0]?.ms).toBe(2000);
    timers[0]?.cb();
    await promise;
    expect(sink.records.some((r) => r.level === 'warn' && r.message.includes('timed out'))).toBe(
      true,
    );
  });

  it('wartet nicht, wenn kein Renderer erreichbar ist', async () => {
    const { coordinator } = setup(() => false);
    await coordinator.request();
  });
});
