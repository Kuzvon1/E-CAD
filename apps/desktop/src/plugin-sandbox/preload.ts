/**
 * Preload der Sandbox-Fenster (ADR 0068): reicht Zeichenketten weiter, sonst nichts. Nur Typ-Importe, damit kein
 * gemeinsamer Chunk mit dem App-Preload entsteht (ein sandboxed Preload kann nichts nachladen).
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { PluginLimits, PluginSandboxChannel } from '@ecad/core/contracts';

const channel: typeof PluginSandboxChannel = 'plugin-sandbox:message';
const maxLength: typeof PluginLimits.maxMessageBytes = 4_194_304;

contextBridge.exposeInMainWorld(
  'ecadSandbox',
  Object.freeze({
    send(message: unknown): void {
      // Geprüft wird in Main. Das Kürzen hält nur übergroße Zeichenketten aus dem Main-Prozess heraus.
      ipcRenderer.send(
        channel,
        typeof message === 'string' ? message.slice(0, maxLength + 1) : '',
      );
    },
    onMessage(listener: (message: string) => void): void {
      ipcRenderer.on(channel, (_event, message: string) => {
        listener(message);
      });
    },
  }),
);
