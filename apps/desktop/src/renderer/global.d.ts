import type { EcadRendererApiM3 } from '@ecad/core/contracts';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004. */
    readonly ecad: EcadRendererApiM3;
  }
}

export {};
