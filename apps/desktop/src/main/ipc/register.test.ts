import { ok } from '@ecad/core';
import {
  ArticleIpcInvokeChannels,
  DeliveryIpcInvokeChannels,
  DocumentIpcInvokeChannels,
  DocumentIpcSendChannels,
  IpcInvokeChannels,
  IpcSendChannels,
  SymbolIpcInvokeChannels,
  WiringIpcInvokeChannels,
  NetlistFormat,
  ReportIpcInvokeChannels,
  PlcIpcInvokeChannels,
  ExchangeIpcInvokeChannels,
  QualityIpcInvokeChannels,
  ExtensionIpcInvokeChannels,
  type IpcInvokeChannel,
} from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import {
  registerIpc,
  type DocumentIpcHandlers,
  type IpcHandlers,
  type IpcMainLike,
  type ReportIpcHandlers,
  type ArticleIpcHandlers,
  type PlcIpcHandlers,
  type ExchangeIpcHandlers,
  type QualityIpcHandlers,
  type ExtensionIpcHandlers,
  type SymbolIpcHandlers,
  type WiringIpcHandlers,
  type DeliveryIpcHandlers,
} from './register';
import { deliveryRequestValidators } from './deliveryValidators';
import { outputChannels, type OutputIpcHandlers } from './outputHandlers';
import { outputRequestValidators } from './outputValidators';
import {
  documentRequestValidators,
  documentSendValidators,
  requestValidators,
  sendValidators,
  symbolRequestValidators,
  wiringRequestValidators,
} from './validators';
import { articleRequestValidators } from '../articles/articleValidators';
import { reportRequestValidators } from './reportValidators';
import { plcRequestValidators } from './plcValidators';
import { exchangeRequestValidators } from './exchangeValidators';
import { qualityRequestValidators } from './qualityValidators';
import { extensionRequestValidators } from './extensionValidators';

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
  const documentHandlers = Object.fromEntries(
    Object.values(DocumentIpcInvokeChannels).map((c) => [
      c,
      vi.fn(() => Promise.resolve(ok(null))),
    ]),
  ) as unknown as DocumentIpcHandlers;
  const symbolHandlers = Object.fromEntries(
    Object.values(SymbolIpcInvokeChannels).map((c) => [c, vi.fn(() => Promise.resolve(ok(null)))]),
  ) as unknown as SymbolIpcHandlers;
  const wiringHandlers = Object.fromEntries(
    Object.values(WiringIpcInvokeChannels).map((c) => [c, vi.fn(() => Promise.resolve(ok(null)))]),
  ) as unknown as WiringIpcHandlers;
  const reportHandlers = Object.fromEntries(
    Object.values(ReportIpcInvokeChannels).map((c) => [c, vi.fn(() => Promise.resolve(ok(null)))]),
  ) as unknown as ReportIpcHandlers;
  const articleHandlers = Object.fromEntries(
    Object.values(ArticleIpcInvokeChannels).map((c) => [c, vi.fn(() => Promise.resolve(ok(null)))]),
  ) as unknown as ArticleIpcHandlers;
  const plcHandlers = Object.fromEntries(
    Object.values(PlcIpcInvokeChannels).map((c) => [c, vi.fn(() => Promise.resolve(ok(null)))]),
  ) as unknown as PlcIpcHandlers;
  const exchangeHandlers = Object.fromEntries(
    Object.values(ExchangeIpcInvokeChannels).map((c) => [
      c,
      vi.fn(() => Promise.resolve(ok(null))),
    ]),
  ) as unknown as ExchangeIpcHandlers;
  const qualityHandlers = Object.fromEntries(
    Object.values(QualityIpcInvokeChannels).map((c) => [c, vi.fn(() => Promise.resolve(ok(null)))]),
  ) as unknown as QualityIpcHandlers;
  const extensionHandlers = Object.fromEntries(
    Object.values(ExtensionIpcInvokeChannels).map((c) => [
      c,
      vi.fn(() => Promise.resolve(ok(null))),
    ]),
  ) as unknown as ExtensionIpcHandlers;
  const deliveryHandlers: DeliveryIpcHandlers = {
    'help:open-manual': vi.fn(() => Promise.resolve(ok(null))),
  };
  const menuState = vi.fn();
  const logWrite = vi.fn();
  const sink = createMemorySink();
  registerIpc<FakeEvent>({
    ipcMain,
    handlers,
    documentHandlers,
    symbolHandlers,
    wiringHandlers,
    reportHandlers,
    articleHandlers,
    plcHandlers,
    exchangeHandlers,
    qualityHandlers,
    extensionHandlers,
    deliveryHandlers,
    deliveryValidators: deliveryRequestValidators,
    outputHandlers: Object.fromEntries(
      outputChannels.map((channel) => [channel, () => Promise.resolve(ok(null))]),
    ) as unknown as OutputIpcHandlers,
    outputValidators: outputRequestValidators,
    sendHandlers: { 'log:write': logWrite },
    documentSendHandlers: { 'editor:menu-state': menuState },
    extensionValidators: extensionRequestValidators,
    validators: requestValidators,
    documentValidators: documentRequestValidators,
    symbolValidators: symbolRequestValidators,
    wiringValidators: wiringRequestValidators,
    reportValidators: reportRequestValidators,
    articleValidators: articleRequestValidators,
    plcValidators: plcRequestValidators,
    exchangeValidators: exchangeRequestValidators,
    qualityValidators: qualityRequestValidators,
    sendValidators,
    documentSendValidators,
    isTrustedSender: (e) => e.trusted && trusted,
    logger: createLogger({ sink, minLevel: 'debug', scope: 'ipc' }),
  });
  return {
    invoke,
    send,
    handlers,
    documentHandlers,
    symbolHandlers,
    wiringHandlers,
    reportHandlers,
    articleHandlers,
    plcHandlers,
    exchangeHandlers,
    qualityHandlers,
    extensionHandlers,
    menuState,
    logWrite,
    sink,
  };
}

