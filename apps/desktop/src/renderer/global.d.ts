import type { EcadRendererApiM2 } from '@ecad/core/contracts';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004. */
    readonly ecad: EcadRendererApiM2;
  }
}

export {};
