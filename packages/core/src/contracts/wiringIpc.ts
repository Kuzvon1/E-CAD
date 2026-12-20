import type { NetlistFile } from './connectivity';
import type { EcadResult } from './errors';
import type { EcadRendererApiM2 } from './symbolIpc';

/**
 * IPC-Erweiterung M3: Netzliste exportieren (docs/adr/0020-netzliste-format-und-golden-tests.md).
 *
 * Eigene Kanalgruppe mit eigener Validator-Map (wie documentIpc.ts/symbolIpc.ts). Main MUSS alle vier
 * Gruppen vollständig registrieren. Es gelten alle Regeln aus ipc.ts (Renderer nicht vertrauenswürdig,
 * Dateipfade nur aus Main-Dialogen, Antworten als EcadResult).
 *
 * - Netze, Netzliste und Regelprüfung berechnet der Renderer (Modell lebt dort, ADR 0013); dafür ist
 *   keine IPC nötig.
 * - Export: Renderer übergibt die Netzliste; Main prüft sie (core `validateNetlistFile`, Größe
 *   `NetlistLimits.fileMaxBytes`), serialisiert kanonisch (core `serializeNetlist`, NICHT den vom
 *   Renderer gelieferten Text) und schreibt über den Speichern-Dialog (`*.ecadnet.json`).
 */

export const WiringIpcInvokeChannels = {
  netlistExport: 'netlist:export',
} as const;

export type WiringIpcInvokeChannel =
  (typeof WiringIpcInvokeChannels)[keyof typeof WiringIpcInvokeChannels];

export interface NetlistExportRequest {
  readonly file: NetlistFile;
  /**
   * Vorschlag für den Dateinamen im Dialog, ohne Pfad und Endung (z. B. Projektname). Main prüft das
   * Muster `NetlistExportLimits.suggestedNamePattern` und ersetzt sonst durch `netlist`.
   */
  readonly suggestedName: string;
}

export const NetlistExportLimits = {
  suggestedNamePattern: '^[^\\\\/:*?"<>|\\x00-\\x1f]{1,100}$',
} as const;

export interface WiringIpcInvokeMap {
  'netlist:export': { request: NetlistExportRequest; response: null };
}

export type WiringIpcRequest<C extends WiringIpcInvokeChannel> = WiringIpcInvokeMap[C]['request'];
export type WiringIpcResponse<C extends WiringIpcInvokeChannel> = EcadResult<
  WiringIpcInvokeMap[C]['response']
>;

/** Laufzeitvalidierung in Main, vollständig je Kanal. Inhalt der Netzliste prüft core. */
export type WiringIpcRequestValidators = {
  readonly [C in WiringIpcInvokeChannel]: (payload: unknown) => EcadResult<WiringIpcRequest<C>>;
};

export interface EcadNetlistApi {
  /** Fehler: CANCELLED, VALIDATION_FAILED, FILE_ACCESS_DENIED, SAVE_FAILED. */
  exportNetlist(request: NetlistExportRequest): Promise<WiringIpcResponse<'netlist:export'>>;
}

/**
 * Renderer-API ab M3. Der Preload exponiert dieses Objekt (eingefroren) als `window.ecad`;
 * `global.d.ts` typisiert `window.ecad` ab M3 als `EcadRendererApiM3`.
 */
export interface EcadRendererApiM3 extends EcadRendererApiM2 {
  readonly netlist: EcadNetlistApi;
}
