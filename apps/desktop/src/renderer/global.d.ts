import type { EcadDesktopApi } from '../shared/reportPreferences';

declare global {
  interface Window {
    /** Vom Preload bereitgestellt (contextBridge), siehe ADR 0004; ab M5 `EcadRendererApiM5` + Berichtseinstellungen. */
    readonly ecad: EcadDesktopApi;
  }
}

export {};
