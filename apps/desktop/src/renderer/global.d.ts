import type { EcadApi } from '@ecad/core/contracts';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004. */
    readonly ecad: EcadApi;
  }
}

export {};
