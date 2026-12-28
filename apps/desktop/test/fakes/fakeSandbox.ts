/** Sandbox ohne Electron: Nachrichten werden von Hand eingespeist. */
import type { PluginHostMessage } from '@ecad/core/contracts';
import type { CreateSandbox, SandboxEvents, SandboxSpec } from '../../src/main/plugins/sandboxHost';

export class FakeSandbox {
  readonly posted: PluginHostMessage[] = [];
  memory = 0;
  cpu = 0;
  loaded = false;
  destroyed = false;

  constructor(
    readonly spec: SandboxSpec,
    readonly events: SandboxEvents,
  ) {}

  /** Nachricht wie aus dem Preload: immer eine Zeichenkette. */
  emit(message: unknown): void {
    this.events.onMessage(typeof message === 'string' ? message : JSON.stringify(message));
  }
}

export function createFakeSandboxes(): {
  readonly create: CreateSandbox;
  readonly all: FakeSandbox[];
} {
  const all: FakeSandbox[] = [];
  return {
    all,
    create: (spec, events) => {
      const sandbox = new FakeSandbox(spec, events);
      all.push(sandbox);
      return {
        load: () => {
          sandbox.loaded = true;
          return Promise.resolve();
        },
        post: (message) => {
          sandbox.posted.push(JSON.parse(message) as PluginHostMessage);
        },
        memoryBytes: () => sandbox.memory,
        cpuSeconds: () => sandbox.cpu,
        destroy: () => {
          sandbox.destroyed = true;
        },
      };
    },
  };
}
