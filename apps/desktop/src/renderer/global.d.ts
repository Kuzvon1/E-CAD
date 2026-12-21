import type { EcadDesktopApi } from '../shared/reportPreferences';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004; ab M6 `EcadRendererApiM6` (+ Übergangsfassung `reportPreferences`). */
    readonly ecad: EcadDesktopApi;
  }
}

export {};
