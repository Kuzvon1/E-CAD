/**
 * Laufende Sandboxen (ADR 0068). Alles, was gegen einen Angreifer zählt, liegt hier in Main: Rechte je Methode,
 * Form, Größe, Rate, Zahl offener Aufrufe und Änderungen, Zeit- und Speichergrenzen. Dem Worker wird nichts
 * geglaubt.
 *
 * Zwei Speichergrenzen: der Prozess der Sandbox und der Zuwachs der gemeinsamen Prozesse. IndexedDB, privates
 * Dateisystem und `Blob` legen ihre Daten dort ab (gemessen: über 1 GB), unsichtbar für die erste Grenze.
 *
 * Main ist EIN Thread für Fenster, Menü, Speichern und „Abbrechen“. Deshalb hat jede Instanz ein Budget für Bytes
 * und für hier verbrauchte Rechenzeit, und Rechte werden am Kopf der Nachricht geprüft, ohne sie zu parsen.
 */
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { ecadError, err, ok } from '@ecad/core';
import {
  PluginApiVersion,
  PluginLimits,
  PluginMethodPermissions,
  type EcadResult,
  type ExtensionIpcEventMap,
  type Language,
  type Logger,
  type PluginEndReason,
  type PluginErrorName,
  type PluginHostMessage,
  type PluginInstance,
  type PluginMethod,
  type PluginPermission,
  type PluginSandboxMessage,
} from '@ecad/core/contracts';
import {
  checkMessageSize,
  peekRequest,
  SandboxTextLimits,
  validatePluginSandboxMessage,
  type RequestHead,
} from './sandboxMessage';
import type { CreateSandbox, SandboxProcess } from './sandboxHost';

/** Grenzen in Main, die der Contract `PluginLimits` nicht nennt (ADR 0068, Nachtrag). */
export const SandboxBudgets = {
  /** Vorrat an Bytes aus der Sandbox und Nachfüllung je Sekunde. */
  bytes: 24 * 1024 * 1024,
  bytesPerSecond: 4 * 1024 * 1024,
  /** Vorrat an Rechenzeit in Main für diese Instanz und Nachfüllung je Sekunde. */
  mainMs: 300,
  mainMsPerSecond: 100,
  /**
   * Antworten an die Sandbox: Vorrat und Nachfüllung an Bytes und an Rechenzeit in Main. Ist er leer, wird
   * die Antwort SPÄTER zugestellt, nichts abgelehnt. Großzügiger als die Grenze im App-Fenster, die zuerst
   * greift.
   */
  responseBytes: 96 * 1024 * 1024,
  responseBytesPerSecond: 12 * 1024 * 1024,
  responseMs: 2_000,
  responseMsPerSecond: 400,
  /** Abgelehnte Anfragen (Recht, Zustand, Grenze) je Instanz. */
  refusals: 100,
  /** Offene Meldungen und Formulare halten die Zeitgrenzen je Lauf höchstens so lange an. */
  userWaitMs: 30 * 60_000,
  /** So viel Prozessorzeit darf die Sandbox verbrauchen, während sie auf den Anwender wartet. */
  waitingCpuSeconds: 10,
} as const;

export interface SandboxStartRequest {
  readonly source: 'plugin' | 'script';
  readonly id: string;
  /** Von Main aus der Ablage gelesen, nie vom Worker. */
  readonly permissions: readonly PluginPermission[];
  /** Befehle laut Manifest; Skripte haben keine (`null`). */
  readonly commands: readonly string[] | null;
  readonly code: string;
  readonly language: Language;
}

export interface SandboxManager {
  /** Marke VOR dem Laden von Code und Rechten; `start` lehnt ab, wenn danach beendet oder entfernt wurde. */
  mark(): number;
  start(request: SandboxStartRequest, mark?: number): EcadResult<PluginInstance>;
  send(instanceId: string, message: PluginHostMessage): EcadResult<null>;
  stop(instanceId: string): void;
  /** Alle Instanzen eines Plugins oder Skripts (Entfernen, Abschalten, Neuinstallation). */
  stopSource(source: 'plugin' | 'script', id: string): void;
  stopAll(): void;
}

