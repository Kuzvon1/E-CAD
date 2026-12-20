import { ecadError, err } from '@ecad/core';
import {
  DocumentIpcInvokeChannels,
  DocumentIpcSendChannels,
  IpcInvokeChannels,
  IpcSendChannels,
  ReportIpcInvokeChannels,
  SymbolIpcInvokeChannels,
  WiringIpcInvokeChannels,
  type DocumentIpcInvokeChannel,
  type DocumentIpcRequest,
  type DocumentIpcResponse,
  type DocumentIpcSendChannel,
  type DocumentIpcSendMap,
  type DocumentIpcRequestValidators,
  type DocumentIpcSendValidators,
  type IpcInvokeChannel,
  type IpcRequest,
  type IpcRequestValidators,
  type IpcResponse,
  type IpcSendChannel,
  type IpcSendMap,
  type IpcSendValidators,
  type Logger,
  type ReportIpcInvokeChannel,
  type ReportIpcRequest,
  type ReportIpcRequestValidators,
  type ReportIpcResponse,
  type SymbolIpcInvokeChannel,
  type SymbolIpcRequest,
  type SymbolIpcRequestValidators,
  type SymbolIpcResponse,
  type WiringIpcInvokeChannel,
  type WiringIpcRequest,
  type WiringIpcRequestValidators,
  type WiringIpcResponse,
} from '@ecad/core/contracts';
import {
  ReportPreferencesIpcInvokeChannels,
  type ReportPreferencesIpcInvokeChannel,
  type ReportPreferencesIpcRequest,
  type ReportPreferencesIpcRequestValidators,
  type ReportPreferencesIpcResponse,
} from '../../shared/reportPreferences';

/** Ein Handler je Invoke-Kanal; der Typ erzwingt Vollständigkeit. */
export type IpcHandlers = {
  readonly [C in IpcInvokeChannel]: (request: IpcRequest<C>) => Promise<IpcResponse<C>>;
};

/** Handler der Kanalgruppe `document:*` (M1). */
export type DocumentIpcHandlers = {
  readonly [C in DocumentIpcInvokeChannel]: (
    request: DocumentIpcRequest<C>,
  ) => Promise<DocumentIpcResponse<C>>;
};

/** Handler der Kanalgruppe `symbol-library:*` (M2). */
export type SymbolIpcHandlers = {
  readonly [C in SymbolIpcInvokeChannel]: (
    request: SymbolIpcRequest<C>,
  ) => Promise<SymbolIpcResponse<C>>;
};

/** Handler der Kanalgruppe `netlist:*` (M3). */
export type WiringIpcHandlers = {
  readonly [C in WiringIpcInvokeChannel]: (
    request: WiringIpcRequest<C>,
  ) => Promise<WiringIpcResponse<C>>;
};

/** Handler der Kanalgruppe `report:*` (M5, ADR 0033). */
export type ReportIpcHandlers = {
  readonly [C in ReportIpcInvokeChannel]: (
    request: ReportIpcRequest<C>,
  ) => Promise<ReportIpcResponse<C>>;
};

/** Handler der Kanalgruppe `report-preferences:*` (App-Einstellung CSV-Dialekt, M5 T11). */
export type ReportPreferencesIpcHandlers = {
  readonly [C in ReportPreferencesIpcInvokeChannel]: (
    request: ReportPreferencesIpcRequest<C>,
  ) => Promise<ReportPreferencesIpcResponse<C>>;
};

export type IpcSendHandlers = {
  readonly [C in IpcSendChannel]: (request: IpcSendMap[C]) => void;
};

export type DocumentIpcSendHandlers = {
  readonly [C in DocumentIpcSendChannel]: (request: DocumentIpcSendMap[C]) => void;
};

/** Minimale Sicht auf `ipcMain`, damit die Registrierung ohne Electron testbar ist. */
export interface IpcMainLike<Event> {
  handle(channel: string, listener: (event: Event, payload: unknown) => Promise<unknown>): void;
  on(channel: string, listener: (event: Event, payload: unknown) => void): void;
}

