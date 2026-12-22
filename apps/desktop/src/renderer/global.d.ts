import type { EcadRendererApiM7 } from '@ecad/core/contracts';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004; ab M7 `EcadRendererApiM7`. */
    readonly ecad: EcadRendererApiM7;
  }
}

export {};
