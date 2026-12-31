/**
 * Führung durch das Programm (ADR 0100): App-Einstellung, Menübefehl, IPC. Kein Teil der Projektdatei.
 *
 * Integration: `ipc.ts` – `AppSettings` erweitert `AppSettingsExtensionTour`, Kanal `TourIpcChannels.setSeen` ohne
 * Payload; `documentIpc.ts` – `EditorMenuCommands` um `...TourMenuCommands`. `help.tutorial` öffnet Main selbst.
 */
export interface AppSettingsExtensionTour {
  /** Führung beendet oder übersprungen. Fehlt der Wert in `settings.json`, erscheint sie einmal von selbst. */
  readonly tourSeen: boolean;
}

export const TourIpcChannels = {
  setSeen: 'settings:set-tour-seen',
} as const;

export const TourMenuCommands = ['showTour'] as const;

/** Erstes Kapitel des Tutorials im Handbuch. */
export const TutorialTopic = 'tutorial-01-projekt';
