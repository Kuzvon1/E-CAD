/**
 * Vorrat für Antworten an Plugins (ADR 0068, Nachtrag W5). Eine Anfrage ist winzig, ihre Antwort kann 32 MB
 * haben: Ohne Grenze hielte ein Plugin mit Leserecht die Oberfläche an. Abfragen aller Instanzen laufen
 * deshalb nacheinander, nach jeder bekommt das Fenster Zeit, und ist der Vorrat an Bytes oder Rechenzeit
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
   * Führt `work` aus, wenn es an der Reihe ist und der Vorrat reicht. `work` liefert die Größe seiner
   * Antwort, oder `null`, wenn es nichts mehr zu tun gab (abgebrochen).
   */
  run(work: () => Promise<number | null>): Promise<void>;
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
  let turn: Promise<void> = Promise.resolve();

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

  return {
    run(work) {
      const next = turn.then(() => step(work));
      turn = next.catch(() => undefined);
      return next;
    },
  };
}
