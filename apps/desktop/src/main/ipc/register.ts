import { ecadError, err } from '@ecad/core';
import {
  IpcInvokeChannels,
  IpcSendChannels,
  type IpcInvokeChannel,
  type IpcRequest,
  type IpcRequestValidators,
  type IpcResponse,
  type IpcSendChannel,
  type IpcSendMap,
  type IpcSendValidators,
  type Logger,
} from '@ecad/core/contracts';

/** Ein Handler je Invoke-Kanal; der Typ erzwingt Vollständigkeit. */
export type IpcHandlers = {
  readonly [C in IpcInvokeChannel]: (request: IpcRequest<C>) => Promise<IpcResponse<C>>;
};

export type IpcSendHandlers = {
  readonly [C in IpcSendChannel]: (request: IpcSendMap[C]) => void;
};

/** Minimale Sicht auf `ipcMain`, damit die Registrierung ohne Electron testbar ist. */
export interface IpcMainLike<Event> {
  handle(channel: string, listener: (event: Event, payload: unknown) => Promise<unknown>): void;
  on(channel: string, listener: (event: Event, payload: unknown) => void): void;
}

export interface RegisterIpcOptions<Event> {
  readonly ipcMain: IpcMainLike<Event>;
  readonly handlers: IpcHandlers;
  readonly sendHandlers: IpcSendHandlers;
  readonly validators: IpcRequestValidators;
  readonly sendValidators: IpcSendValidators;
  /** Prüft Absender (eigenes Hauptfenster, erwartete Herkunft). */
  readonly isTrustedSender: (event: Event) => boolean;
  readonly logger: Logger;
}

/** Registriert alle Kanäle aus dem Contract, jeweils mit Absenderprüfung und Validierung. */
export function registerIpc<Event>(options: RegisterIpcOptions<Event>): void {
  const { ipcMain, handlers, sendHandlers, validators, sendValidators, logger } = options;

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- C korreliert Validator und Handler
  function registerInvoke<C extends IpcInvokeChannel>(channel: C): void {
    ipcMain.handle(channel, async (event, payload) => {
      if (!options.isTrustedSender(event)) {
        logger.warn('ipc request from untrusted sender rejected', { channel });
        return err(ecadError('VALIDATION_FAILED', undefined, 'untrusted sender'));
      }
      const validated = validators[channel](payload);
      if (!validated.ok) {
        logger.warn('ipc payload rejected', { channel, detail: validated.error.detail });
        return validated;
      }
      try {
        return await handlers[channel](validated.value);
      } catch (cause) {
        logger.error('ipc handler failed', { channel, cause });
        return err(ecadError('INTERNAL', undefined, 'handler threw'));
      }
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- C korreliert Validator und Handler
  function registerSend<C extends IpcSendChannel>(channel: C): void {
    ipcMain.on(channel, (event, payload) => {
      if (!options.isTrustedSender(event)) {
        logger.warn('ipc message from untrusted sender dropped', { channel });
        return;
      }
      const validated = sendValidators[channel](payload);
      if (!validated.ok) {
        logger.warn('ipc payload rejected', { channel, detail: validated.error.detail });
        return;
      }
      try {
        sendHandlers[channel](validated.value);
      } catch (cause) {
        logger.error('ipc send handler failed', { channel, cause });
      }
    });
  }

  for (const channel of Object.values(IpcInvokeChannels)) registerInvoke(channel);
  for (const channel of Object.values(IpcSendChannels)) registerSend(channel);
}
