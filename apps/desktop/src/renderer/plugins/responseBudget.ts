/**
 * Vorrat für Antworten an Plugins (ADR 0068, Nachtrag W5). Eine Anfrage ist winzig, ihre Antwort kann 32 MB
 * haben: Ohne Grenze hielte ein Plugin mit Leserecht die Oberfläche an. Abfragen aller Instanzen laufen
 * deshalb nacheinander und reihum je Instanz (sonst hungerte ein Angreifer die übrigen aus), nach jeder bekommt das Fenster Zeit, und ist der Vorrat an Bytes oder Rechenzeit
 * aufgebraucht, WARTET die nächste, statt abgelehnt zu werden – ehrliche Plugins laufen weiter.
 */
export const ResponseBudget = {
  /** Vorrat und Nachfüllung der Antworten in Zeichen (etwa Bytes). */
  bytes: 64 * 1024 * 1024,
  bytesPerSecond: 8 * 1024 * 1024,
  /** Vorrat und Nachfüllung der Rechenzeit im App-Fenster (ms). */
  workMs: 1_500,
  workMsPerSecond: 250,
  /** Mindestpause nach jeder Antwort; sonst so lange, wie sie gedauert hat. */
  pauseMs: 20,
} as const;

export interface ResponseGate {
  /**
   * Führt `work` aus, wenn `key` (die Instanz) an der Reihe ist und der Vorrat reicht. `work` liefert die
   * Größe seiner Antwort, oder `null`, wenn es nichts mehr zu tun gab (abgebrochen).
   */
  run(key: string, work: () => Promise<number | null>): Promise<void>;
}

export interface GateClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realClock: GateClock = {
  now: () => performance.now(),
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

export function createResponseGate(clock: GateClock = realClock): ResponseGate {
  let bytes: number = ResponseBudget.bytes;
  let workMs: number = ResponseBudget.workMs;
  let refilledAt = clock.now();
  /** Wartende je Instanz; die Reihenfolge der Schlüssel ist die Reihe, vorne ist als Nächstes dran. */
  const queues = new Map<string, (() => Promise<void>)[]>();
  let working = false;

  const refill = (): void => {
    const now = clock.now();
    const seconds = (now - refilledAt) / 1_000;
    refilledAt = now;
    bytes = Math.min(ResponseBudget.bytes, bytes + seconds * ResponseBudget.bytesPerSecond);
    workMs = Math.min(ResponseBudget.workMs, workMs + seconds * ResponseBudget.workMsPerSecond);
  };

  const step = async (work: () => Promise<number | null>): Promise<void> => {
    refill();
    const wait = Math.max(
      -bytes / ResponseBudget.bytesPerSecond,
      -workMs / ResponseBudget.workMsPerSecond,
    );
    if (wait > 0) {
      await clock.sleep(Math.ceil(wait * 1_000));
      refill();
    }
    const started = clock.now();
    const size = await work();
    if (size === null) return;
    const took = clock.now() - started;
    bytes -= size;
    workMs -= took;
    await clock.sleep(Math.max(ResponseBudget.pauseMs, took));
  };

  const drain = async (): Promise<void> => {
    working = true;
    for (let first = queues.entries().next(); !first.done; first = queues.entries().next()) {
      const [key, jobs] = first.value;
      await jobs.shift()?.();
      // Erst danach hinten anstellen: Wer währenddessen dazukam, ist vorher dran.
      queues.delete(key);
      if (jobs.length > 0) queues.set(key, jobs);
    }
    working = false;
  };

  return {
    run(key, work) {
      return new Promise((resolve, reject) => {
        const job = () => step(work).then(resolve, reject);
        const waiting = queues.get(key);
        if (waiting === undefined) queues.set(key, [job]);
        else waiting.push(job);
        if (!working) void drain();
      });
    },
  };
}
