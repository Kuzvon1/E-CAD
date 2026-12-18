import { ok } from '@ecad/core';
import { IpcInvokeChannels, IpcSendChannels, type IpcInvokeChannel } from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { registerIpc, type IpcHandlers, type IpcMainLike } from './register';
import { requestValidators, sendValidators } from './validators';

interface FakeEvent {
  trusted: boolean;
}

function setup(trusted = true) {
  const invoke = new Map<string, (e: FakeEvent, p: unknown) => Promise<unknown>>();
  const send = new Map<string, (e: FakeEvent, p: unknown) => void>();
  const ipcMain: IpcMainLike<FakeEvent> = {
    handle: (c, l) => void invoke.set(c, l),
    on: (c, l) => void send.set(c, l),
  };
  const state = { status: 'none' } as const;
  const handlers = Object.fromEntries(
    Object.values(IpcInvokeChannels).map((c) => [c, vi.fn(() => Promise.resolve(ok(state)))]),
  ) as unknown as IpcHandlers;
  const logWrite = vi.fn();
  const sink = createMemorySink();
  registerIpc<FakeEvent>({
    ipcMain,
    handlers,
    sendHandlers: { 'log:write': logWrite },
    validators: requestValidators,
    sendValidators,
    isTrustedSender: (e) => e.trusted && trusted,
    logger: createLogger({ sink, minLevel: 'debug', scope: 'ipc' }),
  });
  return { invoke, send, handlers, logWrite, sink };
}

describe('registerIpc', () => {
  it('registriert alle Kanäle des Contracts', () => {
    const { invoke, send } = setup();
    expect([...invoke.keys()].sort()).toEqual(Object.values(IpcInvokeChannels).sort());
    expect([...send.keys()].sort()).toEqual(Object.values(IpcSendChannels).sort());
  });

  it('validiert vor dem Aufruf des Handlers', async () => {
    const { invoke, handlers } = setup();
    const bad = await invoke.get('project:update-info')?.({ trusted: true }, { nope: 1 });
    expect(bad).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(handlers['project:update-info']).not.toHaveBeenCalled();
    const good = await invoke.get('project:update-info')?.({ trusted: true }, { name: 'A' });
    expect(good).toMatchObject({ ok: true });
    expect(handlers['project:update-info']).toHaveBeenCalledWith({ name: 'A' });
  });

  it('weist nicht vertrauenswürdige Absender ab', async () => {
    const { invoke, send, handlers, logWrite, sink } = setup();
    const channel: IpcInvokeChannel = 'project:save';
    const result = await invoke.get(channel)?.({ trusted: false }, undefined);
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(handlers[channel]).not.toHaveBeenCalled();
    send.get('log:write')?.({ trusted: false }, { level: 'info', message: 'm' });
    expect(logWrite).not.toHaveBeenCalled();
    expect(sink.records.some((r) => r.level === 'warn')).toBe(true);
  });

  it('wandelt Ausnahmen im Handler in INTERNAL um', async () => {
    const { invoke, handlers } = setup();
    vi.mocked(handlers['project:close']).mockRejectedValueOnce(new Error('boom'));
    const result = await invoke.get('project:close')?.({ trusted: true }, undefined);
    expect(result).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });

  it('leitet gültige log:write-Nachrichten weiter und verwirft ungültige', () => {
    const { send, logWrite } = setup();
    send.get('log:write')?.({ trusted: true }, { level: 'info', message: 'm' });
    send.get('log:write')?.({ trusted: true }, { level: 'nope', message: 'm' });
    expect(logWrite).toHaveBeenCalledTimes(1);
  });
});
