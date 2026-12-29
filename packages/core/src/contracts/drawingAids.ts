/**
 * Bedienung zu M13: App-Einstellung, Menübefehle, IPC. Fachliche Contracts: `contactNumbering.ts`, `placementWiring.ts`,
 * `textPlacement.ts`.
 *
 * Integrationsliste, jeweils additiv am Ende:
 * T4: `ipc.ts` – `AppSettings` erweitert `AppSettingsExtensionM13`, Kanal `DrawingAidsIpcChannels.setAutoConnect` mit
 *   `boolean`, Antwort `AppSettings`; `documentIpc.ts` – `EditorMenuCommands` um `...DrawingAidsMenuCommands`,
 *   `EditorMenuState` um `EditorMenuStateM13`; `shortcuts.ts` – `view.previousPage` (`PageUp`), `view.nextPage`
 *   (`PageDown`), Zeichenfläche `moveText`, `moveTextFast` (Pfeile, mit `Umschalt`).
 * T2: `query.ts` bleibt; `BoundPageQueries` in core erweitert zusätzlich `PageAreaQuery`.
 * Keine neue Entität, keine Migration, Dateistand bleibt 11.
 */

/**
 * Automatisch verbinden ab Werk. EINZIGE Stelle für den Startwert; die Antwort des Anwenders steht aus (STATUS). Gilt nur,
 * solange `settings.json` keinen Wert enthält.
 */
export const AutoConnectDefault = true;

export interface AppSettingsExtensionM13 {
  readonly autoConnect: boolean;
}

export const DrawingAidsIpcChannels = {
  setAutoConnect: 'settings:set-auto-connect',
} as const;

/**
 * Vom Renderer ausgeführt. Menü-IDs: `view.previousPage`, `view.nextPage`, `edit.deleteAndClose`, `edit.resetText`,
 * `edit.resetAllTexts`. `view.autoConnect` schaltet Main selbst (wie der Zoom der Oberfläche).
 */
export const DrawingAidsMenuCommands = [
  'previousPage',
  'nextPage',
  'deleteAndCloseWires',
  'resetText',
  'resetAllTexts',
] as const;
export type DrawingAidsMenuCommand = (typeof DrawingAidsMenuCommands)[number];

export interface EditorMenuStateM13 {
  readonly canGoToPreviousPage?: boolean | undefined;
  readonly canGoToNextPage?: boolean | undefined;
  /** `CheckCloseWires` ohne Fehler. */
  readonly canCloseWires?: boolean | undefined;
  /** Ein Text ist gewählt und verschoben. */
  readonly canResetText?: boolean | undefined;
  /** Die Auswahl enthält mindestens einen verschobenen Text. */
  readonly canResetAllTexts?: boolean | undefined;
}
