import type { EcadRendererApiM10 } from '@ecad/core/contracts';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004; ab M10 `EcadRendererApiM10`. */
    readonly ecad: EcadRendererApiM10;
  }
}

export {};
