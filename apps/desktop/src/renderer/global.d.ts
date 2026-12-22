import type { EcadRendererApiM9 } from '@ecad/core/contracts';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004; ab M9 `EcadRendererApiM9`. */
    readonly ecad: EcadRendererApiM9;
  }
}

export {};
