import type { EcadRendererApiM11 } from '@ecad/core/contracts';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004; ab M11 `EcadRendererApiM11`. */
    readonly ecad: EcadRendererApiM11;
  }
}

export {};