export interface SandboxManagerDeps {
  readonly createSandbox: CreateSandbox;
  /** Arbeitsspeicher aller Prozesse außer den Fenstern (Hauptprozess, GPU, Dienste). */
  readonly sharedMemoryBytes: () => number;
  /** Quelltext der Hülle (`src/plugin-sandbox/hull.js`). */
  readonly hullSource: string;
  readonly emitMessage: (event: ExtensionIpcEventMap['plugin:message']) => void;
  readonly emitEnded: (event: ExtensionIpcEventMap['plugin:ended']) => void;
  readonly logger: Logger;
  /** Uhr für die Rechenzeit in Main (ms); in Tests ersetzbar. */
  readonly clock?: () => number;
}

interface Run {
  readonly runId: number;
  readonly commandId: string;
  /** Verbrauchte Laufzeit ohne Wartezeit auf den Anwender. */
  activeMs: number;
  edits: number;
}

interface Instance {
  readonly instanceId: string;
  readonly request: SandboxStartRequest;
  sandbox: SandboxProcess;
  readonly startedAt: number;
  ready: boolean;
  run: Run | null;
  /** `run` vor `ready` wartet hier. */
  queued: boolean;
  readonly pending: Map<number, PluginMethod>;
  /** Protokollzeilen des laufenden bzw. letzten Befehls. */
  logLines: number;
  windowStart: number;
  windowCount: number;
  bytesLeft: number;
  mainMsLeft: number;
  refilledAt: number;
  responseBytesLeft: number;
  responseMsLeft: number;
  responseRefilledAt: number;
  /** Antworten, die noch auf ihre Zustellung warten. */
  delayed: number;
  refusals: number;
  /** Letzte Nachricht bzw. Antwort (Grenze „Stille“). */
  lastActivity: number;
  /** Seit dem Ende des letzten Befehls (Leerlauf), sonst seit `ready`. */
  idleSince: number;
  /** Warten auf den Anwender seit Beginn des letzten Befehls, und Prozessorzeit währenddessen. */
  userWaitMs: number;
  waitingCpu: number;
  lastCpu: number | null;
  lastTick: number;
}

const failed = (reason: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, reason));

const needsUser = (instance: Instance): boolean =>
  [...instance.pending.values()].some((method) => method.startsWith('ui.'));

