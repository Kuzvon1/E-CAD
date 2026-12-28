import type { EcadRendererApiM12 } from '@ecad/core/contracts';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004; ab M12 `EcadRendererApiM12`. */
    readonly ecad: EcadRendererApiM12;
  }
}

export {};
