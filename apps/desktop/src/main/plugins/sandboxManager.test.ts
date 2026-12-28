import { PluginLimits, type PluginPermission } from '@ecad/core/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSandboxes, type FakeSandbox } from '../../../test/fakes/fakeSandbox';
import { createLogger, createMemorySink } from '../logging/logger';
import { createSandboxManager, SandboxBudgets, type SandboxStartRequest } from './sandboxManager';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(clock?: () => number) {
  const fakes = createFakeSandboxes();
  const messages: unknown[] = [];
  const ended: string[] = [];
  const shared = { bytes: 300_000_000 };
  const manager = createSandboxManager({
    createSandbox: fakes.create,
    sharedMemoryBytes: () => shared.bytes,
    ...(clock === undefined ? {} : { clock }),
    hullSource: '/* hull */',
    emitMessage: (event) => messages.push(event.message),
    emitEnded: (event) => ended.push(event.reason),
    logger: createLogger({ sink: createMemorySink(), minLevel: 'debug', scope: 'test' }),
  });
  const start = (patch: Partial<SandboxStartRequest> = {}) => {
    const result = manager.start({
      source: 'plugin',
      id: 'demo',
      permissions: ['document:read', 'document:write'] satisfies PluginPermission[],
      commands: ['go'],
      code: 'code',
      language: 'de',
      ...patch,
    });
    if (!result.ok) throw new Error(result.error.detail);
    vi.advanceTimersByTime(1);
    // eslint-disable-next-line @typescript-eslint/non-nullable-type-assertion-style -- `!` ist ebenso unerwünscht
    const sandbox = fakes.all.at(-1) as FakeSandbox;
    return { id: result.value.instanceId, sandbox };
  };
  /** Geladene Instanz mit laufendem Befehl. */
  const running = (patch: Partial<SandboxStartRequest> = {}) => {
    const instance = start(patch);
    instance.sandbox.emit({ type: 'ready', commands: ['go'] });
    expect(manager.send(instance.id, { type: 'run', runId: 1, commandId: 'go' }).ok).toBe(true);
    return instance;
  };
  return { manager, messages, ended, start, running, fakes, shared };
}

const request = (id: number, method = 'document.query', params: unknown = null) => ({
  type: 'request',
  id,
  method,
  params,
});

describe('Sandbox-Verwaltung: Rechte', () => {
  it.each([
    ['document.query', []],
    ['project.get', ['document:write']],
    ['document.edit', ['document:read']],
    ['macros.list', []],
  ] as const)('%s ohne Recht: PermissionDenied aus Main, nichts weitergereicht', (method, has) => {
    const { running, messages, ended } = setup();
    const { sandbox } = running({ permissions: has });
    sandbox.emit(request(1, method));
    expect(sandbox.posted.at(-1)).toMatchObject({
      type: 'response',
      id: 1,
      result: { ok: false, name: 'PermissionDenied' },
    });
    expect(messages).not.toContainEqual(expect.objectContaining({ type: 'request' }));
    expect(ended).toEqual([]);
  });

  it('Methoden ohne Recht und erlaubte Methoden gehen an das App-Fenster', () => {
    const { running, messages, manager } = setup();
    const { id, sandbox } = running({ permissions: [] });
    sandbox.emit(request(1, 'ui.showMessage', { text: 'x' }));
    expect(messages.at(-1)).toMatchObject({ type: 'request', method: 'ui.showMessage' });
    const response = { type: 'response', id: 1, result: { ok: true, value: null } } as const;
    expect(manager.send(id, response).ok).toBe(true);
    expect(sandbox.posted.at(-1)).toEqual(response);
    // Zweite Antwort auf dieselbe ID wird nicht durchgereicht.
    expect(manager.send(id, response).ok).toBe(false);
  });

  it('ohne laufenden Befehl keine Anfragen', () => {
    const { start, messages } = setup();
    const { sandbox } = start();
    sandbox.emit({ type: 'ready', commands: ['go'] });
    sandbox.emit(request(1, 'document.edit'));
    expect(sandbox.posted.at(-1)).toMatchObject({ result: { ok: false, name: 'Rejected' } });
    expect(messages).toHaveLength(1);
  });

  it('nur Befehle aus dem Manifest, nur einer zur Zeit', () => {
    const { running, manager } = setup();
    const { id, sandbox } = running();
    expect(manager.send(id, { type: 'run', runId: 2, commandId: 'go' }).ok).toBe(false);
    sandbox.emit({ type: 'runDone', runId: 1, error: null });
    expect(manager.send(id, { type: 'run', runId: 2, commandId: 'other' }).ok).toBe(false);
    expect(manager.send(id, { type: 'run', runId: 2, commandId: 'go' }).ok).toBe(true);
  });

  it('ready meldet nur Befehle aus dem Manifest; `run` vor `ready` wartet', () => {
    const { start, manager, messages } = setup();
    const { id, sandbox } = start();
    expect(manager.send(id, { type: 'run', runId: 1, commandId: 'go' }).ok).toBe(true);
    expect(sandbox.posted).toEqual([]);
    sandbox.emit({ type: 'ready', commands: ['go', 'hidden'] });
    expect(messages).toEqual([{ type: 'ready', commands: ['go'] }]);
    expect(sandbox.posted).toEqual([{ type: 'run', runId: 1, commandId: 'go' }]);
  });
});