export interface RegisterIpcOptions<Event> {
  readonly ipcMain: IpcMainLike<Event>;
  readonly handlers: IpcHandlers;
  readonly documentHandlers: DocumentIpcHandlers;
  readonly symbolHandlers: SymbolIpcHandlers;
  readonly wiringHandlers: WiringIpcHandlers;
  readonly reportHandlers: ReportIpcHandlers;
  readonly reportPreferencesHandlers: ReportPreferencesIpcHandlers;
  readonly sendHandlers: IpcSendHandlers;
  readonly documentSendHandlers: DocumentIpcSendHandlers;
  readonly validators: IpcRequestValidators;
  readonly documentValidators: DocumentIpcRequestValidators;
  readonly symbolValidators: SymbolIpcRequestValidators;
  readonly wiringValidators: WiringIpcRequestValidators;
  readonly reportValidators: ReportIpcRequestValidators;
  readonly reportPreferencesValidators: ReportPreferencesIpcRequestValidators;
  readonly sendValidators: IpcSendValidators;
  readonly documentSendValidators: DocumentIpcSendValidators;
  /** Prüft Absender (eigenes Hauptfenster, erwartete Herkunft). */
  readonly isTrustedSender: (event: Event) => boolean;
  readonly logger: Logger;
}

type AnyHandler = (request: never) => Promise<unknown>;
type AnyValidator = (payload: unknown) => { ok: boolean };

/** Registriert alle Kanäle aller Gruppen, jeweils mit Absenderprüfung und Validierung. */
export function registerIpc<Event>(options: RegisterIpcOptions<Event>): void {
  const { ipcMain, logger } = options;

  const registerInvoke = (channel: string, validate: AnyValidator, handle: AnyHandler): void => {
    ipcMain.handle(channel, async (event, payload) => {
      if (!options.isTrustedSender(event)) {
        logger.warn('ipc request from untrusted sender rejected', { channel });
        return err(ecadError('VALIDATION_FAILED', undefined, 'untrusted sender'));
      }
      const validated = validate(payload) as { ok: boolean; value?: unknown; error?: unknown };
      if (!validated.ok) {
        logger.warn('ipc payload rejected', {
          channel,
          detail: (validated.error as { detail?: string } | undefined)?.detail,
        });
        return validated;
      }
      try {
        return await (handle as (request: unknown) => Promise<unknown>)(validated.value);
      } catch (cause) {
        logger.error('ipc handler failed', { channel, cause });
        return err(ecadError('INTERNAL', undefined, 'handler threw'));
      }
    });
  };

  const registerSend = (
    channel: string,
    validate: AnyValidator,
    handle: (request: never) => void,
  ): void => {
    ipcMain.on(channel, (event, payload) => {
      if (!options.isTrustedSender(event)) {
        logger.warn('ipc message from untrusted sender dropped', { channel });
        return;
      }
      const validated = validate(payload) as { ok: boolean; value?: unknown; error?: unknown };
      if (!validated.ok) {
        logger.warn('ipc payload rejected', {
          channel,
          detail: (validated.error as { detail?: string } | undefined)?.detail,
        });
        return;
      }
      try {
        (handle as (request: unknown) => void)(validated.value);
      } catch (cause) {
        logger.error('ipc send handler failed', { channel, cause });
      }
    });
  };

  for (const channel of Object.values(IpcInvokeChannels)) {
    registerInvoke(channel, options.validators[channel], options.handlers[channel]);
  }
  for (const channel of Object.values(DocumentIpcInvokeChannels)) {
    registerInvoke(channel, options.documentValidators[channel], options.documentHandlers[channel]);
  }
  for (const channel of Object.values(SymbolIpcInvokeChannels)) {
    registerInvoke(channel, options.symbolValidators[channel], options.symbolHandlers[channel]);
  }
  for (const channel of Object.values(WiringIpcInvokeChannels)) {
    registerInvoke(channel, options.wiringValidators[channel], options.wiringHandlers[channel]);
  }
  for (const channel of Object.values(ReportIpcInvokeChannels)) {
    registerInvoke(channel, options.reportValidators[channel], options.reportHandlers[channel]);
  }
  for (const channel of Object.values(ReportPreferencesIpcInvokeChannels)) {
    registerInvoke(
      channel,
      options.reportPreferencesValidators[channel],
      options.reportPreferencesHandlers[channel],
    );
  }
  for (const channel of Object.values(IpcSendChannels)) {
    registerSend(channel, options.sendValidators[channel], options.sendHandlers[channel]);
  }
  for (const channel of Object.values(DocumentIpcSendChannels)) {
    registerSend(
      channel,
      options.documentSendValidators[channel],
      options.documentSendHandlers[channel],
    );
  }
}