describe('registerIpc', () => {
  it('registriert alle Kanäle des Contracts', () => {
    const { invoke, send } = setup();
    expect([...invoke.keys()].sort()).toEqual(
      [
        ...Object.values(IpcInvokeChannels),
        ...Object.values(DocumentIpcInvokeChannels),
        ...Object.values(SymbolIpcInvokeChannels),
        ...Object.values(WiringIpcInvokeChannels),
        ...Object.values(ReportIpcInvokeChannels),
        ...Object.values(ArticleIpcInvokeChannels),
        ...Object.values(PlcIpcInvokeChannels),
        ...Object.values(ExchangeIpcInvokeChannels),
        ...Object.values(QualityIpcInvokeChannels),
        ...Object.values(ExtensionIpcInvokeChannels),
        ...outputChannels,
        ...Object.values(DeliveryIpcInvokeChannels),
      ].sort(),
    );
    expect([...send.keys()].sort()).toEqual(
      [...Object.values(IpcSendChannels), ...Object.values(DocumentIpcSendChannels)].sort(),
    );
  });

  it('Austausch-Kanäle (M9) lehnen fremde Absender und unbekannte Felder ab', async () => {
    const { invoke, exchangeHandlers } = setup();
    for (const channel of Object.values(ExchangeIpcInvokeChannels)) {
      expect(await invoke.get(channel)?.({ trusted: false }, undefined)).toMatchObject({
        ok: false,
      });
      expect(await invoke.get(channel)?.({ trusted: true }, { path: 'C:/x' })).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
      expect(exchangeHandlers[channel]).not.toHaveBeenCalled();
    }
  });

  it('M10-Kanäle lehnen fremde Absender und unbekannte Felder ab', async () => {
    const { invoke, qualityHandlers } = setup();
    for (const channel of Object.values(QualityIpcInvokeChannels)) {
      expect(await invoke.get(channel)?.({ trusted: false }, undefined)).toMatchObject({
        ok: false,
      });
      expect(await invoke.get(channel)?.({ trusted: true }, { path: 'C:/x' })).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
      expect(qualityHandlers[channel]).not.toHaveBeenCalled();
    }
  });

  it('M11-Kanäle lehnen fremde Absender und unbekannte Felder ab', async () => {
    const { invoke, extensionHandlers } = setup();
    for (const channel of Object.values(ExtensionIpcInvokeChannels)) {
      expect(await invoke.get(channel)?.({ trusted: false }, undefined)).toMatchObject({
        ok: false,
      });
      expect(await invoke.get(channel)?.({ trusted: true }, { path: 'C:/x' })).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
      expect(extensionHandlers[channel]).not.toHaveBeenCalled();
    }
  });

  it('plc:* läuft über Absenderprüfung und Validator', async () => {
    const { invoke, plcHandlers } = setup();
    expect(await invoke.get('plc:import')?.({ trusted: false }, undefined)).toMatchObject({
      ok: false,
    });
    expect(await invoke.get('plc:import')?.({ trusted: true }, { path: 'x' })).toMatchObject({
      ok: false,
    });
    expect(plcHandlers['plc:import']).not.toHaveBeenCalled();
    await invoke.get('plc:import')?.({ trusted: true }, undefined);
    expect(plcHandlers['plc:import']).toHaveBeenCalledOnce();
  });

  it('report:* und M6-Kanäle laufen über Absenderprüfung und Validator', async () => {
    const { invoke, reportHandlers, articleHandlers } = setup();
    const csv = { table: { header: ['a'], rows: [['1']] }, dialect: 'excelDe', suggestedName: 'x' };
    expect(await invoke.get('report:export-csv')?.({ trusted: false }, csv)).toMatchObject({
      ok: false,
    });
    expect(
      await invoke.get('report:export-csv')?.({ trusted: true }, { ...csv, dialect: 'x' }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(reportHandlers['report:export-csv']).not.toHaveBeenCalled();
    expect(await invoke.get('report:export-csv')?.({ trusted: true }, csv)).toMatchObject({
      ok: true,
    });
    expect(reportHandlers['report:export-csv']).toHaveBeenCalledWith(csv);
    expect(
      await invoke.get('settings:set-csv-dialect')?.({ trusted: true }, { csvDialect: 'nope' }),
    ).toMatchObject({ ok: false });
    expect(articleHandlers['settings:set-csv-dialect']).not.toHaveBeenCalled();
    expect(
      await invoke.get('article:open-datasheet')?.(
        { trusted: true },
        { url: 'javascript:alert(1)' },
      ),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(articleHandlers['article:open-datasheet']).not.toHaveBeenCalled();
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

  it('validiert document:apply-changes (gültig, ungültig, übergroß)', async () => {
    const { invoke, documentHandlers } = setup();
    const call = (payload: unknown) =>
      invoke.get('document:apply-changes')?.({ trusted: true }, payload);
    const valid = { sessionId: 's', baseRevision: 0, changeSet: { changes: [] } };
    expect(await call(valid)).toMatchObject({ ok: true });
    expect(documentHandlers['document:apply-changes']).toHaveBeenCalledTimes(1);
    expect(await call({ ...valid, extra: 1 })).toMatchObject({ ok: false });
    expect(await call({ ...valid, baseRevision: -1 })).toMatchObject({ ok: false });
    expect(await call({ ...valid, changeSet: { changes: [{ kind: 'x' }] } })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_DOCUMENT_CHANGE' },
    });
    const huge = { ...valid, changeSet: { changes: ['x'.repeat(65 * 1024 * 1024)] } };
    expect(await call(huge)).toMatchObject({ ok: false });
    expect(documentHandlers['document:apply-changes']).toHaveBeenCalledTimes(1);
  });

  it('validiert flush-completed und Menüzustand', async () => {
    const { invoke, send, documentHandlers, menuState } = setup();
    const flush = invoke.get('document:flush-completed');
    expect(await flush?.({ trusted: true }, { requestId: 'r', revision: 3 })).toMatchObject({
      ok: true,
    });
    expect(await flush?.({ trusted: true }, { requestId: '', revision: 3 })).toMatchObject({
      ok: false,
    });
    expect(documentHandlers['document:flush-completed']).toHaveBeenCalledTimes(1);
    const state = {
      canUndo: true,
      canRedo: false,
      undoLabelKey: 'commands.drawLine',
      redoLabelKey: null,
      hasSelection: false,
      gridVisible: true,
      snapEnabled: true,
    };
    send.get('editor:menu-state')?.({ trusted: true }, state);
    send.get('editor:menu-state')?.({ trusted: true }, { ...state, canUndo: 'ja' });
    expect(menuState).toHaveBeenCalledTimes(1);
    // M2: optionale Felder
    send.get('editor:menu-state')?.(
      { trusted: true },
      { ...state, canPaste: true, canTransform: false, hasDeviceSelection: true },
    );
    send.get('editor:menu-state')?.({ trusted: true }, { ...state, canPaste: 'ja' });
    send.get('editor:menu-state')?.({ trusted: true }, { ...state, unknown: true });
    expect(menuState).toHaveBeenCalledTimes(2);
    // M3: optionale Felder
    send.get('editor:menu-state')?.(
      { trusted: true },
      { ...state, hasWireSelection: true, wireColorsVisible: false },
    );
    send.get('editor:menu-state')?.({ trusted: true }, { ...state, wireColorsVisible: 1 });
    expect(menuState).toHaveBeenCalledTimes(3);
    // M4: optionale Felder
    send.get('editor:menu-state')?.(
      { trusted: true },
      { ...state, canFollowCrossReference: true, canNavigateBack: false, canNavigateForward: true },
    );
    send.get('editor:menu-state')?.({ trusted: true }, { ...state, canNavigateBack: 'ja' });
    send.get('editor:menu-state')?.({ trusted: true }, { ...state, canFollowCrossReference: 1 });
    expect(menuState).toHaveBeenCalledTimes(4);
  });

  it('prüft symbol-library:* strikt (Absender, Nutzlast, Bibliotheksinhalt, Größe)', async () => {
    const { invoke, symbolHandlers } = setup();
    const imp = invoke.get('symbol-library:import');
    const exp = invoke.get('symbol-library:export');
    expect(await imp?.({ trusted: true }, undefined)).toMatchObject({ ok: true });
    expect(await imp?.({ trusted: true }, { path: 'C:/x' })).toMatchObject({ ok: false });
    expect(await imp?.({ trusted: false }, undefined)).toMatchObject({ ok: false });
    expect(symbolHandlers['symbol-library:import']).toHaveBeenCalledTimes(1);
    expect(await exp?.({ trusted: true }, { file: { format: 'x' } })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_SYMBOL_LIBRARY' },
    });
    expect(await exp?.({ trusted: true }, { file: {}, path: 'C:/x' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    const huge = { file: { text: 'x'.repeat(17 * 1024 * 1024) } };
    expect(await exp?.({ trusted: true }, huge)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(symbolHandlers['symbol-library:export']).not.toHaveBeenCalled();
  });

  it('prüft netlist:export strikt (Absender, Felder, Inhalt, Größe, Dateiname)', async () => {
    const { invoke, wiringHandlers } = setup();
    const exp = invoke.get('netlist:export');
    const file = { format: NetlistFormat.id, formatVersion: 1, nets: [], unconnected: [] };
    expect(await exp?.({ trusted: true }, { file, suggestedName: 'Anlage 1' })).toMatchObject({
      ok: true,
    });
    expect(wiringHandlers['netlist:export']).toHaveBeenLastCalledWith({
      file,
      suggestedName: 'Anlage 1',
    });
    // ungültiger Name wird ersetzt, nicht abgelehnt
    await exp?.({ trusted: true }, { file, suggestedName: '..\\x/y' });
    expect(wiringHandlers['netlist:export']).toHaveBeenLastCalledWith({
      file,
      suggestedName: 'netlist',
    });
    expect(await exp?.({ trusted: false }, { file, suggestedName: 'a' })).toMatchObject({
      ok: false,
    });
    expect(
      await exp?.({ trusted: true }, { file, suggestedName: 'a', path: 'C:/x' }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(await exp?.({ trusted: true }, { file })).toMatchObject({ ok: false });
    expect(
      await exp?.({ trusted: true }, { file: { ...file, format: 'x' }, suggestedName: 'a' }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    const huge = { file: { text: 'x'.repeat(65 * 1024 * 1024) }, suggestedName: 'a' };
    expect(await exp?.({ trusted: true }, huge)).toMatchObject({ ok: false });
    expect(wiringHandlers['netlist:export']).toHaveBeenCalledTimes(2);
  });
});