describe('Sandbox-Verwaltung: Protokollverstöße', () => {
  it.each([
    ['keine Zeichenkette erlaubt', ''],
    ['kein JSON', '{'],
    ['kein Objekt', '[1]'],
    ['unbekannter Typ', '{"type":"eval"}'],
    ['__proto__ als Typ', '{"type":"__proto__"}'],
    ['zusätzliches Feld', '{"type":"log","text":"a","extra":1}'],
    ['unbekannte Methode', '{"type":"request","id":1,"method":"toString","params":null}'],
    ['ID 0', '{"type":"request","id":0,"method":"project.get","params":null}'],
    [
      'zu tief',
      `{"type":"request","id":1,"method":"project.get","params":${'['.repeat(200)}${']'.repeat(200)}}`,
    ],
    ['zu groß', `{"type":"log","text":"${'x'.repeat(PluginLimits.maxMessageBytes)}"}`],
    ['zu groß in Bytes', `{"type":"log","text":"${'€'.repeat(1_500_000)}"}`],
    ['erfundenes Laufende', '{"type":"runDone","runId":99,"error":null}'],
  ])('%s → protocol', (_name, raw) => {
    const { running, ended } = setup();
    const { sandbox } = running();
    sandbox.emit(raw);
    expect(ended).toEqual(['protocol']);
    expect(sandbox.destroyed).toBe(true);
  });

  it('Nachrichtenflut: nach der Grenze Ende, Rest wird ignoriert', () => {
    const { running, ended, messages } = setup();
    const { sandbox } = running();
    for (let i = 0; i < PluginLimits.maxMessagesPerSecond + 500; i++) {
      sandbox.emit({ type: 'log', text: 'x' });
    }
    expect(ended).toEqual(['protocol']);
    expect(messages.length).toBeLessThanOrEqual(PluginLimits.maxLogLines + 1);
  });

  it('zu viele offene oder doppelte Anfragen', () => {
    const many = setup();
    const a = many.running();
    for (let i = 1; i <= PluginLimits.maxPendingRequests + 1; i++) a.sandbox.emit(request(i));
    expect(many.ended).toEqual(['protocol']);

    const twice = setup();
    const b = twice.running();
    b.sandbox.emit(request(1));
    b.sandbox.emit(request(1));
    expect(twice.ended).toEqual(['protocol']);
  });

  it('höchstens maxEditsPerRun Änderungen je Lauf', () => {
    const { running, manager } = setup();
    const { id, sandbox } = running();
    for (let i = 1; i <= PluginLimits.maxEditsPerRun + 1; i++) {
      sandbox.emit(request(i, 'document.edit'));
      manager.send(id, { type: 'response', id: i, result: { ok: true, value: null } });
    }
    expect(sandbox.posted.at(-1)).toMatchObject({ result: { ok: false, name: 'LimitExceeded' } });
  });
});

