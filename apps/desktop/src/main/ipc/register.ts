import { ecadError, err } from '@ecad/core';
import {
  ArticleIpcInvokeChannels,
  DeliveryIpcInvokeChannels,
  type DeliveryIpcInvokeChannel,
  type DeliveryIpcInvokeMap,
  type DeliveryIpcRequestValidators,
  DocumentIpcInvokeChannels,
  DocumentIpcSendChannels,
  ExchangeIpcInvokeChannels,
  type ExchangeIpcInvokeChannel,
  type ExchangeIpcRequest,
  type ExchangeIpcRequestValidators,
  type ExchangeIpcResponse,
  ExtensionIpcInvokeChannels,
  type ExtensionIpcInvokeChannel,
  type ExtensionIpcRequest,
  type ExtensionIpcRequestValidators,
  type ExtensionIpcResponse,
  IpcInvokeChannels,
  IpcSendChannels,
  ReportIpcInvokeChannels,
  SymbolIpcInvokeChannels,
  WiringIpcInvokeChannels,
  type ArticleIpcInvokeChannel,
  type EcadResult,
  type ArticleIpcRequest,
  type ArticleIpcRequestValidators,
  type ArticleIpcResponse,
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
  PlcIpcInvokeChannels,
  type PlcIpcInvokeChannel,
  type PlcIpcRequest,
  type PlcIpcRequestValidators,
  type PlcIpcResponse,
  QualityIpcInvokeChannels,
  type QualityIpcInvokeChannel,
  type QualityIpcRequest,
  type QualityIpcRequestValidators,
  type QualityIpcWireResponse,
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
  type OutputIpcRequestValidators,
} from '@ecad/core/contracts';
import { outputChannels, type OutputIpcHandlers } from './outputHandlers';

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

/**
 * Handler der Kanalgruppe `article-library:*`, `article:*`, `report-template:*` und
 * `settings:set-csv-dialect` (M6, articleIpc.ts).
 */
export type ArticleIpcHandlers = {
  readonly [C in ArticleIpcInvokeChannel]: (
    request: ArticleIpcRequest<C>,
  ) => Promise<ArticleIpcResponse<C>>;
};

/** Handler der Kanalgruppe `plc:*` (M7, ADR 0042). */
export type PlcIpcHandlers = {
  readonly [C in PlcIpcInvokeChannel]: (request: PlcIpcRequest<C>) => Promise<PlcIpcResponse<C>>;
};

/** Handler der Kanalgruppen für Import/Export (M9, exchangeIpc.ts). */
export type ExchangeIpcHandlers = {
  readonly [C in ExchangeIpcInvokeChannel]: (
    request: ExchangeIpcRequest<C>,
  ) => Promise<ExchangeIpcResponse<C>>;
};

/** Handler der Kanäle für Stände, Regeldatei, Übersetzungen und Name (M10, qualityIpc.ts). */
export type QualityIpcHandlers = {
  readonly [C in QualityIpcInvokeChannel]: (
    request: QualityIpcRequest<C>,
  ) => Promise<QualityIpcWireResponse<C>>;
};

/** Handler der Kanäle für Makros, Plugins und Skripte (M11, extensionIpc.ts). */
export type ExtensionIpcHandlers = {
  readonly [C in ExtensionIpcInvokeChannel]: (
    request: ExtensionIpcRequest<C>,
  ) => Promise<ExtensionIpcResponse<C>>;
};

/** Handler der Kanäle aus delivery.ts (M12). */
export type DeliveryIpcHandlers = {
  readonly [C in DeliveryIpcInvokeChannel]: (
    request: DeliveryIpcInvokeMap[C]['request'],
  ) => Promise<EcadResult<DeliveryIpcInvokeMap[C]['response']>>;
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
  readonly articleHandlers: ArticleIpcHandlers;
  readonly plcHandlers: PlcIpcHandlers;
  readonly exchangeHandlers: ExchangeIpcHandlers;
  readonly qualityHandlers: QualityIpcHandlers;
  readonly extensionHandlers: ExtensionIpcHandlers;
  readonly deliveryHandlers: DeliveryIpcHandlers;
  readonly outputHandlers: OutputIpcHandlers;
  readonly sendHandlers: IpcSendHandlers;
  readonly documentSendHandlers: DocumentIpcSendHandlers;
  readonly validators: IpcRequestValidators;
  readonly documentValidators: DocumentIpcRequestValidators;
  readonly symbolValidators: SymbolIpcRequestValidators;
  readonly wiringValidators: WiringIpcRequestValidators;
  readonly reportValidators: ReportIpcRequestValidators;
  readonly articleValidators: ArticleIpcRequestValidators;
  readonly plcValidators: PlcIpcRequestValidators;
  readonly exchangeValidators: ExchangeIpcRequestValidators;
  readonly qualityValidators: QualityIpcRequestValidators;
  readonly extensionValidators: ExtensionIpcRequestValidators;
  readonly deliveryValidators: DeliveryIpcRequestValidators;
  readonly outputValidators: OutputIpcRequestValidators;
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
  for (const channel of Object.values(ArticleIpcInvokeChannels)) {
    registerInvoke(channel, options.articleValidators[channel], options.articleHandlers[channel]);
  }
  for (const channel of Object.values(PlcIpcInvokeChannels)) {
    registerInvoke(channel, options.plcValidators[channel], options.plcHandlers[channel]);
  }
  for (const channel of Object.values(ExchangeIpcInvokeChannels)) {
    registerInvoke(channel, options.exchangeValidators[channel], options.exchangeHandlers[channel]);
  }
  for (const channel of Object.values(QualityIpcInvokeChannels)) {
    registerInvoke(channel, options.qualityValidators[channel], options.qualityHandlers[channel]);
  }
  for (const channel of Object.values(ExtensionIpcInvokeChannels)) {
    registerInvoke(
      channel,
      options.extensionValidators[channel],
      options.extensionHandlers[channel],
    );
  }
  for (const channel of Object.values(DeliveryIpcInvokeChannels)) {
    registerInvoke(channel, options.deliveryValidators[channel], options.deliveryHandlers[channel]);
  }
  for (const channel of outputChannels) {
    registerInvoke(channel, options.outputValidators[channel], options.outputHandlers[channel]);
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