export function createSandboxManager(deps: SandboxManagerDeps): SandboxManager {
  const instances = new Map<string, Instance>();
  let timer: ReturnType<typeof setInterval> | null = null;
  /** Zählt Beenden-Aufrufe, damit ein gleichzeitig laufender Start sie bemerkt. */
  let stops = 0;
  let allStoppedAt = 0;
  const stoppedAt = new Map<string, number>();
  /** Kleinster Stand seit dem Start der ersten laufenden Sandbox. */
  let sharedBaseline = 0;

  const end = (instance: Instance, reason: PluginEndReason, detail?: string): void => {
    if (!instances.delete(instance.instanceId)) return;
    if (instances.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    const context = { source: instance.request.source, id: instance.request.id, reason, detail };
    if (reason === 'finished' || reason === 'stopped') deps.logger.info('sandbox ended', context);
    else deps.logger.warn('sandbox ended', context);
    try {
      instance.sandbox.destroy();
    } catch (cause) {
      deps.logger.error('sandbox destroy failed', { cause });
    }
    deps.emitEnded({ instanceId: instance.instanceId, reason });
  };

  const forward = (instance: Instance, message: PluginSandboxMessage): void => {
    deps.emitMessage({ instanceId: instance.instanceId, message });
  };

  const post = (instance: Instance, message: PluginHostMessage): void => {
    instance.sandbox.post(JSON.stringify(message));
  };

  const refuse = (instance: Instance, id: number, name: PluginErrorName, message: string): void => {
    post(instance, { type: 'response', id, result: { ok: false, name, message } });
  };

  const startRun = (instance: Instance): void => {
    const run = instance.run;
    if (run === null) return;
    instance.queued = false;
    instance.lastActivity = Date.now();
    post(instance, { type: 'run', runId: run.runId, commandId: run.commandId });
  };

  /** Nach einem Lauf: Skripte sind fertig, sobald nichts mehr offen ist. */
  const finishScript = (instance: Instance): void => {
    if (
      instance.request.source === 'script' &&
      instance.run === null &&
      !instance.pending.size &&
      instance.delayed === 0
    ) {
      end(instance, 'finished');
    }
  };

  /**
   * Alles, was über eine Anfrage ohne ihre `params` zu entscheiden ist: VOR dem Parsen. `true` = erledigt
   * (abgelehnt oder Instanz beendet).
   */
  const settleWithoutParams = (instance: Instance, { id, method }: RequestHead): boolean => {
    const refused = (name: PluginErrorName, message: string): true => {
      instance.refusals += 1;
      if (instance.refusals > SandboxBudgets.refusals) {
        end(instance, 'protocol', 'too many refused requests');
      } else {
        refuse(instance, id, name, message);
      }
      return true;
    };
    if (instance.pending.has(id)) {
      end(instance, 'protocol', 'duplicate request id');
      return true;
    }
    const permission = PluginMethodPermissions[method];
    if (permission !== null && !instance.request.permissions.includes(permission)) {
      if (instance.refusals === 0) {
        deps.logger.warn('sandbox request without permission', { id: instance.request.id, method });
      }
      return refused('PermissionDenied', `${method} requires ${permission}`);
    }
    // Ohne laufenden Befehl hat der Anwender nichts angestoßen: kein Fenster, keine Änderung.
    if (instance.run === null) return refused('Rejected', 'no command is running');
    if (instance.pending.size >= PluginLimits.maxPendingRequests) {
      end(instance, 'protocol', 'too many pending requests');
      return true;
    }
    if (method === 'document.edit' && instance.run.edits >= PluginLimits.maxEditsPerRun) {
      return refused('LimitExceeded', 'too many edits in one run');
    }
    return false;
  };

  const dispatch = (instance: Instance, raw: unknown): void => {
    const head = typeof raw === 'string' ? peekRequest(raw) : null;
    if (typeof raw === 'string') {
      instance.bytesLeft -= raw.length;
      const problem = instance.bytesLeft < 0 ? 'too many bytes' : checkMessageSize(raw, head);
      if (problem !== null) {
        end(instance, 'protocol', problem);
        return;
      }
      if (head !== null && settleWithoutParams(instance, head)) {
        instance.lastActivity = Date.now();
        return;
      }
    }
    const checked = validatePluginSandboxMessage(raw);
    if (!checked.ok) {
      end(instance, 'protocol', checked.error.detail);
      return;
    }
    const message = checked.value;
    instance.lastActivity = Date.now();
    switch (message.type) {
      case 'ready': {
        if (instance.ready) {
          end(instance, 'protocol', 'ready twice');
          return;
        }
        instance.ready = true;
        instance.idleSince = instance.lastActivity;
        const declared = instance.request.commands ?? [];
        forward(instance, {
          type: 'ready',
          commands: message.commands.filter((command) => declared.includes(command)),
        });
        if (instance.queued) startRun(instance);
        return;
      }
      case 'request':
        // Ohne den festen Kopf (kleine Nachricht) erst jetzt entschieden.
        if (head === null && settleWithoutParams(instance, message)) return;
        if (message.method === 'document.edit' && instance.run !== null) instance.run.edits += 1;
        instance.pending.set(message.id, message.method);
        forward(instance, message);
        return;
      case 'runDone':
        // Ein fremdes oder erfundenes Ende wird nicht weitergereicht.
        if (instance.run?.runId !== message.runId) {
          end(instance, 'protocol', 'unknown run');
          return;
        }
        instance.run = null;
        instance.idleSince = instance.lastActivity;
        forward(instance, message);
        finishScript(instance);
        return;
      case 'log':
        if (instance.logLines >= PluginLimits.maxLogLines) return;
        instance.logLines += 1;
        forward(instance, message);
    }
  };

  const handle = (instance: Instance, raw: unknown): void => {
    const now = Date.now();
    if (now - instance.windowStart >= 1_000) {
      instance.windowStart = now;
      instance.windowCount = 0;
    }
    instance.windowCount += 1;
    if (instance.windowCount > PluginLimits.maxMessagesPerSecond) {
      end(instance, 'protocol', 'message rate exceeded');
      return;
    }
    const seconds = Math.max(0, now - instance.refilledAt) / 1_000;
    instance.refilledAt = now;
    instance.bytesLeft = Math.min(
      SandboxBudgets.bytes,
      instance.bytesLeft + seconds * SandboxBudgets.bytesPerSecond,
    );
    instance.mainMsLeft = Math.min(
      SandboxBudgets.mainMs,
      instance.mainMsLeft + seconds * SandboxBudgets.mainMsPerSecond,
    );
    // Prüfen UND Weiterreichen (Serialisieren für das App-Fenster) zählen.
    const started = deps.clock?.() ?? performance.now();
    dispatch(instance, raw);
    instance.mainMsLeft -= (deps.clock?.() ?? performance.now()) - started;
    if (instance.mainMsLeft < 0) end(instance, 'protocol', 'too much processing time in main');
  };

  const check = (instance: Instance, now: number): void => {
    const elapsed = now - instance.lastTick;
    instance.lastTick = now;
    const memory = instance.sandbox.memoryBytes();
    if (memory !== null && memory > PluginLimits.maxMemoryBytes) {
      end(instance, 'memory', `${String(memory)} bytes`);
      return;
    }
    const cpu = instance.sandbox.cpuSeconds();
    const cpuUsed =
      cpu === null || instance.lastCpu === null ? 0 : Math.max(0, cpu - instance.lastCpu);
    instance.lastCpu = cpu;
    if (!instance.ready) {
      if (now - instance.startedAt > PluginLimits.startTimeoutMs) end(instance, 'timeout', 'start');
      return;
    }
    // Eine offene Meldung hält die Zeitgrenzen an, aber weder endlos noch für Rechenarbeit dahinter.
    if (needsUser(instance)) {
      instance.userWaitMs += elapsed;
      instance.waitingCpu += cpuUsed;
      if (instance.waitingCpu > SandboxBudgets.waitingCpuSeconds) {
        end(instance, 'timeout', 'busy while waiting for the user');
      } else if (instance.userWaitMs > SandboxBudgets.userWaitMs) {
        end(instance, 'timeout', 'waiting for the user');
      }
      return;
    }
    const run = instance.run;
    if (run === null) {
      // Ab dem Ende des letzten Befehls: Protokollzeilen oder abgelehnte Anfragen verlängern nichts.
      if (now - instance.idleSince > PluginLimits.idleMs) end(instance, 'finished', 'idle');
      return;
    }
    run.activeMs += elapsed;
    if (run.activeMs > PluginLimits.runTimeoutMs) {
      end(instance, 'timeout', 'run');
    } else if (
      instance.pending.size === 0 &&
      now - instance.lastActivity > PluginLimits.silenceTimeoutMs
    ) {
      end(instance, 'timeout', 'silence');
    }
  };

  /** Stellt eine Antwort zu, bei leerem Vorrat entsprechend später. */
  const deliver = (instance: Instance, json: string, started: number): void => {
    const now = Date.now();
    const seconds = Math.max(0, now - instance.responseRefilledAt) / 1_000;
    instance.responseRefilledAt = now;
    instance.responseBytesLeft = Math.min(
      SandboxBudgets.responseBytes,
      instance.responseBytesLeft + seconds * SandboxBudgets.responseBytesPerSecond,
    );
    instance.responseMsLeft = Math.min(
      SandboxBudgets.responseMs,
      instance.responseMsLeft + seconds * SandboxBudgets.responseMsPerSecond,
    );
    instance.responseBytesLeft -= json.length;
    instance.responseMsLeft -= (deps.clock?.() ?? performance.now()) - started;
    const wait = Math.max(
      -instance.responseBytesLeft / SandboxBudgets.responseBytesPerSecond,
      -instance.responseMsLeft / SandboxBudgets.responseMsPerSecond,
    );
    if (wait <= 0 && instance.delayed === 0) {
      instance.sandbox.post(json);
      return;
    }
    instance.delayed += 1;
    setTimeout(
      () => {
        instance.delayed -= 1;
        // Inzwischen beendet oder abgebrochen: verfällt.
        if (!instances.has(instance.instanceId)) return;
        instance.lastActivity = Date.now();
        instance.sandbox.post(json);
        finishScript(instance);
      },
      Math.ceil(Math.max(0, wait) * 1_000),
    );
  };

  const tick = (): void => {
    const shared = deps.sharedMemoryBytes();
    sharedBaseline = Math.min(sharedBaseline, shared);
    if (shared - sharedBaseline > PluginLimits.maxMemoryBytes) {
      // Keiner Sandbox zuzuordnen: alle beenden. Ihre Sitzungen geben den Speicher frei.
      for (const instance of [...instances.values()]) {
        end(
          instance,
          'memory',
          `shared processes grew by ${String(shared - sharedBaseline)} bytes`,
        );
      }
      return;
    }
    const now = Date.now();
    for (const instance of [...instances.values()]) check(instance, now);
  };

  return {
    mark: () => stops,

    start(request, mark = stops) {
      const key = `${request.source}:${request.id}`;
      if (allStoppedAt > mark || (stoppedAt.get(key) ?? 0) > mark) return failed('pluginEnded');
      if (instances.size >= PluginLimits.maxInstances) return failed('pluginTooManyRunning');
      const instanceId = randomUUID();
      if (instances.size === 0) sharedBaseline = deps.sharedMemoryBytes();
      const config = JSON.stringify({
        mode: request.source,
        language: request.language,
        apiVersion: PluginApiVersion,
        maxCommands: PluginLimits.maxCommands,
        maxLogLines: PluginLimits.maxLogLines,
        maxPendingRequests: PluginLimits.maxPendingRequests,
        logMaxLength: SandboxTextLimits.log,
        errorMaxLength: SandboxTextLimits.error,
      });
      const now = Date.now();
      let instance: Instance | null = null;
      const sandbox = deps.createSandbox(
        {
          workerSource: `const ECAD_SANDBOX = ${config};\n${deps.hullSource}`,
          // Auf derselben Zeile beginnen, damit Fehlerzeilen zum Skript passen.
          code:
            request.source === 'script'
              ? `__ecadScript(async () => {${request.code}\n});`
              : request.code,
        },
        {
          onMessage: (raw) => {
            if (instance !== null && instances.has(instanceId)) handle(instance, raw);
          },
          onGone: (reason) => {
            if (instance !== null) end(instance, reason, 'process gone');
          },
        },
      );
      const created: Instance = {
        instanceId,
        request,
        sandbox,
        startedAt: now,
        ready: false,
        run: null,
        queued: false,
        pending: new Map(),
        logLines: 0,
        windowStart: now,
        windowCount: 0,
        bytesLeft: SandboxBudgets.bytes,
        mainMsLeft: SandboxBudgets.mainMs,
        refilledAt: now,
        responseBytesLeft: SandboxBudgets.responseBytes,
        responseMsLeft: SandboxBudgets.responseMs,
        responseRefilledAt: now,
        delayed: 0,
        refusals: 0,
        lastActivity: now,
        idleSince: now,
        userWaitMs: 0,
        waitingCpu: 0,
        lastCpu: null,
        lastTick: now,
      };
      instance = created;
      instances.set(instanceId, created);
      timer ??= setInterval(tick, PluginLimits.memoryPollMs);
      // Erst nach der IPC-Antwort laden: Kein Ereignis darf vor der `instanceId` beim Renderer ankommen.
      setImmediate(() => {
        if (!instances.has(instanceId)) return;
        sandbox.load().catch((cause: unknown) => {
          deps.logger.error('sandbox failed to load', { cause });
          end(created, 'crashed', 'load failed');
        });
      });
      return ok({ instanceId, permissions: request.permissions });
    },

    send(instanceId, message) {
      const instance = instances.get(instanceId);
      if (instance === undefined) return failed('pluginEnded');
      if (message.type === 'run') {
        const declared = instance.request.commands;
        if (declared !== null && !declared.includes(message.commandId)) {
          return failed('pluginUnknownCommand');
        }
        if (instance.run !== null) return failed('pluginBusy');
        instance.run = {
          runId: message.runId,
          commandId: message.commandId,
          activeMs: 0,
          edits: 0,
        };
        instance.lastTick = Date.now();
        instance.lastActivity = instance.lastTick;
        instance.userWaitMs = 0;
        instance.waitingCpu = 0;
        instance.logLines = 0;
        if (instance.ready) startRun(instance);
        else instance.queued = true;
        return ok(null);
      }
      if (!instance.pending.delete(message.id)) return failed('pluginUnknownRequest');
      instance.lastActivity = Date.now();
      // Einmal serialisiert: Größe prüfen und genau diesen Text senden.
      const started = deps.clock?.() ?? performance.now();
      const json = JSON.stringify(message);
      if (
        json.length > PluginLimits.maxResponseBytes ||
        Buffer.byteLength(json, 'utf8') > PluginLimits.maxResponseBytes
      ) {
        refuse(instance, message.id, 'LimitExceeded', 'response too large');
      } else {
        deliver(instance, json, started);
      }
      finishScript(instance);
      return ok(null);
    },

    stop(instanceId) {
      const instance = instances.get(instanceId);
      if (instance !== undefined) end(instance, 'stopped');
    },

    stopSource(source, id) {
      stoppedAt.set(`${source}:${id}`, ++stops);
      for (const instance of [...instances.values()]) {
        if (instance.request.source === source && instance.request.id === id) {
          end(instance, 'stopped');
        }
      }
    },

    stopAll() {
      allStoppedAt = ++stops;
      for (const instance of [...instances.values()]) end(instance, 'stopped');
    },
  };
}
