import type { EcadRendererApiM15 } from '@ecad/core/contracts';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004; ab M15 `EcadRendererApiM15`. */
    readonly ecad: EcadRendererApiM15;
  }
}

export {};