describe('Sandbox-Verwaltung: Zeit und Speicher', () => {
  it('Speicher über der Grenze → memory', () => {
    const { running, ended } = setup();
    const { sandbox } = running();
    sandbox.memory = PluginLimits.maxMemoryBytes + 1;
    vi.advanceTimersByTime(PluginLimits.memoryPollMs);
    expect(ended).toEqual(['memory']);
  });

  it('Zuwachs der gemeinsamen Prozesse (Blob, IndexedDB) → alle Sandboxen enden mit memory', () => {
    const { start, ended, shared } = setup();
    start();
    start({ id: 'second' });
    // Sinkt der Stand, zählt der neue Tiefstand als Ausgangswert.
    shared.bytes = 200_000_000;
    vi.advanceTimersByTime(PluginLimits.memoryPollMs);
    shared.bytes += PluginLimits.maxMemoryBytes;
    vi.advanceTimersByTime(PluginLimits.memoryPollMs);
    expect(ended).toEqual([]);
    shared.bytes += 1;
    vi.advanceTimersByTime(PluginLimits.memoryPollMs);
    expect(ended).toEqual(['memory', 'memory']);
  });

  it('kein ready → timeout', () => {
    const { start, ended } = setup();
    start();
    vi.advanceTimersByTime(PluginLimits.startTimeoutMs + 200);
    expect(ended).toEqual(['timeout']);
  });

  it('Stille im Lauf → timeout; Warten auf den Anwender zählt nicht', () => {
    const { running, ended, manager } = setup();
    const { id, sandbox } = running();
    sandbox.emit(request(1, 'ui.askForm'));
    vi.advanceTimersByTime(PluginLimits.runTimeoutMs * 2);
    expect(ended).toEqual([]);
    manager.send(id, { type: 'response', id: 1, result: { ok: true, value: null } });
    vi.advanceTimersByTime(PluginLimits.silenceTimeoutMs - 1_000);
    expect(ended).toEqual([]);
    vi.advanceTimersByTime(2_000);
    expect(ended).toEqual(['timeout']);
  });

  it('Laufzeit ist begrenzt, auch wenn die Sandbox redet', () => {
    const { running, ended } = setup();
    const { sandbox } = running();
    for (let t = 0; t <= PluginLimits.runTimeoutMs && ended.length === 0; t += 30_000) {
      sandbox.emit({ type: 'log', text: 'noch da' });
      vi.advanceTimersByTime(30_000);
    }
    expect(ended).toEqual(['timeout']);
  });

  it('Leerlauf → finished; Skript endet nach dem Lauf', () => {
    const idle = setup();
    idle.start().sandbox.emit({ type: 'ready', commands: [] });
    vi.advanceTimersByTime(PluginLimits.idleMs + 200);
    expect(idle.ended).toEqual(['finished']);

    const script = setup();
    const { sandbox, id } = script.running({ source: 'script', commands: null });
    expect(sandbox.spec.code.startsWith('__ecadScript(async () => {code')).toBe(true);
    sandbox.emit(request(1));
    sandbox.emit({ type: 'runDone', runId: 1, error: null });
    expect(script.ended).toEqual([]);
    script.manager.send(id, { type: 'response', id: 1, result: { ok: true, value: null } });
    expect(script.ended).toEqual(['finished']);
  });

  it('höchstens maxInstances; stopAll beendet alle; Prozessende wird gemeldet', () => {
    const { start, manager, ended } = setup();
    const first = start();
    for (let i = 1; i < PluginLimits.maxInstances; i++) start({ id: `p${String(i)}` });
    expect(
      manager.start({
        source: 'plugin',
        id: 'x',
        permissions: [],
        commands: [],
        code: '',
        language: 'de',
      }).ok,
    ).toBe(false);
    first.sandbox.events.onGone('crashed');
    manager.stopAll();
    expect(ended).toEqual(['crashed', 'stopped', 'stopped', 'stopped']);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('Sandbox-Verwaltung: Budgets (Review M11 K1)', () => {
  const big = (method: string, id = 1): string =>
    `{"type":"request","id":${String(id)},"method":"${method}","params":"${'x'.repeat(3_000_000)}"}`;

  it('ohne Recht wird abgelehnt, ohne die Parameter zu parsen', () => {
    const { running, ended } = setup();
    const { sandbox } = running({ permissions: [] });
    // Kein gültiges JSON hinter dem Kopf: Wäre geparst worden, endete die Instanz.
    sandbox.emit('{"type":"request","id":7,"method":"document.edit","params":[[[[');
    expect(sandbox.posted.at(-1)).toMatchObject({
      id: 7,
      result: { ok: false, name: 'PermissionDenied' },
    });
    expect(ended).toEqual([]);
  });

  it('viele abgelehnte Anfragen beenden die Instanz', () => {
    const { running, ended } = setup();
    const { sandbox } = running({ permissions: [] });
    for (let i = 1; i <= SandboxBudgets.refusals; i++) sandbox.emit(request(i));
    expect(ended).toEqual([]);
    sandbox.emit(request(SandboxBudgets.refusals + 1));
    expect(ended).toEqual(['protocol']);
  });

  it('Bytes je Zeit: Dauerfeuer großer Nachrichten endet, gemächliche Folge nicht', () => {
    const fast = setup(() => 0);
    const a = fast.running({ permissions: [] });
    let sent = 0;
    while (fast.ended.length === 0 && sent < 100) a.sandbox.emit(big('document.edit', ++sent));
    expect(fast.ended).toEqual(['protocol']);
    expect(sent).toBe(Math.floor(SandboxBudgets.bytes / big('document.edit').length) + 1);

    const slow = setup(() => 0);
    const b = slow.running({ permissions: [] });
    for (let i = 1; i <= 30; i++) {
      b.sandbox.emit(big('document.edit', i));
      vi.advanceTimersByTime(1_000);
    }
    expect(slow.ended).toEqual([]);
  });

  it('Rechenzeit in Main: Vorrat aufgebraucht → protocol; er füllt sich nach', () => {
    let now = 0;
    let cost = 0;
    let calls = 0;
    // Zwei Ablesungen je Nachricht: davor und danach.
    const { running, ended } = setup(() => (calls++ % 2 === 0 ? now : (now += cost)));
    const { sandbox } = running();
    cost = 150;
    sandbox.emit({ type: 'log', text: 'a' });
    sandbox.emit({ type: 'log', text: 'a' });
    vi.advanceTimersByTime(3_000);
    sandbox.emit({ type: 'log', text: 'a' });
    sandbox.emit({ type: 'log', text: 'a' });
    expect(ended).toEqual([]);
    sandbox.emit({ type: 'log', text: 'a' });
    expect(ended).toEqual(['protocol']);
  });

  it('zu große Antwort: die Sandbox bekommt LimitExceeded', () => {
    const { running, manager } = setup();
    const { id, sandbox } = running();
    sandbox.emit(request(1));
    const value = 'x'.repeat(PluginLimits.maxResponseBytes);
    expect(manager.send(id, { type: 'response', id: 1, result: { ok: true, value } }).ok).toBe(
      true,
    );
    expect(sandbox.posted.at(-1)).toMatchObject({ result: { ok: false, name: 'LimitExceeded' } });
  });
});

describe('Sandbox-Verwaltung: Zeitgrenzen (Review M11 W3)', () => {
  it('Protokollzeilen nach dem Befehl verlängern den Leerlauf nicht', () => {
    const { running, ended } = setup();
    const { sandbox } = running();
    sandbox.emit({ type: 'runDone', runId: 1, error: null });
    for (let t = 0; t < PluginLimits.idleMs && ended.length === 0; t += 10_000) {
      sandbox.emit({ type: 'log', text: 'noch da' });
      vi.advanceTimersByTime(10_000);
    }
    vi.advanceTimersByTime(200);
    expect(ended).toEqual(['finished']);
  });

  it('ein lange offenes Formular wird nicht bestraft, endlos offen bleibt es nicht', () => {
    const { running, ended } = setup();
    const { sandbox } = running();
    sandbox.emit(request(1, 'ui.askForm'));
    vi.advanceTimersByTime(SandboxBudgets.userWaitMs - 1_000);
    expect(ended).toEqual([]);
    vi.advanceTimersByTime(2_000);
    expect(ended).toEqual(['timeout']);
  });

  it('Rechnen hinter einer offenen Meldung → timeout', () => {
    const { running, ended } = setup();
    const { sandbox } = running();
    sandbox.emit(request(1, 'ui.showMessage'));
    for (let i = 0; i < SandboxBudgets.waitingCpuSeconds * 10; i++) {
      sandbox.cpu += 0.1;
      vi.advanceTimersByTime(PluginLimits.memoryPollMs);
    }
    expect(ended).toEqual([]);
    sandbox.cpu += 1;
    vi.advanceTimersByTime(PluginLimits.memoryPollMs);
    expect(ended).toEqual(['timeout']);
  });
});

describe('Sandbox-Verwaltung: Review M11 N7, N8', () => {
  it('die Protokollgrenze gilt je Befehl', () => {
    const { running, manager, messages } = setup(() => 0);
    const { id, sandbox } = running();
    const log = () => {
      for (let i = 0; i < 1_500; i++) sandbox.emit({ type: 'log', text: 'x' });
    };
    log();
    sandbox.emit({ type: 'runDone', runId: 1, error: null });
    vi.advanceTimersByTime(1_000);
    manager.send(id, { type: 'run', runId: 2, commandId: 'go' });
    log();
    expect(messages.filter((m) => (m as { type: string }).type === 'log')).toHaveLength(3_000);
  });

  it('wurde während des Ladens beendet oder entfernt, startet nichts', () => {
    const { manager, fakes } = setup();
    const start = (mark: number) =>
      manager.start(
        {
          source: 'plugin',
          id: 'demo',
          permissions: [],
          commands: [],
          code: '',
          language: 'de',
        },
        mark,
      ).ok;
    let mark = manager.mark();
    manager.stopSource('plugin', 'demo');
    expect(start(mark)).toBe(false);
    mark = manager.mark();
    manager.stopAll();
    expect(start(mark)).toBe(false);
    mark = manager.mark();
    manager.stopSource('plugin', 'other');
    expect(start(mark)).toBe(true);
    manager.stopAll();
    expect(fakes.all).toHaveLength(1);
  });
});

describe('Sandbox-Verwaltung: Antworten (Review M11 W5)', () => {
  const big = 'x'.repeat(30 * 1024 * 1024);
  const answer = (id: number) => ({
    type: 'response' as const,
    id,
    result: { ok: true as const, value: big },
  });

  it('stellt bei leerem Vorrat später zu, statt abzulehnen; Abbruch verwirft Wartendes', () => {
    const { running, manager, ended } = setup(() => 0);
    const { id, sandbox } = running();
    for (let i = 1; i <= 5; i++) sandbox.emit(request(i));
    const posted = () => sandbox.posted.length;
    const before = posted();
    for (let i = 1; i <= 4; i++) expect(manager.send(id, answer(i)).ok).toBe(true);
    expect(posted() - before).toBe(3);
    vi.advanceTimersByTime(2_500);
    expect(posted() - before).toBe(4);
    expect(manager.send(id, answer(5)).ok).toBe(true);
    manager.stop(id);
    vi.advanceTimersByTime(10_000);
    expect(posted() - before).toBe(4);
    expect(ended).toEqual(['stopped']);
  });
});
