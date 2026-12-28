/** Schnittstelle zwischen Verwaltung (Rechte, Grenzen) und Electron, damit erstere ohne Electron testbar ist. */
export interface SandboxSpec {
  /** Kompletter Code des Workers (Konfiguration und Hülle). */
  readonly workerSource: string;
  /** Plugin- bzw. Skriptcode, als `main.js` ausgeliefert. */
  readonly code: string;
}

export interface SandboxEvents {
  /** Rohe Nachricht vom geprüften Absender; noch NICHT geprüft. */
  readonly onMessage: (raw: unknown) => void;
  /** Der Prozess ist von selbst verschwunden. */
  readonly onGone: (reason: 'crashed' | 'memory') => void;
}

export interface SandboxProcess {
  load(): Promise<void>;
  post(message: string): void;
  /** Arbeitsspeicher des Sandbox-Prozesses oder `null`, solange es ihn nicht gibt. */
  memoryBytes(): number | null;
  /** Verbrauchte Prozessorzeit des Sandbox-Prozesses seit seinem Start oder `null`. */
  cpuSeconds(): number | null;
  /** Beendet den Prozess sofort, auch in einer Endlosschleife. */
  destroy(): void;
}

export type CreateSandbox = (spec: SandboxSpec, events: SandboxEvents) => SandboxProcess;
